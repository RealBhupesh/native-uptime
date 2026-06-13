# Beacon Uptime

A private, one-owner uptime monitor built for Cloudflare. Beacon monitors up to 10 sites, discovers safe same-origin endpoints, runs authenticated API checks every minute, executes one sandbox browser journey per hour, and retains 30 days of history in D1.

## Features

- Safe endpoint discovery from HTML, sitemaps, robots.txt, and OpenAPI documents
- GET/HEAD checks plus sandbox-confirmed mutating API requests with encrypted credentials
- Guided sandbox browser journeys through Cloudflare Browser Rendering
- HTTP assertions, latency, grouped incidents, and hourly TLS expiry checks
- Immediate incident and recovery email with alert deduplication
- Password-protected operations dashboard with signed HTTP-only sessions
- 30-day uptime, latency history, incident ledger, pause/resume, and manual tests
- One-minute Cloudflare Cron Trigger with overlap protection and concurrency capped at five

## Local setup

1. Install dependencies:

   ```bash
   npm install
   ```

2. Create the local D1 database schema:

   ```bash
   npm run db:migrate:local
   ```

3. Generate an admin password hash:

   ```bash
   npm run password:hash
   ```

4. Copy `.dev.vars.example` to `.dev.vars` and fill in the generated hash, random `SESSION_SECRET` and `ENCRYPTION_KEY` values, and optional Resend settings.

5. Run the Worker and Vite client:

   ```bash
   npm run dev
   ```

   Open `http://localhost:5173`.

## Cloudflare deployment

1. Authenticate Wrangler and create D1:

   ```bash
   npx wrangler login
   npx wrangler d1 create uptime-monitor
   ```

2. Create the Queue and replace the placeholder D1 `database_id` in `wrangler.jsonc`:

   ```bash
   npx wrangler queues create uptime-monitor
   ```

3. Apply migrations:

   ```bash
   npm run db:migrate:remote
   ```

4. Configure secrets:

   ```bash
   npx wrangler secret put ADMIN_PASSWORD_HASH
   npx wrangler secret put SESSION_SECRET
   npx wrangler secret put RESEND_API_KEY
   npx wrangler secret put ALERT_EMAIL
   npx wrangler secret put ALERT_FROM
   npx wrangler secret put ENCRYPTION_KEY
   ```

   For Resend's test sender, `ALERT_EMAIL` must be the email associated with your Resend account and `ALERT_FROM` can be `Beacon <onboarding@resend.dev>`.

5. Deploy:

   ```bash
   npm run deploy
   ```

The one-minute Cron Trigger, Queue consumer, and Browser Rendering binding are declared in `wrangler.jsonc` and installed with the deployment. Hourly work rotates through enabled journeys to keep browser usage bounded.

## Verification

```bash
npm test
npm run typecheck
npm run build
npx wrangler deploy --dry-run
npm run test:e2e
```

## Security notes

Beacon rejects localhost and literal private-network URLs, strips URL credentials, follows only bounded same-origin discovery redirects, and limits response inspection to 1 MB. API and journey credentials are encrypted with `ENCRYPTION_KEY` before entering D1. Only sandbox-confirmed mutating checks and sandbox-host browser journeys are accepted. Sessions use `SameSite=Strict`, HTTP-only cookies, signed expiry data, and same-origin mutation checks.
