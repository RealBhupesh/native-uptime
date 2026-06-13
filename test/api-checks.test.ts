import { describe, expect, it } from "vitest";
import {
  evaluateApiResponse,
  redactSensitive,
  validateApiCheckInput,
} from "../src/worker/domain/api-checks";

describe("manual API check validation", () => {
  it("requires sandbox confirmation for mutating methods", () => {
    expect(() =>
      validateApiCheckInput({
        name: "Create order",
        url: "https://sandbox.example.com/orders",
        method: "POST",
        sandboxConfirmed: false,
      }),
    ).toThrow("sandbox");
  });

  it("accepts bearer, basic, and custom secret headers", () => {
    expect(
      validateApiCheckInput({
        name: "Checkout",
        url: "https://sandbox.example.com/checkout",
        method: "POST",
        sandboxConfirmed: true,
        auth: { type: "bearer", token: "secret" },
        secretHeaders: [{ name: "x-api-key", value: "key" }],
      }),
    ).toMatchObject({ method: "POST", sandboxConfirmed: true });
  });
});

describe("API response assertions", () => {
  it("classifies successful status, latency, headers, text, and JSON assertions as healthy", () => {
    const result = evaluateApiResponse(
      {
        status: 201,
        latencyMs: 120,
        headers: new Headers({ "x-request-id": "abc-123" }),
        body: '{"data":{"state":"paid"},"message":"Checkout Complete"}',
      },
      [
        { type: "status", min: 200, max: 299, critical: true },
        { type: "latency", maxMs: 500, critical: false },
        { type: "header", name: "x-request-id", value: "abc-123", critical: true },
        { type: "text", value: "checkout complete", critical: true },
        { type: "json", path: "data.state", value: "paid", critical: true },
      ],
    );

    expect(result).toMatchObject({ state: "healthy", ok: true });
    expect(result.assertions.every((assertion) => assertion.passed)).toBe(true);
  });

  it("classifies noncritical failures as degraded and critical failures as down", () => {
    expect(
      evaluateApiResponse(
        { status: 200, latencyMs: 900, headers: new Headers(), body: "ok" },
        [{ type: "latency", maxMs: 500, critical: false }],
      ).state,
    ).toBe("degraded");

    expect(
      evaluateApiResponse(
        { status: 503, latencyMs: 20, headers: new Headers(), body: "down" },
        [{ type: "status", min: 200, max: 299, critical: true }],
      ).state,
    ).toBe("down");
  });

  it("limits text matching to the first megabyte", () => {
    const body = `${"a".repeat(1024 * 1024)}needle`;
    expect(
      evaluateApiResponse(
        { status: 200, latencyMs: 1, headers: new Headers(), body },
        [{ type: "text", value: "needle", critical: true }],
      ).state,
    ).toBe("down");
  });
});

describe("secret redaction", () => {
  it("redacts nested values and known secret strings without mutating the source", () => {
    const source = {
      authorization: "Bearer abc",
      nested: { password: "hunter2", note: "token abc appeared" },
      body: ["safe", "hunter2"],
    };

    expect(redactSensitive(source, ["abc", "hunter2"])).toEqual({
      authorization: "[REDACTED]",
      nested: { password: "[REDACTED]", note: "token [REDACTED] appeared" },
      body: ["safe", "[REDACTED]"],
    });
    expect(source.nested.password).toBe("hunter2");
  });
});

