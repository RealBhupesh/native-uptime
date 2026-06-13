import {
  evaluateApiResponse,
  redactSensitive,
  type ApiAssertion,
  type ApiAuth,
  type HttpMethod,
} from "../domain/api-checks";
import { normalizePublicUrl } from "../domain/targets";

const MAX_BODY_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;
const CONCURRENCY = 5;

export interface ExecutableHttpCheck {
  id: number;
  siteId: number;
  name: string;
  url: string;
  method: HttpMethod;
  headers: Array<{ name: string; value: string }>;
  secretHeaders: Array<{ name: string; value: string }>;
  auth: ApiAuth;
  body: string | null;
  bodyType: "json" | "text" | "form" | null;
  assertions: ApiAssertion[];
}

export interface HttpCheckResult {
  checkId: number;
  checkedAt: string;
  runKey: string;
  manual: boolean;
  state: "healthy" | "degraded" | "down" | "unknown";
  reason: string;
  message: string;
  statusCode: number | null;
  latencyMs: number;
  assertionsJson: string;
  excerpt: string | null;
}

interface Repository {
  recordHttpCheckResult(result: HttpCheckResult): Promise<boolean>;
}

interface Runtime {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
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
    chunks.push(value.byteLength > remaining ? value.slice(0, remaining) : value);
    total += Math.min(value.byteLength, remaining);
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

function authorization(auth: ApiAuth): string | null {
  if (auth.type === "bearer") return `Bearer ${auth.token}`;
  if (auth.type === "basic") {
    const bytes = new TextEncoder().encode(`${auth.username}:${auth.password}`);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return `Basic ${btoa(binary)}`;
  }
  return null;
}

function secretValues(check: ExecutableHttpCheck): string[] {
  const values = check.secretHeaders.map((header) => header.value);
  if (check.auth.type === "bearer") values.push(check.auth.token);
  if (check.auth.type === "basic") values.push(check.auth.username, check.auth.password);
  return values.filter(Boolean);
}

export class HttpCheckRunner {
  private readonly timeoutMs: number;

  constructor(
    private readonly repository: Repository,
    private readonly runtime: Runtime,
    options: { timeoutMs?: number } = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async runOne(
    check: ExecutableHttpCheck,
    options: { checkedAt: Date; runKey: string; manual?: boolean },
  ): Promise<HttpCheckResult> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), this.timeoutMs);
    const started = this.runtime.now?.() ?? Date.now();
    const headers = new Headers();
    for (const header of [...check.headers, ...check.secretHeaders]) headers.set(header.name, header.value);
    const auth = authorization(check.auth);
    if (auth) headers.set("authorization", auth);
    headers.set("user-agent", "Beacon-Uptime/2.0");
    if (check.body && check.bodyType === "json" && !headers.has("content-type")) {
      headers.set("content-type", "application/json");
    }
    if (check.body && check.bodyType === "form" && !headers.has("content-type")) {
      headers.set("content-type", "application/x-www-form-urlencoded");
    }

    let result: HttpCheckResult;
    try {
      const response = await this.runtime.fetch(normalizePublicUrl(check.url), {
        method: check.method,
        headers,
        body: ["GET", "HEAD"].includes(check.method) ? undefined : check.body,
        redirect: "follow",
        signal: controller.signal,
      });
      const body = check.method === "HEAD" ? "" : await readLimitedBody(response);
      const latencyMs = Math.max(0, (this.runtime.now?.() ?? Date.now()) - started);
      const evaluation = evaluateApiResponse(
        { status: response.status, latencyMs, headers: response.headers, body },
        check.assertions,
      );
      const redacted = redactSensitive(evaluation, secretValues(check));
      result = {
        checkId: check.id,
        checkedAt: options.checkedAt.toISOString(),
        runKey: options.runKey,
        manual: options.manual ?? false,
        state: evaluation.state,
        reason: evaluation.state === "healthy" ? "healthy" : "assertion_failed",
        message: redacted.message,
        statusCode: response.status,
        latencyMs,
        assertionsJson: JSON.stringify(redacted.assertions),
        excerpt: redacted.excerpt,
      };
    } catch (error) {
      const timeoutError = error instanceof DOMException && error.name === "AbortError";
      result = {
        checkId: check.id,
        checkedAt: options.checkedAt.toISOString(),
        runKey: options.runKey,
        manual: options.manual ?? false,
        state: "down",
        reason: timeoutError ? "timeout" : "network_error",
        message: timeoutError
          ? `Request timed out after ${this.timeoutMs} ms`
          : redactSensitive(error instanceof Error ? error.message : "Network error", secretValues(check)),
        statusCode: null,
        latencyMs: Math.max(0, (this.runtime.now?.() ?? Date.now()) - started),
        assertionsJson: "[]",
        excerpt: null,
      };
    } finally {
      clearTimeout(timeout);
    }

    await this.repository.recordHttpCheckResult(result);
    return result;
  }

  async runMany(checks: ExecutableHttpCheck[], checkedAt: Date): Promise<HttpCheckResult[]> {
    const results: HttpCheckResult[] = [];
    for (let index = 0; index < checks.length; index += CONCURRENCY) {
      const batch = checks.slice(index, index + CONCURRENCY);
      results.push(
        ...(await Promise.all(
          batch.map((check) =>
            this.runOne(check, {
              checkedAt,
              runKey: `check:${check.id}:${checkedAt.toISOString().slice(0, 16)}`,
            }),
          ),
        )),
      );
    }
    return results;
  }
}
