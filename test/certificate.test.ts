import { describe, expect, it } from "vitest";
import { shouldInspectCertificate, shouldWarnCertificate } from "../src/worker/domain/certificates";

describe("certificate scheduling", () => {
  it("refreshes hourly", () => {
    const now = new Date("2026-06-12T12:00:00.000Z");
    expect(shouldInspectCertificate(null, now)).toBe(true);
    expect(shouldInspectCertificate("2026-06-12T11:30:00.000Z", now)).toBe(false);
    expect(shouldInspectCertificate("2026-06-12T10:59:59.000Z", now)).toBe(true);
  });

  it("warns inside the threshold and deduplicates for 24 hours", () => {
    const now = new Date("2026-06-12T12:00:00.000Z");
    expect(shouldWarnCertificate("2026-06-20T12:00:00.000Z", 14, null, now)).toBe(true);
    expect(
      shouldWarnCertificate("2026-06-20T12:00:00.000Z", 14, "2026-06-12T01:00:00.000Z", now),
    ).toBe(false);
    expect(
      shouldWarnCertificate("2026-06-20T12:00:00.000Z", 14, "2026-06-11T11:00:00.000Z", now),
    ).toBe(true);
  });
});
