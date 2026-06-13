import { describe, expect, it, vi } from "vitest";
import {
  HttpCheckRunner,
  type ExecutableHttpCheck,
} from "../src/worker/services/http-check-runner";

function check(overrides: Partial<ExecutableHttpCheck> = {}): ExecutableHttpCheck {
  return {
    id: 3,
    siteId: 1,
    name: "Checkout API",
    url: "https://sandbox.example.com/checkout",
    method: "GET",
    headers: [],
    secretHeaders: [],
    auth: { type: "none" },
    body: null,
    bodyType: null,
    assertions: [{ type: "status", min: 200, max: 299, critical: true }],
    ...overrides,
  };
}

describe("HttpCheckRunner", () => {
  it("executes authenticated requests and records sanitized scheduled results", async () => {
    const record = vi.fn().mockResolvedValue(true);
    const fetcher = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer secret-token");
      return new Response('{"token":"secret-token","ok":true}', { status: 200 });
    });
    const runner = new HttpCheckRunner(
      { recordHttpCheckResult: record },
      { fetch: fetcher },
    );

    const result = await runner.runOne(
      check({ auth: { type: "bearer", token: "secret-token" } }),
      { checkedAt: new Date("2026-06-13T10:00:00.000Z"), runKey: "check:3:minute:1" },
    );

    expect(result).toMatchObject({ state: "healthy", statusCode: 200 });
    expect(result.excerpt).not.toContain("secret-token");
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ manual: false, runKey: "check:3:minute:1" }));
  });

  it("classifies aborts as target timeouts", async () => {
    const runner = new HttpCheckRunner(
      { recordHttpCheckResult: vi.fn().mockResolvedValue(true) },
      {
        fetch: vi.fn((_input, init) => new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () =>
            reject(new DOMException("Aborted", "AbortError")),
          );
        })),
      },
      { timeoutMs: 5 },
    );
    const result = await runner.runOne(check(), {
      checkedAt: new Date("2026-06-13T10:00:00.000Z"),
      runKey: "timeout",
    });
    expect(result).toMatchObject({ state: "down", reason: "timeout" });
  });

  it("keeps no more than five checks in flight", async () => {
    let active = 0;
    let peak = 0;
    const runner = new HttpCheckRunner(
      { recordHttpCheckResult: vi.fn().mockResolvedValue(true) },
      {
        fetch: vi.fn(async () => {
          active += 1;
          peak = Math.max(peak, active);
          await new Promise((resolve) => setTimeout(resolve, 2));
          active -= 1;
          return new Response("ok");
        }),
      },
    );

    await runner.runMany(
      Array.from({ length: 12 }, (_, index) => check({ id: index + 1 })),
      new Date("2026-06-13T10:00:00.000Z"),
    );
    expect(peak).toBe(5);
  });

  it("labels manual runs and excludes them from scheduled transitions", async () => {
    const record = vi.fn().mockResolvedValue(true);
    const runner = new HttpCheckRunner(
      { recordHttpCheckResult: record },
      { fetch: vi.fn().mockResolvedValue(new Response("ok")) },
    );
    await runner.runOne(check(), {
      checkedAt: new Date("2026-06-13T10:00:00.000Z"),
      runKey: "manual:one",
      manual: true,
    });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ manual: true }));
  });
});
