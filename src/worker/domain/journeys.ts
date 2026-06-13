import { normalizePublicUrl } from "./targets";

export type JourneyLocator =
  | { strategy: "role"; value: string; name?: string }
  | { strategy: "label" | "text" | "testId" | "css"; value: string };

export type JourneyStep =
  | { type: "navigate"; url: string }
  | { type: "click"; locator: JourneyLocator }
  | { type: "fill"; locator: JourneyLocator; value?: string; secretKey?: string }
  | { type: "select"; locator: JourneyLocator; value: string }
  | { type: "waitFor"; locator: JourneyLocator }
  | { type: "waitForUrl"; value: string }
  | { type: "assertText"; value: string }
  | { type: "assertVisible"; locator: JourneyLocator }
  | { type: "assertUrl"; value: string };

export interface JourneyInput {
  name: string;
  steps: JourneyStep[];
  secrets?: Record<string, string>;
}

function validateLocator(locator: JourneyLocator | undefined): JourneyLocator {
  if (!locator || !["role", "label", "text", "testId", "css"].includes(locator.strategy)) {
    throw new Error("Each interactive step requires a supported locator");
  }
  if (!locator.value?.trim()) throw new Error("Each locator must include a value");
  return { ...locator, value: locator.value.trim() };
}

export function validateJourneyInput(
  input: JourneyInput,
  sandboxHosts: string[],
): Required<JourneyInput> {
  const name = input.name?.trim();
  if (!name || name.length > 80) throw new Error("Journey name is required and must be at most 80 characters");
  if (!Array.isArray(input.steps) || input.steps.length === 0 || input.steps.length > 30) {
    throw new Error("A journey requires between 1 and 30 steps");
  }
  const allowedHosts = new Set(sandboxHosts.map((host) => host.toLowerCase()));
  const steps = input.steps.map((step): JourneyStep => {
    switch (step.type) {
      case "navigate": {
        const url = normalizePublicUrl(step.url);
        if (!allowedHosts.has(new URL(url).hostname.toLowerCase())) {
          throw new Error("Journey navigation must remain on a configured sandbox host");
        }
        return { type: "navigate", url };
      }
      case "click":
      case "waitFor":
      case "assertVisible":
        return { ...step, locator: validateLocator(step.locator) };
      case "fill":
        if (!step.value && !step.secretKey) throw new Error("Fill steps require a value or secret key");
        return { ...step, locator: validateLocator(step.locator) };
      case "select":
        if (!step.value) throw new Error("Select steps require a value");
        return { ...step, locator: validateLocator(step.locator) };
      case "waitForUrl":
      case "assertText":
      case "assertUrl":
        if (!step.value?.trim()) throw new Error(`${step.type} steps require a value`);
        return { ...step, value: step.value.trim() };
      default:
        throw new Error("Unsupported journey step");
    }
  });
  return { name, steps, secrets: input.secrets ?? {} };
}

export function classifyJourneyFailure(
  error: unknown,
  failedStep: number | null,
): {
  state: "down" | "unknown";
  operational: boolean;
  failedStep: number | null;
  message: string;
} {
  const message = error instanceof Error ? error.message : "Journey failed";
  const operational =
    failedStep === null ||
    /browser binding|browser run|quota|session startup|launch|platform/i.test(message);
  return {
    state: operational ? "unknown" : "down",
    operational,
    failedStep,
    message: operational ? "Browser Run could not execute this journey" : message,
  };
}

