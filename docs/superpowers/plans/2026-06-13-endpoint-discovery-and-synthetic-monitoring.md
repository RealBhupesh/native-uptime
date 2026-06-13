# Endpoint Discovery and Synthetic Monitoring Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Evolve the existing single-URL monitor into a site-centered monitor with safe endpoint discovery, authenticated API checks, grouped incidents, hourly sandbox browser journeys, and a tabbed management UI.

**Architecture:** Preserve the existing Hono/React application and migrate each monitor into a site with child HTTP checks. Keep pure validation, discovery, encryption, assertion, and incident decisions in focused domain modules; persist orchestration state in D1; use Cron for the first bounded shard and a Queue for overflow and notification retries. Browser journeys use a narrow runner abstraction backed by Cloudflare Playwright so domain behavior remains locally testable.

**Tech Stack:** TypeScript, Hono, React/Vite, TanStack Query, Drizzle/D1, Cloudflare Workers Cron/Queues/Browser Run, Resend, Vitest, Playwright.

---

## File Structure

### Worker domain

- `src/worker/domain/targets.ts`: URL normalization, public-target validation, redirect policy.
- `src/worker/domain/discovery.ts`: candidate extraction, normalization, ranking, OpenAPI safe-operation parsing.
- `src/worker/domain/api-checks.ts`: manual request validation, assertions, classification, redaction.
- `src/worker/domain/crypto.ts`: AES-GCM secret envelopes.
- `src/worker/domain/site-incidents.ts`: grouped incident transition decisions.
- `src/worker/domain/journeys.ts`: journey validation and result classification.

### Worker services

- `src/worker/services/discovery-service.ts`: bounded fetch traversal and candidate activation.
- `src/worker/services/http-check-runner.ts`: execute primary/discovered/manual checks.
- `src/worker/services/site-incident-service.ts`: persist grouped transitions and notification intents.
- `src/worker/services/scheduler.ts`: leases, first shard, Queue overflow, hourly maintenance.
- `src/worker/services/journey-runner.ts`: guided Playwright execution.
- `src/worker/services/notification-service.ts`: idempotent Resend delivery and retry classification.

### Persistence and API

- `migrations/0001_sites_and_checks.sql`: additive schema and migration from existing monitors.
- `src/worker/db/schema.ts`: Drizzle definitions.
- `src/worker/db/repository.ts`: site, checks, discovery, incidents, journeys, notifications, leases, retention.
- `src/worker/routes/sites.ts`: site/detail/discovery endpoints.
- `src/worker/routes/checks.ts`: manual API-check CRUD and tests.
- `src/worker/routes/journeys.ts`: journey CRUD and manual tests.
- `src/worker/index.ts`: middleware, route mounting, scheduled and Queue handlers.
- `src/worker/types.ts`: Queue, Browser, and encryption bindings.
- `wrangler.jsonc`: queue producer/consumer and browser binding.

### Client

- `src/client/lib/api.ts`: site, check, journey, incident, and discovery DTOs.
- `src/client/pages/DashboardPage.tsx`: site terminology and aggregate summary.
- `src/client/pages/MonitorDetailPage.tsx`: tab shell and overview.
- `src/client/components/EndpointTab.tsx`: discovery and endpoint controls.
- `src/client/components/ApiTestsTab.tsx`: authenticated request builder.
- `src/client/components/JourneysTab.tsx`: guided step builder.
- `src/client/components/IncidentsTab.tsx`: grouped incident timeline.
- `src/client/components/SiteSettingsTab.tsx`: site and sandbox configuration.
- `src/client/styles.css`: responsive tab and builder styling.

## Task 1: Domain Security and Check Primitives

**Files:**
- Create: `src/worker/domain/targets.ts`
- Create: `src/worker/domain/api-checks.ts`
- Create: `src/worker/domain/crypto.ts`
- Test: `test/targets.test.ts`
- Test: `test/api-checks.test.ts`
- Test: `test/crypto.test.ts`

- [ ] Write failing tests proving private/reserved targets and unsafe redirects are rejected, public HTTP(S) targets normalize, and same-origin policy works.
- [ ] Run `npm test -- test/targets.test.ts` and confirm failures are caused by missing modules.
- [ ] Implement target normalization and SSRF guards, including IPv4, IPv6, localhost, credentials stripping, and redirect revalidation.
- [ ] Write failing tests for status/latency/header/text/JSON assertions, 1 MB truncation, secret redaction, and sandbox confirmation for unsafe methods.
- [ ] Implement request validation, assertion evaluation, result classification, and recursive redaction.
- [ ] Write failing tests for AES-GCM round-trip, random nonce behavior, and invalid envelope rejection.
- [ ] Implement versioned AES-GCM envelopes using Web Crypto.
- [ ] Run `npm test -- test/targets.test.ts test/api-checks.test.ts test/crypto.test.ts`.

## Task 2: Site-Centered D1 Schema and Repository

**Files:**
- Create: `migrations/0001_sites_and_checks.sql`
- Modify: `src/worker/db/schema.ts`
- Modify: `src/worker/db/repository.ts`
- Test: `test/schema.test.ts`
- Test: `test/repository-contract.test.ts`

- [ ] Write failing schema-contract tests for sites, child checks, encrypted secrets, discovery, grouped incidents/events, journeys/steps, notifications, operational warnings, and unique scheduled run keys.
- [ ] Run the schema tests and confirm required tables/columns are missing.
- [ ] Add an additive migration that creates the new tables and copies every existing monitor into one site plus one primary check without deleting legacy data.
- [ ] Add matching Drizzle definitions and focused repository methods for dashboard/detail CRUD, enabled-check budgets, results, discovery, incidents, journeys, notifications, leases, and bounded retention.
- [ ] Run schema and repository tests, then `npm run typecheck`.

## Task 3: Safe Discovery

**Files:**
- Create: `src/worker/domain/discovery.ts`
- Create: `src/worker/services/discovery-service.ts`
- Test: `test/discovery.test.ts`
- Test: `test/discovery-service.test.ts`

- [ ] Write failing tests for HTML links/forms, robots and sitemap URLs, linked/conventional OpenAPI documents, safe OpenAPI operations, normalization, deduplication, ranking, and the 10-candidate cap.
- [ ] Implement deterministic parsers without executing scripts or submitting forms.
- [ ] Write failing service tests for bounded traversal, redirect revalidation, partial warnings, deletion suppression, and automatic activation.
- [ ] Implement the discovery service with injected fetch and repository interfaces.
- [ ] Run both discovery test files and the complete unit suite.

## Task 4: HTTP Execution, Grouped Incidents, and Notifications

**Files:**
- Create: `src/worker/domain/site-incidents.ts`
- Create: `src/worker/services/http-check-runner.ts`
- Create: `src/worker/services/site-incident-service.ts`
- Create: `src/worker/services/notification-service.ts`
- Modify: `src/worker/services/resend-mailer.ts`
- Test: `test/http-check-runner.test.ts`
- Test: `test/site-incidents.test.ts`
- Test: `test/notifications.test.ts`

- [ ] Write failing tests for primary, discovered, and manual request execution, 10-second aborts, concurrency 5, redacted excerpts, and scheduled/manual result separation.
- [ ] Implement the HTTP runner using the shared assertion and target modules.
- [ ] Write failing tests proving one site incident opens on the first endpoint failure, later failures join it without email, recovery waits for all affected checks, and degraded/operational failures do not open downtime incidents.
- [ ] Implement grouped incident decisions and persistence orchestration.
- [ ] Write failing tests for persisted notification intents, deterministic Resend idempotency keys, retryable versus permanent failures, and TLS 24-hour deduplication.
- [ ] Implement the notification service and Resend headers.
- [ ] Run the focused tests and full unit suite.

## Task 5: Scheduler, Queue, TLS, and Retention

**Files:**
- Create: `src/worker/services/scheduler.ts`
- Modify: `src/worker/index.ts`
- Modify: `src/worker/types.ts`
- Modify: `wrangler.jsonc`
- Test: `test/scheduler.test.ts`

- [ ] Write failing tests for leases, deterministic run keys, 50-request first shard, 50-request overflow messages, global concurrency 5, hourly journey/maintenance selection, and quota warnings.
- [ ] Implement the scheduler with injected queue and runner interfaces.
- [ ] Add Queue producer/consumer and Browser bindings, keeping local development functional when optional bindings are absent.
- [ ] Replace legacy scheduled execution with the scheduler and add a Queue handler for HTTP shards and notification retries.
- [ ] Extend hourly maintenance to refresh TLS and delete all 30-day retained entities in bounded batches.
- [ ] Run scheduler tests, typecheck, and Wrangler dry-run.

## Task 6: Site, Check, and Discovery APIs

**Files:**
- Create: `src/worker/routes/sites.ts`
- Create: `src/worker/routes/checks.ts`
- Modify: `src/worker/index.ts`
- Modify: `src/worker/domain/validation.ts`
- Test: `test/sites-api.test.ts`
- Test: `test/checks-api.test.ts`

- [ ] Write failing authenticated API tests for site CRUD, immediate primary check and discovery, endpoint controls, discovery reruns, manual API-check CRUD/test, secret omission, sandbox confirmation, and enabled-check limits.
- [ ] Implement structured Zod validation and route modules using existing auth/CSRF middleware.
- [ ] Preserve compatibility aliases for existing `/api/monitors` dashboard links during the migration.
- [ ] Ensure test actions return redacted results and never affect scheduled uptime or incidents.
- [ ] Run focused API tests and the full unit suite.

## Task 7: Guided Sandbox Journeys

**Files:**
- Create: `src/worker/domain/journeys.ts`
- Create: `src/worker/services/journey-runner.ts`
- Create: `src/worker/routes/journeys.ts`
- Modify: `src/worker/index.ts`
- Modify: `src/worker/db/repository.ts`
- Test: `test/journeys.test.ts`
- Test: `test/journey-runner.test.ts`
- Test: `test/journeys-api.test.ts`

- [ ] Write failing tests for allowed step types, accessible selector preference, sandbox-host enforcement, secret-field encryption, per-step/whole-run timeouts, and operational versus target failure classification.
- [ ] Implement journey validation and an injected browser-page runner.
- [ ] Add the Cloudflare Playwright adapter for navigate, click, fill, select, wait, and assert steps.
- [ ] Implement journey CRUD/manual-run APIs with secrets omitted from reads.
- [ ] Connect hourly scheduled journeys and grouped incidents for target failures only.
- [ ] Run journey tests, typecheck, and build.

## Task 8: Tabbed Site Dashboard

**Files:**
- Modify: `src/client/lib/api.ts`
- Modify: `src/client/pages/DashboardPage.tsx`
- Modify: `src/client/pages/MonitorDetailPage.tsx`
- Create: `src/client/components/EndpointTab.tsx`
- Create: `src/client/components/ApiTestsTab.tsx`
- Create: `src/client/components/JourneysTab.tsx`
- Create: `src/client/components/IncidentsTab.tsx`
- Create: `src/client/components/SiteSettingsTab.tsx`
- Modify: `src/client/styles.css`
- Test: `e2e/dashboard.spec.ts`
- Create: `e2e/site-monitoring.spec.ts`

- [ ] Update DTOs and dashboard copy from monitor to site while retaining current routes.
- [ ] Build the detail tabs for Overview, Endpoints, API Tests, Journeys, Incidents, and Settings.
- [ ] Add discovery progress/source/confidence, redacted API auth summaries, the guided journey builder, grouped incident timelines, manual-versus-scheduled labels, and operational warnings.
- [ ] Add responsive styles consistent with `DESIGN.md`.
- [ ] Write Playwright routes/fixtures and tests for site creation, discovery management, API checks, journeys, grouped incidents, pause/resume, and logout.
- [ ] Run `npm run test:e2e`.

## Task 9: Verification and Documentation

**Files:**
- Modify: `README.md`
- Modify: `.dev.vars.example`
- Modify: `package.json`

- [ ] Document local migrations, Queue/Browser bindings, encryption key generation, Resend setup, sandbox restrictions, and free-plan quotas.
- [ ] Run `npm test`.
- [ ] Run `npm run typecheck`.
- [ ] Run `npm run build`.
- [ ] Run `npx wrangler deploy --dry-run`.
- [ ] Run `npm run test:e2e`.
- [ ] Start the local app and use the in-app browser to verify login, dashboard, site detail tabs, responsive layout, and no console errors.

