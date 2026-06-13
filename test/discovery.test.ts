import { describe, expect, it } from "vitest";
import {
  extractHtmlCandidates,
  extractOpenApiCandidates,
  parseRobots,
  parseSitemap,
  rankDiscoveryCandidates,
} from "../src/worker/domain/discovery";

describe("discovery parsers", () => {
  it("extracts same-origin links, forms, and linked OpenAPI documents from HTML", () => {
    const result = extractHtmlCandidates(
      `
        <a href="/api/health">Health</a>
        <a href="https://other.example/path">Other</a>
        <form action="/checkout" method="post"></form>
        <link rel="service-desc" href="/openapi.json">
      `,
      "https://shop.example/",
    );

    expect(result.urls).toContain("https://shop.example/api/health");
    expect(result.urls).toContain("https://shop.example/checkout");
    expect(result.urls).not.toContain("https://other.example/path");
    expect(result.openApiUrls).toContain("https://shop.example/openapi.json");
  });

  it("parses robots exclusions and sitemap declarations", () => {
    const robots = parseRobots(`
      User-agent: *
      Disallow: /admin
      Sitemap: https://shop.example/sitemap.xml
    `);
    expect(robots.disallowed).toEqual(["/admin"]);
    expect(robots.sitemaps).toEqual(["https://shop.example/sitemap.xml"]);
  });

  it("parses XML sitemap locations", () => {
    expect(
      parseSitemap(
        `<urlset><url><loc>https://shop.example/</loc></url><url><loc>/checkout</loc></url></urlset>`,
        "https://shop.example/sitemap.xml",
      ),
    ).toEqual(["https://shop.example/", "https://shop.example/checkout"]);
  });

  it("extracts safe OpenAPI operations and marks mutating operations as suggestions", () => {
    const result = extractOpenApiCandidates(
      {
        openapi: "3.1.0",
        servers: [{ url: "https://shop.example" }],
        paths: {
          "/api/health": { get: { summary: "Health" } },
          "/orders": { post: { summary: "Create order" } },
        },
      },
      "https://shop.example/openapi.json",
    );
    expect(result).toContainEqual(
      expect.objectContaining({ url: "https://shop.example/api/health", method: "GET", automatic: true }),
    );
    expect(result).toContainEqual(
      expect.objectContaining({ url: "https://shop.example/orders", method: "POST", automatic: false }),
    );
  });

  it("deduplicates, ranks important routes first, and caps automatic candidates at ten", () => {
    const ranked = rankDiscoveryCandidates(
      Array.from({ length: 15 }, (_, index) => ({
        url: `https://shop.example/page-${index}`,
        method: "GET",
        source: "html",
        automatic: true,
      })).concat([
        {
          url: "https://shop.example/api/health",
          method: "GET",
          source: "openapi",
          automatic: true,
        },
        {
          url: "https://shop.example/api/health#fragment",
          method: "GET",
          source: "html",
          automatic: true,
        },
      ]),
      "https://shop.example/",
      10,
    );
    expect(ranked).toHaveLength(10);
    expect(ranked[0]).toMatchObject({ url: "https://shop.example/api/health" });
    expect(ranked.filter((candidate) => candidate.url.includes("/api/health"))).toHaveLength(1);
  });
});

