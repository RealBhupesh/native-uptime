import type { ApiAssertion, ApiAuth } from "../domain/api-checks";
import {
  decryptSecretJson,
  importEncryptionKey,
  type SecretEnvelope,
} from "../domain/crypto";
import type { ExecutableHttpCheck } from "./http-check-runner";

export interface StoredHttpCheck {
  id: number;
  siteId: number;
  name: string;
  url: string;
  method: string;
  headersJson: string;
  body: string | null;
  bodyType: string | null;
  assertionsJson: string;
}

interface SecretRepository {
  getHttpCheckSecret(checkId: number): Promise<{ envelopeJson: string } | null | undefined>;
}

function parseJson<T>(value: string, fallback: T): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

export async function hydrateScheduledCheck(
  check: StoredHttpCheck,
  repository: SecretRepository,
  encryptionKey?: string,
): Promise<ExecutableHttpCheck> {
  let secrets: {
    auth: ApiAuth;
    secretHeaders: Array<{ name: string; value: string }>;
  } = { auth: { type: "none" }, secretHeaders: [] };
  const stored = await repository.getHttpCheckSecret(check.id);
  if (stored) {
    if (!encryptionKey) {
      throw new Error(`ENCRYPTION_KEY is required to run authenticated check ${check.id}`);
    }
    const key = await importEncryptionKey(encryptionKey);
    secrets = await decryptSecretJson(
      JSON.parse(stored.envelopeJson) as SecretEnvelope,
      key,
    );
  }

  return {
    id: check.id,
    siteId: check.siteId,
    name: check.name,
    url: check.url,
    method: check.method as ExecutableHttpCheck["method"],
    headers: parseJson(check.headersJson, []),
    secretHeaders: secrets.secretHeaders,
    auth: secrets.auth,
    body: check.body,
    bodyType: check.bodyType as ExecutableHttpCheck["bodyType"],
    assertions: parseJson<ApiAssertion[]>(check.assertionsJson, [
      { type: "status", min: 200, max: 399, critical: true },
    ]),
  };
}
