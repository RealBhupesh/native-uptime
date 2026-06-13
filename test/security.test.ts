import { describe, expect, it } from "vitest";
import { isAllowedMutationOrigin } from "../src/worker/domain/security";

describe("mutation origin validation", () => {
  it("allows the original host forwarded by the local Vite proxy", () => {
    const request = new Request("http://localhost:8787/api/monitors", {
      method: "POST",
      headers: {
        origin: "http://localhost:5173",
        "x-forwarded-host": "localhost:5173",
        "x-forwarded-proto": "http",
      },
    });

    expect(isAllowedMutationOrigin(request)).toBe(true);
  });

  it("rejects a genuinely foreign origin", () => {
    const request = new Request("https://beacon.example/api/monitors", {
      method: "POST",
      headers: { origin: "https://attacker.example" },
    });

    expect(isAllowedMutationOrigin(request)).toBe(false);
  });
});
