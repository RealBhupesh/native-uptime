import { Hono } from "hono";
import {
  validateApiCheckInput,
  type ApiAssertion,
  type ApiAuth,
} from "../domain/api-checks";
import {
  decryptSecretJson,
  encryptSecretJson,
  importEncryptionKey,
  type SecretEnvelope,
} from "../domain/crypto";
import {
  HttpCheckRunner,
  type ExecutableHttpCheck,
  type HttpCheckResult,
} from "../services/http-check-runner";
import type { Env } from "../types";

export interface ChecksRouteRepository {
  createHttpCheck(input: Record<string, unknown>): Promise<{ id: number; [key: string]: unknown }>;
  updateHttpCheck(id: number, input: Record<string, unknown>): Promise<unknown>;
  deleteHttpCheck(id: number): Promise<void>;
  getHttpCheck(id: number): Promise<{
    id: number;
    siteId: number;
    name: string;
    url: string;
    method: string;
    headersJson: string;
    assertionsJson: string;
    body: string | null;
    bodyType: string | null;
    [key: string]: unknown;
  } | null | undefined>;
  saveHttpCheckSecret(checkId: number, envelopeJson: string, keyVersion?: number): Promise<void>;
  getHttpCheckSecret(checkId: number): Promise<{ envelopeJson: string } | null | undefined>;
  recordHttpCheckResult(input: HttpCheckResult): Promise<boolean>;
}

type RouteContext = {
  Bindings: Env;
  Variables: { repository: ChecksRouteRepository };
};

interface Dependencies {
  runCheck?: (
    check: ExecutableHttpCheck,
    options: { checkedAt: Date; runKey: string; manual: true },
  ) => Promise<unknown>;
}

function numericId(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error("Invalid id");
  return parsed;
}

async function saveSecrets(
  repository: ChecksRouteRepository,
  checkId: number,
  env: Env,
  secrets: { auth: ApiAuth; secretHeaders: Array<{ name: string; value: string }> },
): Promise<boolean> {
  if (secrets.auth.type === "none" && secrets.secretHeaders.length === 0) return false;
  if (!env.ENCRYPTION_KEY) throw new Error("ENCRYPTION_KEY is required before saving credentials");
  const key = await importEncryptionKey(env.ENCRYPTION_KEY);
  const envelope = await encryptSecretJson(secrets, key);
  await repository.saveHttpCheckSecret(checkId, JSON.stringify(envelope), envelope.version);
  return true;
}

async function executableCheck(
  repository: ChecksRouteRepository,
  env: Env,
  checkId: number,
): Promise<ExecutableHttpCheck> {
  const check = await repository.getHttpCheck(checkId);
  if (!check) throw new Error("Check not found");
  let secrets: { auth: ApiAuth; secretHeaders: Array<{ name: string; value: string }> } = {
    auth: { type: "none" },
    secretHeaders: [],
  };
  const stored = await repository.getHttpCheckSecret(checkId);
  if (stored) {
    if (!env.ENCRYPTION_KEY) throw new Error("ENCRYPTION_KEY is required to run authenticated checks");
    const key = await importEncryptionKey(env.ENCRYPTION_KEY);
    secrets = await decryptSecretJson(JSON.parse(stored.envelopeJson) as SecretEnvelope, key);
  }
  return {
    id: check.id,
    siteId: check.siteId,
    name: check.name,
    url: check.url,
    method: check.method as ExecutableHttpCheck["method"],
    headers: JSON.parse(check.headersJson) as Array<{ name: string; value: string }>,
    secretHeaders: secrets.secretHeaders,
    auth: secrets.auth,
    body: check.body,
    bodyType: check.bodyType as ExecutableHttpCheck["bodyType"],
    assertions: JSON.parse(check.assertionsJson) as ApiAssertion[],
  };
}

export function createChecksRoutes(dependencies: Dependencies = {}) {
  const routes = new Hono<RouteContext>();

  routes.post("/", async (context) => {
    try {
      const siteId = numericId(context.req.param("siteId"));
      const input = validateApiCheckInput(await context.req.json());
      const now = new Date().toISOString();
      const check = await context.var.repository.createHttpCheck({
        siteId,
        kind: "manual",
        name: input.name,
        url: input.url,
        method: input.method,
        headersJson: JSON.stringify(input.headers),
        body: input.body ?? null,
        bodyType: input.bodyType ?? null,
        assertionsJson: JSON.stringify(input.assertions),
        createdAt: now,
        updatedAt: now,
      });
      const credentialsConfigured = await saveSecrets(context.var.repository, check.id, context.env, {
        auth: input.auth,
        secretHeaders: input.secretHeaders,
      });
      return context.json({ check, credentialsConfigured }, 201);
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Invalid API check" }, 400);
    }
  });

  routes.put("/:checkId", async (context) => {
    try {
      const checkId = numericId(context.req.param("checkId"));
      const input = validateApiCheckInput(await context.req.json());
      const check = await context.var.repository.updateHttpCheck(checkId, {
        name: input.name,
        url: input.url,
        method: input.method,
        headersJson: JSON.stringify(input.headers),
        body: input.body ?? null,
        bodyType: input.bodyType ?? null,
        assertionsJson: JSON.stringify(input.assertions),
      });
      const credentialsConfigured = await saveSecrets(context.var.repository, checkId, context.env, {
        auth: input.auth,
        secretHeaders: input.secretHeaders,
      });
      return context.json({ check, credentialsConfigured });
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Invalid API check" }, 400);
    }
  });

  routes.post("/:checkId/test", async (context) => {
    try {
      const check = await executableCheck(
        context.var.repository,
        context.env,
        numericId(context.req.param("checkId")),
      );
      const options = {
        checkedAt: new Date(),
        runKey: `manual:${check.id}:${crypto.randomUUID()}`,
        manual: true as const,
      };
      const runCheck =
        dependencies.runCheck ??
        ((target: ExecutableHttpCheck, runOptions: typeof options) =>
          new HttpCheckRunner(
            context.var.repository,
            { fetch: (request, init) => fetch(request, init) },
          ).runOne(target, runOptions));
      return context.json(await runCheck(check, options));
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Unable to test check" }, 400);
    }
  });

  routes.delete("/:checkId", async (context) => {
    await context.var.repository.deleteHttpCheck(numericId(context.req.param("checkId")));
    return context.body(null, 204);
  });

  return routes;
}
