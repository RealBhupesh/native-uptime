import { and, asc, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import {
  checks,
  discoveryCandidates,
  discoveryRuns,
  httpCheckResults,
  httpCheckSecrets,
  httpChecks,
  incidentChecks,
  incidentJourneys,
  incidentEvents,
  incidents,
  journeyResults,
  journeySecrets,
  journeySteps,
  journeys,
  leases,
  monitors,
  notifications,
  operationalWarnings,
  siteIncidents,
  sites,
} from "./schema";
import type { CheckResult, MonitorRecord, RunnerRepository } from "../services/monitor-runner";

export class D1Repository implements RunnerRepository {
  private readonly db;

  constructor(private readonly binding: D1Database) {
    this.db = drizzle(binding);
  }

  async listEnabledMonitors(): Promise<MonitorRecord[]> {
    const rows = await this.db
      .select({
        id: monitors.id,
        name: monitors.name,
        url: monitors.url,
        keyword: monitors.keyword,
        certificateWarningDays: monitors.certificateWarningDays,
        currentStatus: monitors.currentStatus,
        lastCertificateCheckAt: monitors.lastCertificateCheckAt,
        certificateExpiresAt: monitors.certificateExpiresAt,
        lastCertificateAlertAt: monitors.lastCertificateAlertAt,
        openIncidentId: incidents.id,
      })
      .from(monitors)
      .leftJoin(incidents, and(eq(incidents.monitorId, monitors.id), isNull(incidents.closedAt)))
      .where(eq(monitors.enabled, true))
      .limit(10);

    return rows;
  }

  async recordCheck(result: CheckResult): Promise<void> {
    await this.db.batch([
      this.db.insert(checks).values(result),
      this.db
        .update(monitors)
        .set({
          currentStatus: result.ok ? "up" : "down",
          lastCheckedAt: result.checkedAt,
          lastLatencyMs: result.latencyMs,
          lastReason: result.reason,
          updatedAt: result.checkedAt,
        })
        .where(eq(monitors.id, result.monitorId)),
    ]);
  }

  async openIncident(monitor: MonitorRecord, result: CheckResult): Promise<number> {
    const inserted = await this.db
      .insert(incidents)
      .values({
        monitorId: monitor.id,
        openedAt: result.checkedAt,
        cause: result.reason,
        openingMessage: result.message,
      })
      .returning({ id: incidents.id });
    return inserted[0].id;
  }

  async closeIncident(monitor: MonitorRecord, result: CheckResult): Promise<void> {
    if (monitor.openIncidentId === null) return;
    await this.db
      .update(incidents)
      .set({ closedAt: result.checkedAt })
      .where(eq(incidents.id, monitor.openIncidentId));
  }

  async updateCertificate(monitorId: number, expiresAt: string | null, checkedAt: string): Promise<void> {
    await this.db
      .update(monitors)
      .set({ certificateExpiresAt: expiresAt, lastCertificateCheckAt: checkedAt, updatedAt: checkedAt })
      .where(eq(monitors.id, monitorId));
  }

  async markCertificateAlert(monitorId: number, sentAt: string): Promise<void> {
    await this.db
      .update(monitors)
      .set({ lastCertificateAlertAt: sentAt, updatedAt: sentAt })
      .where(eq(monitors.id, monitorId));
  }

  async acquireLease(key: string, expiresAt: string): Promise<boolean> {
    const now = new Date().toISOString();
    const result = await this.binding
      .prepare(
        `INSERT INTO leases (key, expires_at) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET expires_at = excluded.expires_at
         WHERE leases.expires_at < ?3`,
      )
      .bind(key, expiresAt, now)
      .run();
    return (result.meta.changes ?? 0) > 0;
  }

  async releaseLease(key: string): Promise<void> {
    await this.db.delete(leases).where(eq(leases.key, key));
  }

  async deleteExpiredChecks(cutoff: string): Promise<number> {
    const result = await this.db.delete(checks).where(lt(checks.checkedAt, cutoff));
    return result.meta.changes ?? 0;
  }

  async getMonitor(id: number) {
    return this.db.select().from(monitors).where(eq(monitors.id, id)).get();
  }

  async createMonitor(input: {
    name: string;
    url: string;
    keyword: string | null;
    certificateWarningDays: number;
  }) {
    const now = new Date().toISOString();
    const existing = await this.db.select({ count: sql<number>`count(*)` }).from(monitors).get();
    if ((existing?.count ?? 0) >= 10) throw new Error("Monitor limit reached");
    const rows = await this.db
      .insert(monitors)
      .values({ ...input, createdAt: now, updatedAt: now })
      .returning();
    return rows[0];
  }

  async updateMonitor(id: number, input: Partial<typeof monitors.$inferInsert>) {
    const rows = await this.db
      .update(monitors)
      .set({ ...input, updatedAt: new Date().toISOString() })
      .where(eq(monitors.id, id))
      .returning();
    return rows[0];
  }

  async deleteMonitor(id: number): Promise<void> {
    await this.db.delete(monitors).where(eq(monitors.id, id));
  }

  async dashboard() {
    const monitorRows = await this.binding
      .prepare(
        `SELECT m.*,
          COALESCE(ROUND(100.0 * SUM(CASE WHEN c.ok = 1 THEN 1 ELSE 0 END) / NULLIF(COUNT(c.id), 0), 2), 0) AS uptime30d
         FROM monitors m
         LEFT JOIN checks c ON c.monitor_id = m.id AND c.checked_at >= datetime('now', '-30 days')
         GROUP BY m.id
         ORDER BY CASE m.current_status WHEN 'down' THEN 0 WHEN 'unknown' THEN 1 ELSE 2 END, m.name`,
      )
      .all();
    return monitorRows.results;
  }

  async history(id: number) {
    const checkRows = await this.db
      .select()
      .from(checks)
      .where(eq(checks.monitorId, id))
      .orderBy(desc(checks.checkedAt))
      .limit(500);
    const incidentRows = await this.db
      .select()
      .from(incidents)
      .where(eq(incidents.monitorId, id))
      .orderBy(desc(incidents.openedAt))
      .limit(100);
    return { checks: checkRows, incidents: incidentRows };
  }

  async listSites() {
    const rows = await this.binding
      .prepare(
        `SELECT s.*,
          COUNT(DISTINCT hc.id) AS check_count,
          COUNT(DISTINCT CASE WHEN hc.current_status = 'down' THEN hc.id END) AS down_count,
          COUNT(DISTINCT CASE WHEN hc.current_status = 'degraded' THEN hc.id END) AS degraded_count,
          MAX(hc.last_checked_at) AS last_checked_at,
          CAST(AVG(CASE WHEN hc.last_latency_ms IS NOT NULL THEN hc.last_latency_ms END) AS INTEGER) AS average_latency_ms,
          COALESCE(ROUND(100.0 * SUM(CASE WHEN r.state IN ('healthy','degraded') THEN 1 ELSE 0 END) /
            NULLIF(COUNT(r.id), 0), 2), 0) AS uptime30d
         FROM sites s
         LEFT JOIN http_checks hc ON hc.site_id = s.id
         LEFT JOIN http_check_results r ON r.check_id = hc.id
           AND r.manual = 0 AND r.checked_at >= datetime('now', '-30 days')
         GROUP BY s.id
         ORDER BY CASE s.current_status WHEN 'down' THEN 0 WHEN 'degraded' THEN 1 WHEN 'unknown' THEN 2 ELSE 3 END, s.name`,
      )
      .all();
    return rows.results;
  }

  async getSiteDetail(id: number) {
    const site = await this.db.select().from(sites).where(eq(sites.id, id)).get();
    if (!site) return null;
    const [checkRows, candidateRows, journeyRows, incidentRows, incidentJourneyRows, warningRows] = await Promise.all([
      this.db.select().from(httpChecks).where(eq(httpChecks.siteId, id)).orderBy(asc(httpChecks.id)),
      this.db
        .select()
        .from(discoveryCandidates)
        .where(eq(discoveryCandidates.siteId, id))
        .orderBy(desc(discoveryCandidates.confidence)),
      this.listJourneys(id),
      this.binding
        .prepare(
          `SELECT i.*,
            COALESCE(json_group_array(json_object(
              'checkId', ic.check_id,
              'name', hc.name,
              'firstFailedAt', ic.first_failed_at,
              'lastFailedAt', ic.last_failed_at,
              'recoveredAt', ic.recovered_at
            )) FILTER (WHERE ic.check_id IS NOT NULL), '[]') AS affected_checks
           FROM site_incidents i
           LEFT JOIN incident_checks ic ON ic.incident_id = i.id
           LEFT JOIN http_checks hc ON hc.id = ic.check_id
           WHERE i.site_id = ?1
           GROUP BY i.id
           ORDER BY i.opened_at DESC
           LIMIT 100`,
        )
        .bind(id)
        .all(),
      this.binding
        .prepare(
          `SELECT ij.incident_id, ij.journey_id, j.name,
            ij.first_failed_at, ij.last_failed_at, ij.recovered_at
           FROM incident_journeys ij
           JOIN journeys j ON j.id = ij.journey_id
           JOIN site_incidents i ON i.id = ij.incident_id
           WHERE i.site_id = ?1`,
        )
        .bind(id)
        .all(),
      this.db
        .select()
        .from(operationalWarnings)
        .where(and(eq(operationalWarnings.siteId, id), isNull(operationalWarnings.resolvedAt)))
        .orderBy(desc(operationalWarnings.occurredAt)),
    ]);
    const recentResults = await this.binding
      .prepare(
        `SELECT r.*, hc.name AS check_name, hc.kind AS check_kind
         FROM http_check_results r
         JOIN http_checks hc ON hc.id = r.check_id
         WHERE hc.site_id = ?1
         ORDER BY r.checked_at DESC
         LIMIT 500`,
      )
      .bind(id)
      .all();
    return {
      site,
      checks: checkRows,
      discoveryCandidates: candidateRows,
      journeys: journeyRows,
      incidents: incidentRows.results.map((incident) => ({
        ...incident,
        affected_journeys: incidentJourneyRows.results.filter(
          (journey) => journey.incident_id === incident.id,
        ),
      })),
      warnings: warningRows,
      results: recentResults.results,
    };
  }

  async createSite(input: {
    name: string;
    primaryUrl: string;
    certificateWarningDays?: number;
    sandboxHosts?: string[];
    discoveryEnabled?: boolean;
  }) {
    const now = new Date().toISOString();
    const existing = await this.db.select({ count: sql<number>`count(*)` }).from(sites).get();
    if ((existing?.count ?? 0) >= 10) throw new Error("Site limit reached");
    const inserted = await this.db
      .insert(sites)
      .values({
        name: input.name,
        primaryUrl: input.primaryUrl,
        certificateWarningDays: input.certificateWarningDays ?? 14,
        sandboxHostsJson: JSON.stringify(input.sandboxHosts ?? []),
        discoveryEnabled: input.discoveryEnabled ?? true,
        createdAt: now,
        updatedAt: now,
      })
      .returning();
    const site = inserted[0];
    await this.db.insert(httpChecks).values({
      siteId: site.id,
      kind: "primary",
      name: input.name,
      url: input.primaryUrl,
      method: "GET",
      assertionsJson: JSON.stringify([{ type: "status", min: 200, max: 399, critical: true }]),
      createdAt: now,
      updatedAt: now,
    });
    return site;
  }

  async updateSite(id: number, input: Partial<typeof sites.$inferInsert>) {
    const rows = await this.db
      .update(sites)
      .set({ ...input, updatedAt: new Date().toISOString() })
      .where(eq(sites.id, id))
      .returning();
    return rows[0];
  }

  async deleteSite(id: number): Promise<void> {
    await this.db.delete(sites).where(eq(sites.id, id));
  }

  async listDueHttpChecks(limit = 110) {
    return this.db
      .select({
        check: httpChecks,
        site: {
          id: sites.id,
          name: sites.name,
          primaryUrl: sites.primaryUrl,
          certificateWarningDays: sites.certificateWarningDays,
          lastCertificateCheckAt: sites.lastCertificateCheckAt,
          certificateExpiresAt: sites.certificateExpiresAt,
          lastCertificateAlertAt: sites.lastCertificateAlertAt,
        },
      })
      .from(httpChecks)
      .innerJoin(sites, eq(httpChecks.siteId, sites.id))
      .where(and(eq(httpChecks.enabled, true), eq(sites.enabled, true)))
      .orderBy(asc(httpChecks.lastCheckedAt), asc(httpChecks.id))
      .limit(limit);
  }

  async getHttpCheck(id: number) {
    return this.db.select().from(httpChecks).where(eq(httpChecks.id, id)).get();
  }

  async getHttpChecksByIds(ids: number[]) {
    if (ids.length === 0) return [];
    return this.db
      .select({
        check: httpChecks,
        site: {
          id: sites.id,
          name: sites.name,
          primaryUrl: sites.primaryUrl,
          certificateWarningDays: sites.certificateWarningDays,
          lastCertificateCheckAt: sites.lastCertificateCheckAt,
          certificateExpiresAt: sites.certificateExpiresAt,
          lastCertificateAlertAt: sites.lastCertificateAlertAt,
        },
      })
      .from(httpChecks)
      .innerJoin(sites, eq(httpChecks.siteId, sites.id))
      .where(inArray(httpChecks.id, ids));
  }

  async countEnabledHttpChecks(): Promise<number> {
    const row = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(httpChecks)
      .where(eq(httpChecks.enabled, true))
      .get();
    return row?.count ?? 0;
  }

  async createHttpCheck(input: typeof httpChecks.$inferInsert) {
    if (input.enabled !== false && (await this.countEnabledHttpChecks()) >= 110) {
      throw new Error("Enabled HTTP check limit reached");
    }
    const now = new Date().toISOString();
    const rows = await this.db
      .insert(httpChecks)
      .values({ ...input, createdAt: input.createdAt ?? now, updatedAt: input.updatedAt ?? now })
      .returning();
    return rows[0];
  }

  async updateHttpCheck(id: number, input: Partial<typeof httpChecks.$inferInsert>) {
    if (input.enabled === true) {
      const current = await this.getHttpCheck(id);
      if (current && !current.enabled && (await this.countEnabledHttpChecks()) >= 110) {
        throw new Error("Enabled HTTP check limit reached");
      }
    }
    const rows = await this.db
      .update(httpChecks)
      .set({ ...input, updatedAt: new Date().toISOString() })
      .where(eq(httpChecks.id, id))
      .returning();
    return rows[0];
  }

  async deleteHttpCheck(id: number): Promise<void> {
    const check = await this.getHttpCheck(id);
    if (check?.kind === "primary") throw new Error("Primary check cannot be deleted");
    await this.db.delete(httpChecks).where(eq(httpChecks.id, id));
  }

  async saveHttpCheckSecret(checkId: number, envelopeJson: string, keyVersion = 1) {
    const now = new Date().toISOString();
    await this.db
      .insert(httpCheckSecrets)
      .values({ checkId, envelopeJson, keyVersion, updatedAt: now })
      .onConflictDoUpdate({
        target: httpCheckSecrets.checkId,
        set: { envelopeJson, keyVersion, updatedAt: now },
      });
  }

  async getHttpCheckSecret(checkId: number) {
    return this.db.select().from(httpCheckSecrets).where(eq(httpCheckSecrets.checkId, checkId)).get();
  }

  async recordHttpCheckResult(input: typeof httpCheckResults.$inferInsert): Promise<boolean> {
    const inserted = await this.db
      .insert(httpCheckResults)
      .values(input)
      .onConflictDoNothing({ target: httpCheckResults.runKey })
      .returning({ id: httpCheckResults.id });
    if (inserted.length === 0) return false;
    if (!input.manual) {
      await this.db
        .update(httpChecks)
        .set({
          currentStatus: input.state,
          lastCheckedAt: input.checkedAt,
          lastLatencyMs: input.latencyMs,
          lastReason: input.reason,
          updatedAt: input.checkedAt,
        })
        .where(eq(httpChecks.id, input.checkId));
    }
    return true;
  }

  async createDiscoveryRun(siteId: number, startedAt = new Date().toISOString()) {
    const rows = await this.db
      .insert(discoveryRuns)
      .values({ siteId, status: "running", startedAt })
      .returning();
    return rows[0];
  }

  async completeDiscoveryRun(
    id: number,
    input: {
      status: "completed" | "partial" | "failed";
      candidatesFound: number;
      activatedCount: number;
      warnings: string[];
      completedAt?: string;
    },
  ) {
    await this.db
      .update(discoveryRuns)
      .set({
        status: input.status,
        candidatesFound: input.candidatesFound,
        activatedCount: input.activatedCount,
        warningsJson: JSON.stringify(input.warnings),
        completedAt: input.completedAt ?? new Date().toISOString(),
      })
      .where(eq(discoveryRuns.id, id));
  }

  async upsertDiscoveryCandidate(input: typeof discoveryCandidates.$inferInsert) {
    await this.db
      .insert(discoveryCandidates)
      .values(input)
      .onConflictDoUpdate({
        target: [
          discoveryCandidates.siteId,
          discoveryCandidates.normalizedUrl,
          discoveryCandidates.method,
        ],
        set: {
          source: input.source,
          confidence: input.confidence,
          decision: input.decision,
          lastSeenAt: input.lastSeenAt,
        },
      });
  }

  async listDiscoveryCandidates(siteId: number) {
    return this.db
      .select()
      .from(discoveryCandidates)
      .where(eq(discoveryCandidates.siteId, siteId))
      .orderBy(desc(discoveryCandidates.confidence));
  }

  async getOpenSiteIncident(siteId: number) {
    return (await this.db
      .select()
      .from(siteIncidents)
      .where(and(eq(siteIncidents.siteId, siteId), isNull(siteIncidents.closedAt)))
      .get()) ?? null;
  }

  async openSiteIncident(input: typeof siteIncidents.$inferInsert) {
    const rows = await this.db.insert(siteIncidents).values(input).returning();
    await this.db.insert(incidentEvents).values({
      incidentId: rows[0].id,
      kind: "opened",
      occurredAt: input.openedAt,
      message: input.openingMessage,
    });
    return rows[0];
  }

  async joinIncidentCheck(
    incidentId: number,
    checkId: number,
    failedAt: string,
    message: string,
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(incidentChecks)
      .values({
        incidentId,
        checkId,
        firstFailedAt: failedAt,
        lastFailedAt: failedAt,
      })
      .onConflictDoNothing({ target: [incidentChecks.incidentId, incidentChecks.checkId] })
      .returning({ checkId: incidentChecks.checkId });
    if (inserted.length === 0) {
      await this.db
        .update(incidentChecks)
        .set({ lastFailedAt: failedAt, recoveredAt: null })
        .where(and(eq(incidentChecks.incidentId, incidentId), eq(incidentChecks.checkId, checkId)));
    }
    await this.db.insert(incidentEvents).values({
      incidentId,
      checkId,
      kind: inserted.length ? "joined" : "failed",
      occurredAt: failedAt,
      message,
    });
    await this.db
      .update(siteIncidents)
      .set({ latestFailureAt: failedAt })
      .where(eq(siteIncidents.id, incidentId));
    return inserted.length > 0;
  }

  async recoverIncidentCheck(
    incidentId: number,
    checkId: number,
    recoveredAt: string,
    message: string,
  ) {
    await this.db
      .update(incidentChecks)
      .set({ recoveredAt })
      .where(
        and(
          eq(incidentChecks.incidentId, incidentId),
          eq(incidentChecks.checkId, checkId),
          isNull(incidentChecks.recoveredAt),
        ),
      );
    await this.db.insert(incidentEvents).values({
      incidentId,
      checkId,
      kind: "recovered",
      occurredAt: recoveredAt,
      message,
    });
  }

  async countActiveIncidentChecks(incidentId: number): Promise<number> {
    const row = await this.db
      .select({ count: sql<number>`count(*)` })
      .from(incidentChecks)
      .where(and(eq(incidentChecks.incidentId, incidentId), isNull(incidentChecks.recoveredAt)))
      .get();
    return row?.count ?? 0;
  }

  async listActiveIncidentCheckIds(incidentId: number): Promise<number[]> {
    const rows = await this.db
      .select({ checkId: incidentChecks.checkId })
      .from(incidentChecks)
      .where(and(eq(incidentChecks.incidentId, incidentId), isNull(incidentChecks.recoveredAt)));
    return rows.map((row) => row.checkId);
  }

  async joinIncidentJourney(
    incidentId: number,
    journeyId: number,
    failedAt: string,
    message: string,
  ): Promise<boolean> {
    const inserted = await this.db
      .insert(incidentJourneys)
      .values({
        incidentId,
        journeyId,
        firstFailedAt: failedAt,
        lastFailedAt: failedAt,
      })
      .onConflictDoNothing({ target: [incidentJourneys.incidentId, incidentJourneys.journeyId] })
      .returning({ journeyId: incidentJourneys.journeyId });
    if (inserted.length === 0) {
      await this.db
        .update(incidentJourneys)
        .set({ lastFailedAt: failedAt, recoveredAt: null })
        .where(
          and(
            eq(incidentJourneys.incidentId, incidentId),
            eq(incidentJourneys.journeyId, journeyId),
          ),
        );
    }
    await this.db.insert(incidentEvents).values({
      incidentId,
      kind: inserted.length ? "joined" : "failed",
      occurredAt: failedAt,
      message,
    });
    await this.db
      .update(siteIncidents)
      .set({ latestFailureAt: failedAt })
      .where(eq(siteIncidents.id, incidentId));
    return inserted.length > 0;
  }

  async recoverIncidentJourney(
    incidentId: number,
    journeyId: number,
    recoveredAt: string,
    message: string,
  ) {
    await this.db
      .update(incidentJourneys)
      .set({ recoveredAt })
      .where(
        and(
          eq(incidentJourneys.incidentId, incidentId),
          eq(incidentJourneys.journeyId, journeyId),
          isNull(incidentJourneys.recoveredAt),
        ),
      );
    await this.db.insert(incidentEvents).values({
      incidentId,
      kind: "recovered",
      occurredAt: recoveredAt,
      message,
    });
  }

  async isIncidentJourneyActive(incidentId: number, journeyId: number): Promise<boolean> {
    return Boolean(
      await this.db
        .select({ journeyId: incidentJourneys.journeyId })
        .from(incidentJourneys)
        .where(
          and(
            eq(incidentJourneys.incidentId, incidentId),
            eq(incidentJourneys.journeyId, journeyId),
            isNull(incidentJourneys.recoveredAt),
          ),
        )
        .get(),
    );
  }

  async countActiveIncidentTargets(incidentId: number): Promise<number> {
    const [checkCount, journeyCount] = await Promise.all([
      this.countActiveIncidentChecks(incidentId),
      this.db
        .select({ count: sql<number>`count(*)` })
        .from(incidentJourneys)
        .where(and(eq(incidentJourneys.incidentId, incidentId), isNull(incidentJourneys.recoveredAt)))
        .get(),
    ]);
    return checkCount + (journeyCount?.count ?? 0);
  }

  async closeSiteIncident(incidentId: number, closedAt: string, message: string) {
    await this.db.batch([
      this.db.update(siteIncidents).set({ closedAt }).where(eq(siteIncidents.id, incidentId)),
      this.db.insert(incidentEvents).values({
        incidentId,
        kind: "closed",
        occurredAt: closedAt,
        message,
      }),
    ]);
  }

  async setSiteStatus(siteId: number, currentStatus: typeof sites.$inferInsert.currentStatus) {
    await this.db
      .update(sites)
      .set({ currentStatus, updatedAt: new Date().toISOString() })
      .where(eq(sites.id, siteId));
  }

  async listJourneys(siteId: number) {
    const rows = await this.db.select().from(journeys).where(eq(journeys.siteId, siteId));
    return Promise.all(
      rows.map(async (journey) => ({
        ...journey,
        steps: await this.db
          .select()
          .from(journeySteps)
          .where(eq(journeySteps.journeyId, journey.id))
          .orderBy(asc(journeySteps.position)),
        secretsConfigured: Boolean(
          await this.db
            .select({ journeyId: journeySecrets.journeyId })
            .from(journeySecrets)
            .where(eq(journeySecrets.journeyId, journey.id))
            .get(),
        ),
      })),
    );
  }

  async getJourney(id: number) {
    const journey = await this.db.select().from(journeys).where(eq(journeys.id, id)).get();
    if (!journey) return null;
    const steps = await this.db
      .select()
      .from(journeySteps)
      .where(eq(journeySteps.journeyId, id))
      .orderBy(asc(journeySteps.position));
    return { ...journey, steps };
  }

  async createJourney(input: typeof journeys.$inferInsert) {
    const now = new Date().toISOString();
    const rows = await this.db
      .insert(journeys)
      .values({ ...input, createdAt: input.createdAt ?? now, updatedAt: input.updatedAt ?? now })
      .returning();
    return rows[0];
  }

  async updateJourney(id: number, input: Partial<typeof journeys.$inferInsert>) {
    const rows = await this.db
      .update(journeys)
      .set({ ...input, updatedAt: new Date().toISOString() })
      .where(eq(journeys.id, id))
      .returning();
    return rows[0];
  }

  async deleteJourney(id: number) {
    await this.db.delete(journeys).where(eq(journeys.id, id));
  }

  async replaceJourneySteps(
    journeyId: number,
    steps: Array<{ position: number; type: string; configJson: string }>,
  ) {
    await this.db.delete(journeySteps).where(eq(journeySteps.journeyId, journeyId));
    if (steps.length) await this.db.insert(journeySteps).values(steps.map((step) => ({ journeyId, ...step })));
  }

  async saveJourneySecret(journeyId: number, envelopeJson: string, keyVersion = 1) {
    const now = new Date().toISOString();
    await this.db
      .insert(journeySecrets)
      .values({ journeyId, envelopeJson, keyVersion, updatedAt: now })
      .onConflictDoUpdate({
        target: journeySecrets.journeyId,
        set: { envelopeJson, keyVersion, updatedAt: now },
      });
  }

  async getJourneySecret(journeyId: number) {
    return this.db.select().from(journeySecrets).where(eq(journeySecrets.journeyId, journeyId)).get();
  }

  async listDueJourneys(limit = 10) {
    return this.db
      .select()
      .from(journeys)
      .where(eq(journeys.enabled, true))
      .orderBy(asc(journeys.lastRunAt), asc(journeys.id))
      .limit(limit);
  }

  async listEnabledHttpsSites() {
    return this.db
      .select()
      .from(sites)
      .where(and(eq(sites.enabled, true), sql`${sites.primaryUrl} LIKE 'https://%'`));
  }

  async updateSiteCertificate(siteId: number, expiresAt: string, checkedAt: string) {
    await this.db
      .update(sites)
      .set({
        certificateExpiresAt: expiresAt,
        lastCertificateCheckAt: checkedAt,
        updatedAt: checkedAt,
      })
      .where(eq(sites.id, siteId));
  }

  async enqueueCertificateNotification(input: {
    siteId: number;
    siteName: string;
    siteUrl: string;
    expiresAt: string;
    occurredAt: string;
  }) {
    const idempotencyKey = `site_${input.siteId}_certificate_${input.occurredAt.slice(0, 13)}`;
    await this.createNotification({
      siteId: input.siteId,
      kind: "certificate",
      idempotencyKey,
      status: "pending",
      payloadJson: JSON.stringify({
        subject: `TLS EXPIRY: ${input.siteName}`,
        text: `${input.siteName}\n${input.siteUrl}\n\nCertificate expires ${input.expiresAt}`,
      }),
      attempts: 0,
      createdAt: input.occurredAt,
    });
    await this.db
      .update(sites)
      .set({ lastCertificateAlertAt: input.occurredAt, updatedAt: input.occurredAt })
      .where(eq(sites.id, input.siteId));
  }

  async recordJourneyResult(input: typeof journeyResults.$inferInsert): Promise<boolean> {
    const inserted = await this.db
      .insert(journeyResults)
      .values(input)
      .onConflictDoNothing({ target: journeyResults.runKey })
      .returning({ id: journeyResults.id });
    if (inserted.length === 0) return false;
    if (!input.manual) {
      await this.db
        .update(journeys)
        .set({
          currentStatus: input.state,
          lastRunAt: input.checkedAt,
          lastDurationMs: input.durationMs,
          lastMessage: input.message,
          updatedAt: input.checkedAt,
        })
        .where(eq(journeys.id, input.journeyId));
    }
    return true;
  }

  async createNotification(input: typeof notifications.$inferInsert) {
    const rows = await this.db
      .insert(notifications)
      .values(input)
      .onConflictDoNothing({ target: notifications.idempotencyKey })
      .returning();
    return rows[0] ?? null;
  }

  async enqueueIncidentNotification(input: {
    siteId: number;
    incidentId: number;
    kind: "down" | "recovery";
    occurredAt: string;
    siteName: string;
    siteUrl: string;
    message: string;
  }): Promise<void> {
    const idempotencyKey = `site_${input.siteId}_incident_${input.incidentId}_${input.kind}_${input.occurredAt.replace(/[^0-9A-Za-z]/g, "")}`.slice(
      0,
      256,
    );
    await this.createNotification({
      siteId: input.siteId,
      incidentId: input.incidentId,
      kind: input.kind,
      idempotencyKey,
      status: "pending",
      payloadJson: JSON.stringify({
        subject: `${input.kind === "down" ? "DOWN" : "RECOVERED"}: ${input.siteName}`,
        text: `${input.siteName}\n${input.siteUrl}\n\n${input.message}\n\n${input.occurredAt}`,
      }),
      attempts: 0,
      createdAt: input.occurredAt,
    });
  }

  async listDueNotifications(now: string, limit = 20) {
    return this.db
      .select()
      .from(notifications)
      .where(
        and(
          or(eq(notifications.status, "pending"), eq(notifications.status, "retry")),
          or(isNull(notifications.nextAttemptAt), lt(notifications.nextAttemptAt, now)),
        ),
      )
      .limit(limit);
  }

  async updateNotification(id: number, input: Partial<typeof notifications.$inferInsert>) {
    await this.db.update(notifications).set(input).where(eq(notifications.id, id));
  }

  async createOperationalWarning(
    kind: string,
    message: string,
    siteId: number | null = null,
    occurredAt = new Date().toISOString(),
  ) {
    await this.db.insert(operationalWarnings).values({ siteId, kind, message, occurredAt });
  }

  async deleteExpiredSiteData(cutoff: string, batchSize = 500): Promise<number> {
    let deleted = 0;
    for (const table of ["http_check_results", "journey_results", "incident_events", "notifications"] as const) {
      const timeColumn =
        table === "http_check_results" || table === "journey_results"
          ? "checked_at"
          : table === "incident_events"
            ? "occurred_at"
            : "created_at";
      const result = await this.binding
        .prepare(
          `DELETE FROM ${table} WHERE id IN (
             SELECT id FROM ${table} WHERE ${timeColumn} < ?1 ORDER BY ${timeColumn} LIMIT ?2
           )`,
        )
        .bind(cutoff, batchSize)
        .run();
      deleted += result.meta.changes ?? 0;
    }
    const incidentsResult = await this.binding
      .prepare(
        `DELETE FROM site_incidents WHERE id IN (
           SELECT id FROM site_incidents WHERE closed_at IS NOT NULL AND closed_at < ?1
           ORDER BY closed_at LIMIT ?2
         )`,
      )
      .bind(cutoff, batchSize)
      .run();
    return deleted + (incidentsResult.meta.changes ?? 0);
  }
}
