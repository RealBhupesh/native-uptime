import { describe, expect, it } from "vitest";
import {
  assertAllowedRedirect,
  isPrivateHostname,
  normalizePublicUrl,
  sameOrigin,
} from "../src/worker/domain/targets";

describe("public target validation", () => {
  it("normalizes public HTTP URLs and strips credentials and fragments", () => {
    expect(normalizePublicUrl("https://user:pass@Example.COM:443/api?q=1#secret")).toBe(
      "https://example.com/api?q=1",
    );
  });

  it.each([
    "localhost",
    "api.localhost",
    "127.0.0.1",
    "10.1.2.3",
    "172.16.1.1",
    "192.168.1.1",
    "169.254.1.1",
    "0.0.0.0",
    "::1",
    "fc00::1",
    "fd12::1",
    "fe80::1",
  ])("rejects private or reserved hostname %s", (hostname) => {
    expect(isPrivateHostname(hostname)).toBe(true);
    const urlHost = hostname.includes(":") ? `[${hostname}]` : hostname;
    expect(() => normalizePublicUrl(`http://${urlHost}/`)).toThrow("public host");
  });

  it("rejects unsupported protocols", () => {
    expect(() => normalizePublicUrl("file:///etc/passwd")).toThrow("HTTP or HTTPS");
  });

  it("enforces same-origin redirects when requested", () => {
    expect(() =>
      assertAllowedRedirect("https://example.com/start", "https://evil.example/end", {
        sameOriginOnly: true,
      }),
    ).toThrow("same origin");
    expect(
      assertAllowedRedirect("https://example.com/start", "/end", { sameOriginOnly: true }),
    ).toBe("https://example.com/end");
  });

  it("compares normalized origins", () => {
    expect(sameOrigin("https://EXAMPLE.com:443/a", "https://example.com/b")).toBe(true);
    expect(sameOrigin("https://example.com", "http://example.com")).toBe(false);
  });
});
