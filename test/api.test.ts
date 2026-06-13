import { describe, expect, it } from "vitest";
import { app } from "../src/worker";
import { createPasswordHash } from "../src/worker/domain/auth";
import type { Env } from "../src/worker/types";

describe("authentication API", () => {
  it("rejects a bad password and creates a secure session for a good one", async () => {
    const env = {
      ADMIN_PASSWORD_HASH: await createPasswordHash("correct horse battery staple", new Uint8Array(16).fill(9)),
      SESSION_SECRET: "a-secret-long-enough-for-test-signatures",
      DB: {} as D1Database,
      ASSETS: { fetch: async () => new Response("asset") } as unknown as Fetcher,
      RESEND_API_KEY: "",
      ALERT_EMAIL: "",
      ALERT_FROM: "",
    } satisfies Env;

    const rejected = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "wrong" }),
    }, env);
    expect(rejected.status).toBe(401);

    const accepted = await app.request("https://beacon.test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password: "correct horse battery staple" }),
    }, env);
    expect(accepted.status).toBe(200);
    expect(accepted.headers.get("set-cookie")).toContain("HttpOnly");
    expect(accepted.headers.get("set-cookie")).toContain("Secure");
  });
});
