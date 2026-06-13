import { normalizePublicUrl } from "./targets";

export type HttpMethod = "GET" | "HEAD" | "OPTIONS" | "POST" | "PUT" | "PATCH" | "DELETE";
export type ApiAuth =
  | { type: "none" }
  | { type: "bearer"; token: string }
  | { type: "basic"; username: string; password: string };

export type ApiAssertion =
  | { type: "status"; min: number; max: number; critical: boolean }
  | { type: "latency"; maxMs: number; critical: boolean }
  | { type: "header"; name: string; value?: string; critical: boolean }
  | { type: "text"; value: string; critical: boolean }
  | { type: "json"; path: string; value: unknown; critical: boolean };

export interface ApiCheckInput {
  name: string;
  url: string;
  method?: HttpMethod | string;
  headers?: Array<{ name: string; value: string }>;
  secretHeaders?: Array<{ name: string; value: string }>;
  auth?: ApiAuth;
  body?: string | null;
  bodyType?: "json" | "text" | "form";
  sandboxConfirmed?: boolean;
  assertions?: ApiAssertion[];
}

export interface ValidatedApiCheck extends Omit<ApiCheckInput, "method" | "url" | "name"> {
  name: string;
  url: string;
  method: HttpMethod;
  sandboxConfirmed: boolean;
  auth: ApiAuth;
  headers: Array<{ name: string; value: string }>;
  secretHeaders: Array<{ name: string; value: string }>;
  assertions: ApiAssertion[];
}

export interface AssertionResult {
  type: ApiAssertion["type"];
  critical: boolean;
  passed: boolean;
  message: string;
}

export interface ApiEvaluation {
  ok: boolean;
  state: "healthy" | "degraded" | "down";
  assertions: AssertionResult[];
  message: string;
  excerpt: string;
}

const SAFE_METHODS = new Set<HttpMethod>(["GET", "HEAD", "OPTIONS"]);
const METHODS = new Set<HttpMethod>(["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]);
const MAX_BODY_BYTES = 1024 * 1024;
const SENSITIVE_KEYS = /authorization|password|passwd|token|secret|api[-_]?key|cookie/i;

export function validateApiCheckInput(input: ApiCheckInput): ValidatedApiCheck {
  const name = input.name?.trim();
  if (!name || name.length > 80) throw new Error("Check name is required and must be at most 80 characters");
  const method = (input.method ?? "GET").toUpperCase() as HttpMethod;
  if (!METHODS.has(method)) throw new Error("Unsupported HTTP method");
  if (!SAFE_METHODS.has(method) && !input.sandboxConfirmed) {
    throw new Error("Mutating API checks require sandbox confirmation");
  }

  const headers = input.headers ?? [];
  const secretHeaders = input.secretHeaders ?? [];
  for (const header of [...headers, ...secretHeaders]) {
    if (!header.name.trim() || /[\r\n]/.test(header.name + header.value)) {
      throw new Error("Headers must have valid single-line names and values");
    }
  }

  return {
    ...input,
    name,
    url: normalizePublicUrl(input.url),
    method,
    sandboxConfirmed: Boolean(input.sandboxConfirmed),
    auth: input.auth ?? { type: "none" },
    headers,
    secretHeaders,
    assertions: input.assertions ?? [{ type: "status", min: 200, max: 399, critical: true }],
  };
}

function jsonPathValue(value: unknown, path: string): unknown {
  return path.split(".").filter(Boolean).reduce<unknown>((current, part) => {
    if (current === null || typeof current !== "object") return undefined;
    if (Array.isArray(current) && /^\d+$/.test(part)) return current[Number(part)];
    return (current as Record<string, unknown>)[part];
  }, value);
}

function assertionResult(assertion: ApiAssertion, input: {
  status: number;
  latencyMs: number;
  headers: Headers;
  body: string;
}): AssertionResult {
  switch (assertion.type) {
    case "status": {
      const passed = input.status >= assertion.min && input.status <= assertion.max;
      return {
        type: assertion.type,
        critical: assertion.critical,
        passed,
        message: passed ? `HTTP ${input.status}` : `Expected HTTP ${assertion.min}-${assertion.max}, received ${input.status}`,
      };
    }
    case "latency": {
      const passed = input.latencyMs <= assertion.maxMs;
      return {
        type: assertion.type,
        critical: assertion.critical,
        passed,
        message: passed ? `${input.latencyMs} ms` : `Latency ${input.latencyMs} ms exceeded ${assertion.maxMs} ms`,
      };
    }
    case "header": {
      const actual = input.headers.get(assertion.name);
      const passed = actual !== null && (assertion.value === undefined || actual === assertion.value);
      return {
        type: assertion.type,
        critical: assertion.critical,
        passed,
        message: passed ? `Header ${assertion.name} matched` : `Header ${assertion.name} did not match`,
      };
    }
    case "text": {
      const limited = input.body.slice(0, MAX_BODY_BYTES);
      const passed = limited.toLocaleLowerCase().includes(assertion.value.toLocaleLowerCase());
      return {
        type: assertion.type,
        critical: assertion.critical,
        passed,
        message: passed ? "Expected text found" : `Expected text "${assertion.value}" was not found`,
      };
    }
    case "json": {
      let actual: unknown;
      try {
        actual = jsonPathValue(JSON.parse(input.body.slice(0, MAX_BODY_BYTES)), assertion.path);
      } catch {
        actual = undefined;
      }
      const passed = JSON.stringify(actual) === JSON.stringify(assertion.value);
      return {
        type: assertion.type,
        critical: assertion.critical,
        passed,
        message: passed ? `JSON ${assertion.path} matched` : `JSON ${assertion.path} did not match`,
      };
    }
  }
}

export function evaluateApiResponse(
  input: { status: number; latencyMs: number; headers: Headers; body: string },
  assertions: ApiAssertion[],
): ApiEvaluation {
  const results = assertions.map((assertion) => assertionResult(assertion, input));
  const criticalFailure = results.find((result) => !result.passed && result.critical);
  const noncriticalFailure = results.find((result) => !result.passed);
  const state = criticalFailure ? "down" : noncriticalFailure ? "degraded" : "healthy";
  return {
    ok: state === "healthy",
    state,
    assertions: results,
    message: criticalFailure?.message ?? noncriticalFailure?.message ?? "Healthy",
    excerpt: input.body.slice(0, 1000),
  };
}

function redactString(value: string, secrets: string[]): string {
  return secrets
    .filter(Boolean)
    .sort((left, right) => right.length - left.length)
    .reduce((current, secret) => current.split(secret).join("[REDACTED]"), value);
}

export function redactSensitive<T>(value: T, secrets: string[] = []): T {
  const visit = (current: unknown, key?: string): unknown => {
    if (key && SENSITIVE_KEYS.test(key)) return "[REDACTED]";
    if (typeof current === "string") return redactString(current, secrets);
    if (Array.isArray(current)) return current.map((entry) => visit(entry));
    if (current && typeof current === "object") {
      return Object.fromEntries(
        Object.entries(current as Record<string, unknown>).map(([entryKey, entryValue]) => [
          entryKey,
          visit(entryValue, entryKey),
        ]),
      );
    }
    return current;
  };
  return visit(value) as T;
}

