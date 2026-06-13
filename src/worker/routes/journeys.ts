import { Hono } from "hono";
import type { BrowserWorker } from "@cloudflare/playwright";
import {
  validateJourneyInput,
  type JourneyStep,
} from "../domain/journeys";
import {
  decryptSecretJson,
  encryptSecretJson,
  importEncryptionKey,
  type SecretEnvelope,
} from "../domain/crypto";
import {
  JourneyRunner,
  openCloudflareJourneyPage,
  type ExecutableJourney,
  type JourneyRunResult,
} from "../services/journey-runner";
import type { Env } from "../types";

export interface JourneysRouteRepository {
  getSiteDetail(id: number): Promise<unknown | null>;
  listJourneys(siteId: number): Promise<unknown[]>;
  createJourney(input: Record<string, unknown>): Promise<{ id: number; [key: string]: unknown }>;
  updateJourney(id: number, input: Record<string, unknown>): Promise<unknown>;
  deleteJourney(id: number): Promise<void>;
  replaceJourneySteps(
    journeyId: number,
    steps: Array<{ position: number; type: string; configJson: string }>,
  ): Promise<void>;
  saveJourneySecret(journeyId: number, envelopeJson: string, keyVersion?: number): Promise<void>;
  getJourney(id: number): Promise<{
    id: number;
    siteId: number;
    name: string;
    steps: Array<{ position: number; type: string; configJson: string }>;
  } | null>;
  getJourneySecret(id: number): Promise<{ envelopeJson: string } | null | undefined>;
  recordJourneyResult(input: JourneyRunResult): Promise<boolean>;
  createOperationalWarning(
    kind: string,
    message: string,
    siteId?: number | null,
    occurredAt?: string,
  ): Promise<void>;
}

type RouteContext = {
  Bindings: Env;
  Variables: { repository: JourneysRouteRepository };
};

interface Dependencies {
  runJourney?: (
    journey: ExecutableJourney,
    options: { checkedAt: Date; runKey: string; manual: true },
  ) => Promise<unknown>;
}

function id(value: string | undefined): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error("Invalid id");
  return parsed;
}

async function siteSandboxHosts(repository: JourneysRouteRepository, siteId: number): Promise<string[]> {
  const detail = (await repository.getSiteDetail(siteId)) as
    | { site?: { sandboxHostsJson?: string } }
    | null;
  if (!detail?.site) throw new Error("Site not found");
  try {
    return JSON.parse(detail.site.sandboxHostsJson ?? "[]") as string[];
  } catch {
    return [];
  }
}

async function saveJourneySecrets(
  repository: JourneysRouteRepository,
  env: Env,
  journeyId: number,
  secrets: Record<string, string>,
) {
  if (Object.keys(secrets).length === 0) return false;
  if (!env.ENCRYPTION_KEY) throw new Error("ENCRYPTION_KEY is required before saving journey secrets");
  const key = await importEncryptionKey(env.ENCRYPTION_KEY);
  const envelope = await encryptSecretJson(secrets, key);
  await repository.saveJourneySecret(journeyId, JSON.stringify(envelope), envelope.version);
  return true;
}

async function executableJourney(
  repository: JourneysRouteRepository,
  env: Env,
  journeyId: number,
): Promise<ExecutableJourney> {
  const journey = await repository.getJourney(journeyId);
  if (!journey) throw new Error("Journey not found");
  const sandboxHosts = await siteSandboxHosts(repository, journey.siteId);
  const stored = await repository.getJourneySecret(journeyId);
  let secrets: Record<string, string> = {};
  if (stored) {
    if (!env.ENCRYPTION_KEY) throw new Error("ENCRYPTION_KEY is required to run this journey");
    const key = await importEncryptionKey(env.ENCRYPTION_KEY);
    secrets = await decryptSecretJson(JSON.parse(stored.envelopeJson) as SecretEnvelope, key);
  }
  return {
    id: journey.id,
    siteId: journey.siteId,
    name: journey.name,
    sandboxHosts,
    steps: journey.steps.map((step) => JSON.parse(step.configJson) as JourneyStep),
    secrets,
  };
}

export function createJourneysRoutes(dependencies: Dependencies = {}) {
  const routes = new Hono<RouteContext>();

  routes.get("/", async (context) =>
    context.json({ journeys: await context.var.repository.listJourneys(id(context.req.param("siteId"))) }),
  );

  routes.post("/", async (context) => {
    try {
      const siteId = id(context.req.param("siteId"));
      const sandboxHosts = await siteSandboxHosts(context.var.repository, siteId);
      const input = validateJourneyInput(await context.req.json(), sandboxHosts);
      const now = new Date().toISOString();
      const journey = await context.var.repository.createJourney({
        siteId,
        name: input.name,
        createdAt: now,
        updatedAt: now,
      });
      await context.var.repository.replaceJourneySteps(
        journey.id,
        input.steps.map((step, position) => ({
          position,
          type: step.type,
          configJson: JSON.stringify(step),
        })),
      );
      const secretsConfigured = await saveJourneySecrets(
        context.var.repository,
        context.env,
        journey.id,
        input.secrets,
      );
      return context.json({ journey, secretsConfigured }, 201);
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Invalid journey" }, 400);
    }
  });

  routes.put("/:journeyId", async (context) => {
    try {
      const journeyId = id(context.req.param("journeyId"));
      const siteId = id(context.req.param("siteId"));
      const input = validateJourneyInput(
        await context.req.json(),
        await siteSandboxHosts(context.var.repository, siteId),
      );
      const journey = await context.var.repository.updateJourney(journeyId, { name: input.name });
      await context.var.repository.replaceJourneySteps(
        journeyId,
        input.steps.map((step, position) => ({
          position,
          type: step.type,
          configJson: JSON.stringify(step),
        })),
      );
      const secretsConfigured = await saveJourneySecrets(
        context.var.repository,
        context.env,
        journeyId,
        input.secrets,
      );
      return context.json({ journey, secretsConfigured });
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Invalid journey" }, 400);
    }
  });

  routes.post("/:journeyId/test", async (context) => {
    try {
      const journey = await executableJourney(
        context.var.repository,
        context.env,
        id(context.req.param("journeyId")),
      );
      const options = {
        checkedAt: new Date(),
        runKey: `manual-journey:${journey.id}:${crypto.randomUUID()}`,
        manual: true as const,
      };
      const runJourney =
        dependencies.runJourney ??
        ((target: ExecutableJourney, runOptions: typeof options) => {
          if (!context.env.BROWSER) throw new Error("Browser binding unavailable");
          return new JourneyRunner(context.var.repository, {
            openPage: () => openCloudflareJourneyPage(context.env.BROWSER as BrowserWorker),
          }).run(target, runOptions);
        });
      return context.json(await runJourney(journey, options));
    } catch (error) {
      return context.json({ error: error instanceof Error ? error.message : "Unable to run journey" }, 400);
    }
  });

  routes.delete("/:journeyId", async (context) => {
    await context.var.repository.deleteJourney(id(context.req.param("journeyId")));
    return context.body(null, 204);
  });

  return routes;
}

