const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export function shouldInspectCertificate(lastCheckedAt: string | null, now = new Date()): boolean {
  if (!lastCheckedAt) return true;
  return now.getTime() - new Date(lastCheckedAt).getTime() >= HOUR_MS;
}

export function shouldWarnCertificate(
  expiresAt: string,
  warningDays: number,
  lastAlertAt: string | null,
  now = new Date(),
): boolean {
  const remaining = new Date(expiresAt).getTime() - now.getTime();
  if (remaining > warningDays * DAY_MS) return false;
  return !lastAlertAt || now.getTime() - new Date(lastAlertAt).getTime() >= DAY_MS;
}

