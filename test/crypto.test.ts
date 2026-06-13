import { describe, expect, it } from "vitest";
import {
  decryptSecretJson,
  encryptSecretJson,
  importEncryptionKey,
} from "../src/worker/domain/crypto";

describe("secret envelopes", () => {
  it("round-trips JSON through AES-GCM", async () => {
    const key = await importEncryptionKey("0123456789abcdef0123456789abcdef");
    const envelope = await encryptSecretJson({ token: "very-secret" }, key);

    await expect(decryptSecretJson<{ token: string }>(envelope, key)).resolves.toEqual({
      token: "very-secret",
    });
    expect(envelope.version).toBe(1);
  });

  it("uses a fresh nonce for every encryption", async () => {
    const key = await importEncryptionKey("0123456789abcdef0123456789abcdef");
    const first = await encryptSecretJson({ token: "same" }, key);
    const second = await encryptSecretJson({ token: "same" }, key);

    expect(first.iv).not.toBe(second.iv);
    expect(first.ciphertext).not.toBe(second.ciphertext);
  });

  it("rejects unsupported envelope versions", async () => {
    const key = await importEncryptionKey("0123456789abcdef0123456789abcdef");
    await expect(
      decryptSecretJson({ version: 9, iv: "AA==", ciphertext: "AA==" }, key),
    ).rejects.toThrow("version");
  });
});

