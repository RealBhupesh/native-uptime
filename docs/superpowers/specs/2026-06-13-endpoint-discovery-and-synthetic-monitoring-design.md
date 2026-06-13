# Endpoint Discovery and Synthetic Monitoring Design

**Date:** 2026-06-13
**Status:** Approved design

## Summary

Extend the personal uptime monitor from one URL check per monitor into a site-centered monitoring system. Each site can monitor its primary URL, up to 10 automatically discovered public endpoints, manually configured authenticated API requests, and guided sandbox checkout journeys.

The system remains private, single-owner, and limited to 10 sites. It runs ordinary HTTP checks every minute, browser journeys hourly, stores 30 days of history in D1, and sends one grouped incident email per affected site.

## Goals

- Discover useful public pages and API endpoints from a site address.
- Automatically activate up to 10 ranked, read-only discovered checks per site.
- Support manual HTTP/API requests with authentication, request bodies, and assertions.
- Support guided browser journeys for sandbox checkout and other critical flows.
- Preserve one-minute HTTP monitoring while respecting Cloudflare free-plan limits.
- Group related endpoint failures into one site incident and one alert sequence.
- Keep credentials encrypted and sensitive request data out of logs, APIs, and emails.

## Non-Goals

- Crawling or testing endpoints on unrelated origins automatically.
- Guessing private API routes that are not linked or described by the site.
- Automatically executing mutating methods or submitting discovered forms.
- Running checkout journeys against production payment systems.
- Supporting OAuth token refresh, interactive form-login authentication, teams, public status pages, SMS, or webhooks in this version.
- Guaranteeing complete discovery of every backend route from only a public site address.

## Product Model

The current `monitor` concept becomes a **site**. A site is the ownership and incident boundary and contains:

- One primary website check.
- Zero to 10 automatically discovered endpoint checks.
- Manually configured API checks within the account-wide enabled-check budget.
- Guided browser journeys for sandbox hosts.

The account remains limited to 10 sites. Auto-discovery is capped at 10 active endpoints per site. The UI must explain that private, unlinked, and authenticated APIs cannot be inferred reliably and need manual configuration.

## Architecture

### Worker Responsibilities

The existing Hono Worker continues to serve the authenticated dashboard and API. Monitoring code is separated into focused modules:

- **Discovery service:** fetches allowed discovery sources, normalizes candidates, ranks them, and creates endpoint checks.
- **HTTP check runner:** executes primary, discovered, and manual API checks.
- **Journey runner:** executes guided browser steps through Cloudflare Playwright.
- **Scheduler:** selects due work, acquires leases, and publishes bounded queue messages.
- **Incident service:** updates endpoint state and grouped site incidents.
- **Notification service:** records and delivers deduplicated Resend messages.
- **Maintenance service:** refreshes TLS data and removes expired records.

### Scheduling

A one-minute Cron Trigger orchestrates the run and executes the first bounded shard:

1. Acquire a short D1 scheduler lease.
2. Select due enabled HTTP checks.
3. Group them by site.
4. Execute the first shard of no more than 50 external requests.
5. Publish overflow queue messages containing no more than 50 external requests each.
6. Release or allow the lease to expire.

Queue consumers execute checks with global concurrency 5 and a 10-second timeout per request. A failed check is isolated and does not abort the remaining batch.

This split is required for the free Queue budget. At the maximum of 10 sites with one primary check and 10 discovered checks each, the Cron executes 50 checks and publishes two overflow messages for the remaining 60. Two delivered messages per minute consume about 8,640 Queue operations per day, leaving limited headroom for retries and alerts. A quota guard stops optional queue work and raises an operational warning before the daily allowance is exhausted; it does not silently claim that skipped checks succeeded.

An hourly Cron selects due browser journeys and maintenance work. Journey messages are processed separately from HTTP checks so browser quota failures cannot delay uptime checks.

Manual runs bypass scheduled uptime calculations, but use the same validation, execution, sanitization, and result-classification code.

### Overlap Protection

Every scheduled unit has a D1 lease key and expiration. Acquisition is conditional, and stale leases can be replaced after expiry. Check executions also receive a deterministic run key derived from the check ID and scheduled minute. A unique database constraint prevents duplicate persisted results when Cron or Queue delivery overlaps.

## Public Discovery

Discovery runs immediately after a site is created and can be rerun manually. It reads:

- `robots.txt`.
- Sitemap URLs declared by `robots.txt`.
- Conventional same-origin sitemap locations.
- Same-origin links and forms found in bounded HTML responses.
- Linked OpenAPI or Swagger documents.
- A small allowlist of conventional same-origin OpenAPI document locations.

Discovery does not use a browser session. It follows redirects only while the destination remains allowed, applies response and traversal limits, and identifies itself with a dedicated user agent.

### Candidate Rules

- Only `http` and `https` URLs are accepted.
- Automatic candidates must remain on the configured site origin.
- URL fragments are removed and equivalent URLs are deduplicated.
- Tracking parameters are removed; functional query parameters are retained.
- `robots.txt` exclusions are honored.
- Private, loopback, link-local, and reserved network destinations are rejected before every fetch and after every redirect.
- HTML and specification bodies are bounded to 1 MB.
- Crawl depth, page count, redirects, and total discovery requests are bounded.

### Ranking

Candidates are ranked using deterministic signals:

1. Explicit health, readiness, status, or API documentation routes.
2. OpenAPI-described safe operations.
3. Routes related to authentication, account, cart, checkout, and payment status.
4. Other same-origin application pages.

The top 10 unique candidates are activated immediately. Each stores its source, confidence, and discovery timestamp. Users can pause, edit, or delete any discovered check. Rerunning discovery does not recreate a user-deleted endpoint unless the user explicitly restores it.

### Safety

Automatically discovered checks use only `GET`, `HEAD`, or `OPTIONS`. They never submit forms, attach stored credentials, or execute `POST`, `PUT`, `PATCH`, or `DELETE`.

OpenAPI import may identify unsafe operations, but those appear only as inactive suggestions for the manual API builder. They are never run automatically.

## Manual API Checks

The request builder supports:

- HTTP method, URL, query parameters, headers, and an optional body.
- JSON, text, or form-encoded request bodies.
- Bearer tokens and API keys.
- Basic authentication.
- Custom secret headers.
- A 10-second timeout by default.

Version 1 does not support OAuth refresh flows or automated form login.

Manual requests may use unsafe methods only after the user confirms that the destination is a sandbox or test environment. The hostname is saved in a site-level sandbox allowlist. Production payment credentials and real card data are forbidden.

The free-plan deployment allows at most 110 enabled scheduled HTTP checks across the account. Manual checks may be created beyond this limit but cannot be enabled until another scheduled check is paused. This preserves the maximum configuration of 10 sites, each with one primary check and 10 discovered checks, while making quota behavior explicit.

### Assertions

A manual check can assert:

- An allowed status code or status range.
- Maximum latency.
- Header presence or value.
- Case-insensitive text presence in the first 1 MB.
- A JSON field value using a restricted path syntax.

The test action executes the request immediately and displays a redacted result before saving.

## Guided Browser Journeys

Browser journeys run hourly and only against configured sandbox hosts. The guided builder supports ordered steps:

- Navigate to an allowed URL.
- Click an element.
- Fill a field.
- Select an option.
- Wait for an element or URL.
- Assert visible text, element state, or URL.

Selectors prefer accessible roles, labels, text, and test IDs. CSS selectors are available as an advanced fallback. Each step has a bounded timeout, and the whole journey must finish within a strict duration budget.

Secret field values are encrypted. They are injected only at execution time and are never returned by read APIs. Screenshots, traces, HTML excerpts, logs, and emails must redact configured secret values. Version 1 stores failure metadata and a sanitized screenshot only when it can be produced without exposing secrets.

Browser quota exhaustion, session startup errors, and Cloudflare platform failures produce an operational warning. They do not mark the monitored site down.

## Credentials and Security

A single Worker encryption master key is stored as a Cloudflare secret. Per-record random nonces and AES-GCM encrypt credentials before storage in D1. The ciphertext, nonce, algorithm version, and key version are stored; plaintext is never persisted.

Secret values:

- Are accepted only over authenticated, CSRF-protected APIs.
- Are omitted from subsequent API responses.
- Are replaced rather than revealed during editing.
- Are decrypted only immediately before an authorized check.
- Are redacted from request previews, check results, logs, screenshots, and notifications.

All outbound fetches use SSRF defenses, including hostname resolution checks and redirect revalidation. The existing signed, HTTP-only admin session remains the dashboard authentication mechanism.

## Check Classification

Every endpoint and journey has an independent state:

- **Healthy:** all critical assertions pass.
- **Degraded:** a configured latency threshold, TLS warning, or noncritical assertion fails.
- **Down:** timeout, network failure, TLS connection failure, unexpected critical status, critical assertion failure, or failed browser step.
- **Unknown:** no scheduled result exists or execution was blocked by an internal platform error.

Operational failures in the monitor itself are recorded separately from target failures. Queue delays, email errors, browser quota limits, discovery errors, and database errors must not be reported as customer-site downtime.

## Grouped Site Incidents

Each site can have one open downtime incident.

1. The first down result opens the site incident immediately and adds the endpoint as affected.
2. One down email is queued for that incident.
3. Later endpoint failures join the same incident and timeline without additional emails.
4. The incident records the first failure, latest failure, affected checks, event history, and sanitized diagnostic summaries.
5. Affected checks leave the active failure set after their next successful scheduled check.
6. The incident closes when the active failure set is empty.
7. One recovery email reports total duration and all affected checks.

A site is shown as down while it has an open downtime incident, degraded when it has no open incident but one or more degraded checks, healthy when all enabled checks are healthy, and unknown when no meaningful scheduled result exists.

TLS expiry warnings do not open downtime incidents. They are sent at the configured 14-day threshold and deduplicated for 24 hours.

## Notifications

Notification intent is persisted before delivery. Each notification has a deterministic idempotency key based on site, incident, event kind, and transition time.

Resend receives that idempotency key on every attempt. Temporary failures are retried through the queue with bounded exponential backoff. Permanent failures are marked failed and displayed in the dashboard. Notification failures never roll back monitoring state or create duplicate incidents.

Emails contain:

- Site name and primary URL.
- Incident state and timestamps.
- Affected endpoint or journey names.
- Sanitized failure summaries.
- A dashboard link.

They never contain authorization values, secret headers, request bodies, filled browser values, or unredacted response content.

## Data Model

The schema evolves around these entities:

- **sites:** site identity, primary URL, enabled state, aggregate status, TLS metadata, sandbox hosts, and timestamps.
- **checks:** primary, discovered, or manual HTTP check definitions and schedules.
- **check_secrets:** encrypted authentication and secret-header material.
- **check_results:** scheduled or manual result, classification, status, latency, assertion outcomes, and sanitized excerpt.
- **discovery_runs:** lifecycle, source counts, warnings, and limits reached.
- **discovery_candidates:** normalized URL, source, confidence, decision, and deletion suppression.
- **journeys:** site-owned browser workflow, hourly schedule, sandbox policy, and enabled state.
- **journey_steps:** ordered action or assertion definitions.
- **journey_secrets:** encrypted field inputs.
- **journey_results:** classification, failed step, timing, and sanitized artifact reference.
- **incidents:** one site-level incident with open and close timestamps.
- **incident_events:** endpoints joining, recovering, and diagnostic timeline entries.
- **incident_checks:** affected checks and whether each is still failing.
- **notifications:** delivery state, idempotency key, attempts, and sanitized error.
- **leases:** scheduler and execution overlap protection.

Existing monitor rows and history are migrated into sites with one primary check each. Existing incidents become site incidents associated with that primary check.

## Dashboard

The site detail page uses these tabs:

- **Overview:** aggregate health, current incident, uptime, latency, TLS, endpoint coverage, and recent journey outcome.
- **Endpoints:** primary and discovered checks, discovery source, confidence, state, controls, and rerun-discovery action.
- **API Tests:** manual request definitions, redacted authentication summary, assertions, and test action.
- **Journeys:** guided workflow editor, sandbox policy, last run, and manual run.
- **Incidents:** grouped incident history and affected-check timeline.
- **Settings:** site identity, alert recipient, sandbox hosts, discovery controls, and deletion.

Failures identify the exact endpoint or journey step, timing, HTTP status when available, assertion outcome, and sanitized response excerpt. Manual results are visibly labeled and excluded from uptime calculations.

## Retention and Maintenance

- Raw HTTP results, journey results, incidents, incident events, and notification records are retained for 30 days.
- Hourly maintenance deletes expired records in bounded batches.
- TLS metadata is refreshed hourly for HTTPS sites and endpoints where applicable.
- Discovery metadata needed to suppress deleted candidates remains while the site exists.
- Response content is not stored beyond the bounded sanitized excerpt.
- The dashboard warns when platform quotas prevent scheduled execution.

## API Surface

The authenticated API adds resource-oriented endpoints for:

- Site creation, reading, updating, pausing, deletion, and manual primary tests.
- Discovery start, status, candidates, activation, pause, edit, deletion, and restore.
- Manual API check CRUD and test execution.
- Journey CRUD, step editing, validation, and manual execution.
- Site overview, trends, incidents, and operational warnings.

Mutation routes retain CSRF/origin validation. Secret-bearing update responses return only a boolean such as `credentialsConfigured`.

## Error Handling

- Validation errors return structured field errors without executing outbound requests.
- Target failures produce normal check results and can affect site health.
- Internal/platform failures produce operational events and preserve the prior target state.
- Queue messages are idempotent and retryable.
- Partial discovery results are retained with warnings when limits or individual fetch errors occur.
- A failed endpoint, assertion, email, or browser journey cannot abort unrelated work.

## Testing Strategy

### Unit Tests

- URL normalization, deduplication, ranking, and robots rules.
- SSRF and redirect rejection.
- OpenAPI operation extraction and safe-method filtering.
- Request validation, timeout behavior, and assertion evaluation.
- AES-GCM encryption, key-version handling, and redaction.
- Healthy, degraded, down, and unknown classification.
- Grouped incident opening, endpoint joining, recovery, and closure.
- Notification and TLS deduplication.
- Lease acquisition, expiry, and deterministic run keys.
- Retention cutoffs and bounded cleanup.

### Worker Integration Tests

Use the Cloudflare Vitest Workers runtime for:

- D1 migrations and persistence.
- Authentication and CSRF protection.
- Site migration from the existing monitor model.
- Discovery with controlled sitemap, HTML, robots, and OpenAPI fixtures.
- Queue production and consumption boundaries.
- Scheduled HTTP, hourly journey, TLS, and cleanup handlers.
- Resend temporary and permanent failures.
- Browser startup, quota, timeout, and target-failure distinctions.

### Browser Tests

Use Playwright for:

- Login and logout.
- Adding a site and viewing immediate discovery progress.
- Managing an automatically activated endpoint.
- Creating and testing an authenticated API check.
- Building and manually testing a sandbox journey.
- Viewing grouped incidents and recovery.
- Pausing and resuming sites and child checks.

### Deployment Verification

Deploy controlled fixtures for healthy, failing, slow, keyword-mismatch, authenticated API, and sandbox checkout behavior. Verify:

- One-minute checks and hourly journey scheduling.
- Down and recovery transitions.
- One grouped down email and one recovery email.
- Secret redaction in the dashboard, logs, and email.
- Browser and queue quota warnings do not create false incidents.

## Platform Constraints

The design assumes Cloudflare Workers Free plan constraints as of 2026-06-13:

- 50 external subrequests per Worker invocation.
- 10,000 Queue operations per day, with roughly three operations per delivered message.
- 10 Browser Run minutes per day.
- 500 MB per free D1 database.

Batch sizes, journey duration, and enabled-check counts must be observable and configurable so the owner can reduce usage. If actual use exceeds free allocations, the system should report the constraint clearly rather than silently skipping checks.

## Rollout

1. Add the site/check schema and migrate existing monitor data.
2. Move the current primary HTTP checker onto the new check model.
3. Add queue-sharded scheduling and grouped incidents.
4. Add bounded public discovery and endpoint management.
5. Add manual authenticated API checks and encrypted secrets.
6. Add hourly guided sandbox journeys.
7. Add the tabbed site dashboard, warnings, and deployment fixtures.

Each stage keeps the existing primary monitor behavior usable while the broader model is introduced.
