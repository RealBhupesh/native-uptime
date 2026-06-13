import { classifyResponse, type CheckReason } from "../domain/checks";
import { shouldInspectCertificate, shouldWarnCertificate } from "../domain/certificates";
import type { CertificateInspector } from "./tls-inspector";

const CHECK_TIMEOUT_MS = 10_000;
const MAX_BODY_BYTES = 1024 * 1024;
const CONCURRENCY = 5;
const LEASE_SECONDS = 50;

export interface MonitorRecord {
  id: number;
  name: string;
  url: string;
  keyword: string | null;
  certificateWarningDays: number;
  currentStatus: "up" | "down" | "unknown";
  openIncidentId: number | null;
  lastCertificateCheckAt: string | null;
  certificateExpiresAt?: string | null;
  lastCertificateAlertAt?: string | null;
}

export interface CheckResult {
  monitorId: number;
  checkedAt: string;
  ok: boolean;
  reason: CheckReason;
  message: string;
  statusCode: number | null;
  latencyMs: number;
}

export interface RunnerRepository {
  listEnabledMonitors(): Promise<MonitorRecord[]>;
  recordCheck(result: CheckResult): Promise<void>;
  openIncident(monitor: MonitorRecord, result: CheckResult): Promise<number>;
  closeIncident(monitor: MonitorRecord, result: CheckResult): Promise<void>;
  updateCertificate(monitorId: number, expiresAt: string | null, checkedAt: string): Promise<void>;
  markCertificateAlert(monitorId: number, sentAt: string): Promise<void>;
  acquireLease(key: string, expiresAt: string): Promise<boolean>;
  releaseLease(key: string): Promise<void>;
  deleteExpiredChecks(cutoff: string): Promise<number>;
}

export interface Alert {
  kind: "down" | "recovery" | "certificate";
  monitorName: string;
  monitorUrl: string;
  message: string;
  occurredAt: string;
}

interface Mailer {
  send(alert: Alert): Promise<void>;
}

interface Runtime {
  fetch: typeof fetch;
  now?: () => number;
}

async function readLimitedBody(response: Response): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (total < MAX_BODY_BYTES) {
    const { done, value } = await reader.read();
    if (done) break;
    const remaining = MAX_BODY_BYTES - total;
    const chunk = value.byteLength > remaining ? value.slice(0, remaining) : value;
    chunks.push(chunk);
    total += chunk.byteLength;
    if (value.byteLength > remaining) {
      await reader.cancel();
      break;
    }
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

async function inBatches<T>(items: T[], size: number, task: (item: T) => Promise<void>): Promise<void> {
  for (let index = 0; index < items.length; index += size) {
    await Promise.all(items.slice(index, index + size).map(task));
  }
}

export class MonitorRunner {
  constructor(
    private readonly repository: RunnerRepository,
    private readonly mailer: Mailer,
    private readonly runtime: Runtime,
    private readonly certificateInspector?: CertificateInspector,
  ) {}

  async checkOne(monitor: MonitorRecord, checkedAt = new Date()): Promise<CheckResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);
    const start = this.runtime.now?.() ?? Date.now();

    try {
      const response = await this.runtime.fetch(monitor.url, {
        redirect: "follow",
        signal: controller.signal,
        headers: { "user-agent": "Beacon-Uptime/1.0" },
      });
      const body = monitor.keyword ? await readLimitedBody(response) : "";
      const classification = classifyResponse({
        status: response.status,
        body,
        keyword: monitor.keyword,
      });
      return {
        monitorId: monitor.id,
        checkedAt: checkedAt.toISOString(),
        ...classification,
        statusCode: response.status,
        latencyMs: Math.max(0, (this.runtime.now?.() ?? Date.now()) - start),
      };
    } catch (error) {
      const timeoutError = error instanceof DOMException && error.name === "AbortError";
      return {
        monitorId: monitor.id,
        checkedAt: checkedAt.toISOString(),
        ok: false,
        reason: timeoutError ? "timeout" : "network_error",
        message: timeoutError ? "Request timed out after 10 seconds" : error instanceof Error ? error.message : "Network error",
        statusCode: null,
        latencyMs: Math.max(0, (this.runtime.now?.() ?? Date.now()) - start),
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  private async processMonitor(monitor: MonitorRecord, now: Date): Promise<void> {
    const result = await this.checkOne(monitor, now);
    await this.repository.recordCheck(result);

    if (!result.ok && monitor.openIncidentId === null) {
      monitor.openIncidentId = await this.repository.openIncident(monitor, result);
      await this.sendSafely({
        kind: "down",
        monitorName: monitor.name,
        monitorUrl: monitor.url,
        message: result.message,
        occurredAt: result.checkedAt,
      });
    } else if (result.ok && monitor.openIncidentId !== null) {
      await this.repository.closeIncident(monitor, result);
      monitor.openIncidentId = null;
      await this.sendSafely({
        kind: "recovery",
        monitorName: monitor.name,
        monitorUrl: monitor.url,
        message: `Recovered with ${result.latencyMs} ms response time`,
        occurredAt: result.checkedAt,
      });
    }

    if (
      this.certificateInspector &&
      new URL(monitor.url).protocol === "https:" &&
      shouldInspectCertificate(monitor.lastCertificateCheckAt, now)
    ) {
      try {
        const expiresAt = await this.certificateInspector.inspect(monitor.url);
        await this.repository.updateCertificate(monitor.id, expiresAt, now.toISOString());
        if (
          shouldWarnCertificate(
            expiresAt,
            monitor.certificateWarningDays,
            monitor.lastCertificateAlertAt ?? null,
            now,
          )
        ) {
          const days = Math.max(0, Math.ceil((new Date(expiresAt).getTime() - now.getTime()) / 86_400_000));
          await this.sendSafely({
            kind: "certificate",
            monitorName: monitor.name,
            monitorUrl: monitor.url,
            message: `TLS certificate expires in ${days} day${days === 1 ? "" : "s"}`,
            occurredAt: now.toISOString(),
          });
          await this.repository.markCertificateAlert(monitor.id, now.toISOString());
        }
      } catch (error) {
        console.error(`TLS inspection failed for ${monitor.url}`, error);
        await this.repository.updateCertificate(monitor.id, null, now.toISOString());
      }
    }
  }

  async runOne(monitor: MonitorRecord, now = new Date()): Promise<void> {
    await this.processMonitor(monitor, now);
  }

  private async sendSafely(alert: Alert): Promise<void> {
    try {
      await this.mailer.send(alert);
    } catch (error) {
      console.error("Alert delivery failed", error);
    }
  }

  async run(now = new Date()): Promise<{ checked: number; skipped: boolean }> {
    const leaseKey = "scheduled-check";
    const leaseExpiresAt = new Date(now.getTime() + LEASE_SECONDS * 1000).toISOString();
    if (!(await this.repository.acquireLease(leaseKey, leaseExpiresAt))) {
      return { checked: 0, skipped: true };
    }

    try {
      const monitors = (await this.repository.listEnabledMonitors()).slice(0, 10);
      await inBatches(monitors, CONCURRENCY, (monitor) => this.processMonitor(monitor, now));
      return { checked: monitors.length, skipped: false };
    } finally {
      await this.repository.releaseLease(leaseKey);
    }
  }
}
