export type CheckReason =
  | "healthy"
  | "bad_status"
  | "keyword_missing"
  | "timeout"
  | "network_error"
  | "tls_error";

export interface CheckClassification {
  ok: boolean;
  reason: CheckReason;
  message: string;
}

export function classifyResponse(input: {
  status: number;
  body: string;
  keyword?: string | null;
}): CheckClassification {
  if (input.status < 200 || input.status >= 400) {
    return {
      ok: false,
      reason: "bad_status",
      message: `HTTP ${input.status}`,
    };
  }

  if (input.keyword && !input.body.toLocaleLowerCase().includes(input.keyword.toLocaleLowerCase())) {
    return {
      ok: false,
      reason: "keyword_missing",
      message: `Expected keyword "${input.keyword}" was not found`,
    };
  }

  return { ok: true, reason: "healthy", message: "Healthy" };
}

