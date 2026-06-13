import { describe, expect, it } from "vitest";
import {
  createPasswordHash,
  createSessionToken,
  verifyPassword,
  verifySessionToken,
} from "../src/worker/domain/auth";

describe("password authentication", () => {
  it("verifies a password against its salted hash", async () => {
    const stored = await createPasswordHash("correct horse battery staple", new Uint8Array(16).fill(7));
    await expect(verifyPassword("correct horse battery staple", stored)).resolves.toBe(true);
    await expect(verifyPassword("wrong", stored)).resolves.toBe(false);
  });
});

describe("session tokens", () => {
  it("round-trips a signed, expiring session", async () => {
    const now = new Date("2026-06-12T12:00:00.000Z");
    const token = await createSessionToken("secret", now, 60);
    await expect(verifySessionToken(token, "secret", new Date("2026-06-12T12:00:30.000Z"))).resolves.toBe(
      true,
    );
    await expect(verifySessionToken(token, "secret", new Date("2026-06-12T12:02:00.000Z"))).resolves.toBe(
      false,
    );
  });
});
