import { describe, expect, it } from "vitest";
import { validateMonitorInput } from "../src/worker/domain/validation";
import { classifyResponse } from "../src/worker/domain/checks";
import { transitionIncident } from "../src/worker/domain/incidents";
import { retentionCutoff } from "../src/worker/domain/retention";

describe("monitor validation", () => {
  it("accepts public HTTP and HTTPS URLs", () => {
    expect(validateMonitorInput({ name: "Site", url: "https://example.com" }).url).toBe(
      "https://example.com/",
    );
  });

  it("rejects localhost and private network targets", () => {
    expect(() => validateMonitorInput({ name: "Local", url: "http://127.0.0.1" })).toThrow(
      "public",
    );
  });
});

describe("response classification", () => {
  it("marks 2xx and matching keyword as healthy", () => {
    expect(classifyResponse({ status: 200, body: "Everything is Operational", keyword: "operational" }))
      .toMatchObject({ ok: true, reason: "healthy" });
  });

  it("distinguishes status and keyword failures", () => {
    expect(classifyResponse({ status: 503, body: "down" })).toMatchObject({
      ok: false,
      reason: "bad_status",
    });
    expect(classifyResponse({ status: 200, body: "welcome", keyword: "checkout" })).toMatchObject({
      ok: false,
      reason: "keyword_missing",
    });
  });
});

describe("incident transitions", () => {
  it("opens on the first failure and closes on the first recovery", () => {
    expect(transitionIncident(null, false)).toBe("open");
    expect(transitionIncident("open", false)).toBe("none");
    expect(transitionIncident("open", true)).toBe("close");
    expect(transitionIncident(null, true)).toBe("none");
  });
});

describe("retention", () => {
  it("returns a cutoff exactly 30 days earlier", () => {
    const now = new Date("2026-06-12T12:00:00.000Z");
    expect(retentionCutoff(now).toISOString()).toBe("2026-05-13T12:00:00.000Z");
  });
});

