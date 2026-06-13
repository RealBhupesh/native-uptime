import { describe, expect, it } from "vitest";
import {
  encryptSecretJson,
  importEncryptionKey,
} from "../src/worker/domain/crypto";
import { hydrateScheduledCheck } from "../src/worker/services/scheduled-checks";

describe("scheduled check hydration", () => {
  it("decrypts authentication and secret headers for scheduled runs", async () => {
    const encryptionKey = "0123456789abcdef0123456789abcdef";
    const key = await importEncryptionKey(encryptionKey);
    const envelope = await encryptSecretJson(
      {
        auth: { type: "bearer" as const, token: "scheduled-token" },
        secretHeaders: [{ name: "x-api-key", value: "scheduled-key" }],
      },
      key,
    );
    const result = await hydrateScheduledCheck(
      {
        id: 8,
        siteId: 2,
        name: "Checkout",
        url: "https://sandbox.example.com/checkout",
        method: "POST",
        headersJson: "[]",
        body: "{}",
        bodyType: "json",
        assertionsJson: '[{"type":"status","min":200,"max":299,"critical":true}]',
      },
      {
        getHttpCheckSecret: async () => ({ envelopeJson: JSON.stringify(envelope) }),
      },
      encryptionKey,
    );

    expect(result.auth).toEqual({ type: "bearer", token: "scheduled-token" });
    expect(result.secretHeaders).toEqual([{ name: "x-api-key", value: "scheduled-key" }]);
  });
});
