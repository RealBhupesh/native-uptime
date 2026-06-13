import { z } from "zod";
import { normalizePublicUrl } from "./targets";

const monitorInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: z.string().url(),
  keyword: z.string().trim().max(200).optional().nullable(),
  certificateWarningDays: z.number().int().min(1).max(90).default(14),
});

export type MonitorInput = z.input<typeof monitorInputSchema>;
export interface ValidatedMonitorInput {
  name: string;
  url: string;
  keyword: string | null;
  certificateWarningDays: number;
}

function isPrivateIpv4(hostname: string): boolean {
  const parts = hostname.split(".").map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) {
    return false;
  }

  return (
    parts[0] === 10 ||
    parts[0] === 127 ||
    (parts[0] === 169 && parts[1] === 254) ||
    (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
    (parts[0] === 192 && parts[1] === 168) ||
    parts[0] === 0
  );
}

function isPrivateHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe80:") ||
    isPrivateIpv4(normalized)
  );
}

export function validateMonitorInput(input: MonitorInput): ValidatedMonitorInput {
  const parsed = monitorInputSchema.parse(input);
  const url = new URL(parsed.url);

  if (!["http:", "https:"].includes(url.protocol) || isPrivateHostname(url.hostname)) {
    throw new Error("Monitor URL must use HTTP or HTTPS and resolve to a public host");
  }

  url.username = "";
  url.password = "";

  return {
    name: parsed.name,
    url: url.toString(),
    keyword: parsed.keyword || null,
    certificateWarningDays: parsed.certificateWarningDays,
  };
}

export const siteInputSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(80),
  primaryUrl: z.string().min(1, "URL is required"),
  certificateWarningDays: z.number().int().min(1).max(90).default(14),
  sandboxHosts: z.array(z.string().trim().min(1)).max(20).default([]),
  discoveryEnabled: z.boolean().default(true),
});

export type SiteInput = z.input<typeof siteInputSchema>;
export interface ValidatedSiteInput {
  name: string;
  primaryUrl: string;
  certificateWarningDays: number;
  sandboxHosts: string[];
  discoveryEnabled: boolean;
}

export function validateSiteInput(input: SiteInput): ValidatedSiteInput {
  const parsed = siteInputSchema.parse(input);
  const primaryUrl = normalizePublicUrl(parsed.primaryUrl);
  const primaryHost = new URL(primaryUrl).hostname;
  const sandboxHosts = [...new Set(parsed.sandboxHosts.map((host) => host.toLowerCase()))];
  if (sandboxHosts.some((host) => host === primaryHost && !/sandbox|test|staging|dev/i.test(host))) {
    throw new Error("Production primary hosts cannot be added as sandbox hosts");
  }
  return { ...parsed, primaryUrl, sandboxHosts };
}

export function validationFields(error: unknown): Record<string, string[]> {
  if (!(error instanceof z.ZodError)) return { form: [error instanceof Error ? error.message : "Invalid input"] };
  const flattened = z.flattenError(error);
  return Object.fromEntries(
    Object.entries(flattened.fieldErrors).map(([key, messages]) => [
      key,
      Array.isArray(messages) ? messages.map(String) : [],
    ]),
  );
}
