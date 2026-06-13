import { Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { D1Repository } from "./db/repository";
import { createSessionToken, verifyPassword, verifySessionToken } from "./domain/auth";
import { isAllowedMutationOrigin } from "./domain/security";
import { validateMonitorInput } from "./domain/validation";
import { createChecksRoutes } from "./routes/checks";
import { createJourneysRoutes } from "./routes/journeys";
import { createSitesRoutes } from "./routes/sites";
import { HttpCheckRunner } from "./services/http-check-runner";
import { MonitorRunner } from "./services/monitor-runner";
import { MonitorScheduler, type MonitorQueueMessage, type ScheduledCheck } from "./services/scheduler";
import { SiteIncidentService } from "./services/site-incident-service";
import { NotificationService } from "./services/notification-service";
import { ResendMailer } from "./services/resend-mailer";
import { NodeTlsCertificateInspector } from "./services/tls-inspector";
import { hydrateScheduledCheck } from "./services/scheduled-checks";
import { JourneyRunner, openCloudflareJourneyPage } from "./services/journey-runner";
import {
  decryptSecretJson,
  importEncryptionKey,
  type SecretEnvelope,
} from "./domain/crypto";
import type { JourneyStep } from "./domain/journeys";
import type { Env } from "./types";

type Variables = { repository: D1Repository };
const app = new Hono<{ Bindings: Env; Variables: Variables }>();

app.use("/api/*", async (context, next) => {
  context.set("repository", new D1Repository(context.env.DB));
  await next();
});

app.post("/api/auth/login", async (context) => {
  const { password } = await context.req.json<{ password?: string }>();
  if (!password || !(await verifyPassword(password, context.env.ADMIN_PASSWORD_HASH))) {
    return context.json({ error: "Invalid password" }, 401);
  }
  setCookie(context, "beacon_session", await createSessionToken(context.env.SESSION_SECRET), {
    httpOnly: true,
    secure: new URL(context.req.url).protocol === "https:",
    sameSite: "Strict",
    path: "/",
    maxAge: 60 * 60 * 24 * 7,
  });
  return context.json({ authenticated: true });
});

app.use("/api/*", async (context, next) => {
  if (context.req.path === "/api/auth/login") return next();
  const token = getCookie(context, "beacon_session");
  if (!token || !(await verifySessionToken(token, context.env.SESSION_SECRET))) {
    return context.json({ error: "Unauthorized" }, 401);
  }
  if (!["GET", "HEAD", "OPTIONS"].includes(context.req.method)) {
    if (!isAllowedMutationOrigin(context.req.raw)) {
      return context.json({ error: "Invalid request origin" }, 403);
    }
  }
  return next();
});

app.get("/api/auth/session", (context) => context.json({ authenticated: true }));
app.post("/api/auth/logout", (context) => {
  deleteCookie(context, "beacon_session", { path: "/" });
  return context.json({ authenticated: false });
});

app.route("/api/sites", createSitesRoutes());
app.route("/api/sites/:siteId/checks", createChecksRoutes());
app.route("/api/sites/:siteId/journeys", createJourneysRoutes());

app.get("/api/dashboard", async (context) => {
  const siteRows = await context.var.repository.listSites();
  const activeIncidents = siteRows.filter((row) => row.current_status === "down").length;
  const healthy = siteRows.filter((row) => row.current_status === "healthy").length;
  const averageLatency =
    siteRows.length === 0
      ? 0
      : Math.round(
          siteRows.reduce((total, row) => total + Number(row.average_latency_ms ?? 0), 0) /
            siteRows.length,
        );
  return context.json({
    sites: siteRows,
    summary: { total: siteRows.length, healthy, activeIncidents, averageLatency },
  });
});

app.post("/api/monitors/test", async (context) => {
  const input = validateMonitorInput(await context.req.json());
  const runner = new MonitorRunner(
    context.var.repository,
    { send: async () => undefined },
    { fetch: (input, init) => fetch(input, init) },
  );
  const result = await runner.checkOne({
    id: 0,
    ...input,
    currentStatus: "unknown",
    openIncidentId: null,
    lastCertificateCheckAt: null,
  });
  return context.json(result);
});

app.post("/api/monitors", async (context) => {
  try {
    const monitor = await context.var.repository.createMonitor(validateMonitorInput(await context.req.json()));
    const runner = new MonitorRunner(
      context.var.repository,
      new ResendMailer(context.env.RESEND_API_KEY, context.env.ALERT_EMAIL, context.env.ALERT_FROM),
      { fetch: (input, init) => fetch(input, init) },
      new NodeTlsCertificateInspector(),
    );
    context.executionCtx.waitUntil(
      runner.runOne({
        id: monitor.id,
        name: monitor.name,
        url: monitor.url,
        keyword: monitor.keyword,
        certificateWarningDays: monitor.certificateWarningDays,
        currentStatus: monitor.currentStatus,
        openIncidentId: null,
        lastCertificateCheckAt: monitor.lastCertificateCheckAt,
        certificateExpiresAt: monitor.certificateExpiresAt,
        lastCertificateAlertAt: monitor.lastCertificateAlertAt,
      }),
    );
    return context.json(monitor, 201);
  } catch (error) {
    return context.json({ error: error instanceof Error ? error.message : "Unable to create monitor" }, 400);
  }
});

app.get("/api/monitors/:id", async (context) => {
  const id = Number(context.req.param("id"));
  const monitor = await context.var.repository.getMonitor(id);
  if (!monitor) return context.json({ error: "Monitor not found" }, 404);
  return context.json({ monitor, ...(await context.var.repository.history(id)) });
});

app.put("/api/monitors/:id", async (context) => {
  const id = Number(context.req.param("id"));
  const input = validateMonitorInput(await context.req.json());
  const monitor = await context.var.repository.updateMonitor(id, input);
  if (!monitor) return context.json({ error: "Monitor not found" }, 404);
  return context.json(monitor);
});

app.patch("/api/monitors/:id/enabled", async (context) => {
  const id = Number(context.req.param("id"));
  const { enabled } = await context.req.json<{ enabled: boolean }>();
  const monitor = await context.var.repository.updateMonitor(id, { enabled: Boolean(enabled) });
  if (!monitor) return context.json({ error: "Monitor not found" }, 404);
  return context.json(monitor);
});

app.delete("/api/monitors/:id", async (context) => {
  await context.var.repository.deleteMonitor(Number(context.req.param("id")));
  return context.body(null, 204);
});

app.all("*", (context) => context.env.ASSETS.fetch(context.req.raw));

async function runScheduled(env: Env, scheduledTime: number): Promise<void> {
  const repository = new D1Repository(env.DB);
  const now = new Date(scheduledTime);
  const scheduler = createScheduler(env, repository);
  await scheduler.runScheduled(now);
}

type DueCheckRow = Awaited<ReturnType<D1Repository["listDueHttpChecks"]>>[number];
type ScheduledDueCheck = ScheduledCheck & { row: DueCheckRow };

async function runDueRows(
  repository: D1Repository,
  rows: DueCheckRow[],
  checkedAt: Date,
  encryptionKey?: string,
): Promise<void> {
  if (rows.length === 0) return;
  const runner = new HttpCheckRunner(repository, { fetch: (input, init) => fetch(input, init) });
  const incidents = new SiteIncidentService(repository);
  const executable = await Promise.all(
    rows.map((row) => hydrateScheduledCheck(row.check, repository, encryptionKey)),
  );
  const results = await runner.runMany(executable, checkedAt);
  for (let index = 0; index < results.length; index += 1) {
    const row = rows[index];
    const result = results[index];
    await incidents.apply({
      siteId: row.site.id,
      siteName: row.site.name,
      siteUrl: row.site.primaryUrl,
      checkId: row.check.id,
      checkName: row.check.name,
      checkedAt: result.checkedAt,
      state: result.state,
      message: result.message,
    });
  }
}

function createScheduler(env: Env, repository = new D1Repository(env.DB)): MonitorScheduler {
  const mailer = new ResendMailer(env.RESEND_API_KEY, env.ALERT_EMAIL, env.ALERT_FROM);
  return new MonitorScheduler(
    {
      acquireLease: (key, expiresAt) => repository.acquireLease(key, expiresAt),
      releaseLease: (key) => repository.releaseLease(key),
      listDueHttpChecks: async (limit) =>
        (await repository.listDueHttpChecks(limit)).map((row) => ({
          id: row.check.id,
          row,
        })) satisfies ScheduledDueCheck[],
      createOperationalWarning: (kind, message, siteId, occurredAt) =>
        repository.createOperationalWarning(kind, message, siteId, occurredAt),
      deleteExpiredSiteData: (cutoff, batchSize) =>
        repository.deleteExpiredSiteData(cutoff, batchSize),
    },
    {
      runChecks: async (checks, checkedAt) => {
        await runDueRows(
          repository,
          (checks as ScheduledDueCheck[]).map((check) => check.row),
          checkedAt,
          env.ENCRYPTION_KEY,
        );
        return [];
      },
      runJourneys: async (checkedAt) => {
        const due = await repository.listDueJourneys(2);
        if (due.length > 1) {
          await repository.createOperationalWarning(
            "journey_capacity",
            `${due.length - 1} journey(s) deferred to stay within the hourly browser budget`,
            null,
            checkedAt.toISOString(),
          );
        }
        const journey = due[0];
        if (!journey) return;
        const [stored, detail] = await Promise.all([
          repository.getJourneySecret(journey.id),
          repository.getSiteDetail(journey.siteId),
        ]);
        if (!detail) return;
        let secrets: Record<string, string> = {};
        if (stored) {
          if (!env.ENCRYPTION_KEY) {
            throw new Error("ENCRYPTION_KEY is required to run authenticated journeys");
          }
          const key = await importEncryptionKey(env.ENCRYPTION_KEY);
          secrets = await decryptSecretJson(
            JSON.parse(stored.envelopeJson) as SecretEnvelope,
            key,
          );
        }
        const runner = new JourneyRunner(repository, {
          openPage: () => {
            if (!env.BROWSER) throw new Error("Browser binding unavailable");
            return openCloudflareJourneyPage(env.BROWSER);
          },
        });
        const result = await runner.run(
          {
            id: journey.id,
            siteId: journey.siteId,
            name: journey.name,
            sandboxHosts: JSON.parse(detail.site.sandboxHostsJson) as string[],
            steps: (await repository.getJourney(journey.id))!.steps.map(
              (step) => JSON.parse(step.configJson) as JourneyStep,
            ),
            secrets,
          },
          {
            checkedAt,
            runKey: `journey:${journey.id}:${checkedAt.toISOString().slice(0, 13)}`,
            manual: false,
          },
        );
        if (result.state !== "unknown") {
          await new SiteIncidentService(repository).applyJourney({
            siteId: detail.site.id,
            siteName: detail.site.name,
            siteUrl: detail.site.primaryUrl,
            journeyId: journey.id,
            journeyName: journey.name,
            checkedAt: result.checkedAt,
            state: result.state,
            message: result.message,
          });
        }
      },
      refreshTls: async (checkedAt) => {
        const inspector = new NodeTlsCertificateInspector();
        const siteRows = await repository.listEnabledHttpsSites();
        for (const site of siteRows) {
          try {
            const expiresAt = await inspector.inspect(site.primaryUrl);
            await repository.updateSiteCertificate(site.id, expiresAt, checkedAt.toISOString());
            const warningAt = new Date(
              checkedAt.getTime() + site.certificateWarningDays * 24 * 60 * 60_000,
            );
            const lastAlert = site.lastCertificateAlertAt
              ? new Date(site.lastCertificateAlertAt)
              : null;
            const mayAlert =
              !lastAlert || checkedAt.getTime() - lastAlert.getTime() >= 24 * 60 * 60_000;
            if (new Date(expiresAt) <= warningAt && mayAlert) {
              await repository.enqueueCertificateNotification({
                siteId: site.id,
                siteName: site.name,
                siteUrl: site.primaryUrl,
                expiresAt,
                occurredAt: checkedAt.toISOString(),
              });
            }
          } catch (error) {
            await repository.createOperationalWarning(
              "tls_refresh",
              error instanceof Error ? error.message : "TLS refresh failed",
              site.id,
              checkedAt.toISOString(),
            );
          }
        }
      },
      deliverNotifications: async (checkedAt) => {
        const service = new NotificationService(repository, {
          send: (payload, options) => mailer.sendMessage(payload, options),
        });
        const due = await repository.listDueNotifications(checkedAt.toISOString());
        for (const notification of due) {
          await service.deliver({
            id: notification.id,
            siteId: notification.siteId ?? 0,
            incidentId: notification.incidentId,
            kind: notification.kind,
            idempotencyKey: notification.idempotencyKey,
            status: notification.status,
            payloadJson: notification.payloadJson,
            attempts: notification.attempts,
            createdAt: notification.createdAt,
          });
        }
      },
    },
    env.MONITOR_QUEUE,
  );
}

async function runQueueBatch(
  batch: MessageBatch<MonitorQueueMessage>,
  env: Env,
): Promise<void> {
  const repository = new D1Repository(env.DB);
  for (const message of batch.messages) {
    try {
      if (message.body.kind === "http-shard") {
        const rows = await repository.getHttpChecksByIds(message.body.checkIds ?? []);
        await runDueRows(repository, rows, new Date(message.body.scheduledAt), env.ENCRYPTION_KEY);
      }
      message.ack();
    } catch (error) {
      console.error("Queue message failed", error);
      message.retry();
    }
  }
}

export default {
  fetch: app.fetch,
  scheduled(_controller: ScheduledController, env: Env, context: ExecutionContext) {
    context.waitUntil(runScheduled(env, _controller.scheduledTime));
  },
  queue(batch: MessageBatch<MonitorQueueMessage>, env: Env, context: ExecutionContext) {
    context.waitUntil(runQueueBatch(batch, env));
  },
};

export { app, runQueueBatch, runScheduled };
