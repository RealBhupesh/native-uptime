import { describe, expect, it } from "vitest";
import {
  classifyJourneyFailure,
  validateJourneyInput,
} from "../src/worker/domain/journeys";

describe("journey validation", () => {
  it("accepts guided steps on configured sandbox hosts", () => {
    expect(
      validateJourneyInput(
        {
          name: "Sandbox checkout",
          steps: [
            { type: "navigate", url: "https://sandbox.example.com/cart" },
            { type: "fill", locator: { strategy: "label", value: "Email" }, value: "test@example.com" },
            { type: "click", locator: { strategy: "role", value: "button", name: "Pay" } },
            { type: "assertText", value: "Order complete" },
          ],
        },
        ["sandbox.example.com"],
      ).steps,
    ).toHaveLength(4);
  });

  it("rejects navigation outside sandbox hosts and prefers accessible locators", () => {
    expect(() =>
      validateJourneyInput(
        {
          name: "Production checkout",
          steps: [{ type: "navigate", url: "https://shop.example.com/checkout" }],
        },
        ["sandbox.example.com"],
      ),
    ).toThrow("sandbox");
    expect(() =>
      validateJourneyInput(
        {
          name: "Bad selector",
          steps: [{ type: "click", locator: { strategy: "css", value: "" } }],
        },
        ["sandbox.example.com"],
      ),
    ).toThrow("locator");
  });
});

describe("journey failure classification", () => {
  it("distinguishes target step failures from Browser Run platform failures", () => {
    expect(classifyJourneyFailure(new Error("assertion failed"), 3)).toMatchObject({
      state: "down",
      failedStep: 3,
    });
    expect(classifyJourneyFailure(new Error("Browser binding unavailable"), null)).toMatchObject({
      state: "unknown",
      operational: true,
    });
  });
});

