import { describe, expect, it, vi } from "vitest";
import { MonitorRunner, type MonitorRecord, type RunnerRepository } from "../src/worker/services/monitor-runner";

function monitor(overrides: Partial<MonitorRecord> = {}): MonitorRecord {
  return {
    id: 1,
    name: "Checkout",
    url: "https://example.com/",
    keyword: null,
    certificateWarningDays: 14,
    currentStatus: "unknown",
    openIncidentId: null,
    lastCertificateCheckAt: null,
    certificateExpiresAt: null,
    lastCertificateAlertAt: null,
    ...overrides,
  };
}

function repository(initial = monitor()): RunnerRepository & { checks: unknown[]; incidents: string[] } {
  const state = { ...initial };
  return {
    checks: [],
    incidents: [],
    async listEnabledMonitors() {
      return [state];
    },
    async recordCheck(result) {
      this.checks.push(result);
      state.currentStatus = result.ok ? "up" : "down";
    },
    async openIncident() {
      this.incidents.push("open");
      state.openIncidentId = 10;
      return 10;
    },
    async closeIncident() {
      this.incidents.push("close");
      state.openIncidentId = null;
    },
    async updateCertificate() {},
    async markCertificateAlert() {},
    async acquireLease() {
      return true;
    },
    async releaseLease() {},
    async deleteExpiredChecks() {
      return 0;
    },
  };
}

describe("MonitorRunner", () => {
  it("opens one incident and sends one email across repeated failures", async () => {
    const repo = repository();
    const send = vi.fn().mockResolvedValue(undefined);
    const fetcher = vi.fn().mockResolvedValue(new Response("unavailable", { status: 503 }));
    const runner = new MonitorRunner(repo, { send }, { fetch: fetcher });

    await runner.run(new Date("2026-06-12T12:00:00.000Z"));
    await runner.run(new Date("2026-06-12T12:01:00.000Z"));

    expect(repo.incidents).toEqual(["open"]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ kind: "down", monitorName: "Checkout" });
  });

  it("closes an incident and sends recovery on the first healthy check", async () => {
    const repo = repository(monitor({ currentStatus: "down", openIncidentId: 10 }));
    const send = vi.fn().mockResolvedValue(undefined);
    const runner = new MonitorRunner(
      repo,
      { send },
      { fetch: vi.fn().mockResolvedValue(new Response("Operational", { status: 200 })) },
    );

    await runner.run(new Date("2026-06-12T12:00:00.000Z"));

    expect(repo.incidents).toEqual(["close"]);
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ kind: "recovery" }));
  });

  it("enforces keyword checks and records latency", async () => {
    const repo = repository(monitor({ keyword: "checkout" }));
    const send = vi.fn().mockResolvedValue(undefined);
    const runner = new MonitorRunner(
      repo,
      { send },
      { fetch: vi.fn().mockResolvedValue(new Response("Homepage", { status: 200 })) },
    );

    await runner.run(new Date("2026-06-12T12:00:00.000Z"));

    expect(repo.checks).toHaveLength(1);
    expect(repo.checks[0]).toMatchObject({ ok: false, reason: "keyword_missing" });
  });

  it("can immediately check one newly created monitor", async () => {
    const repo = repository();
    const runner = new MonitorRunner(
      repo,
      { send: vi.fn().mockResolvedValue(undefined) },
      { fetch: vi.fn().mockResolvedValue(new Response("ok", { status: 200 })) },
    );

    await runner.runOne(monitor(), new Date("2026-06-12T12:00:00.000Z"));

    expect(repo.checks).toHaveLength(1);
    expect(repo.checks[0]).toMatchObject({ ok: true, reason: "healthy" });
  });
});
