import { expect, test } from "@playwright/test";

test("logs in and renders the empty control room", async ({ page }) => {
  let authenticated = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") {
      return route.fulfill({ status: authenticated ? 200 : 401, json: authenticated ? { authenticated: true } : { error: "Unauthorized" } });
    }
    if (url.pathname === "/api/auth/login") {
      authenticated = true;
      return route.fulfill({ status: 200, json: { authenticated: true } });
    }
    if (url.pathname === "/api/dashboard") {
      return route.fulfill({
        status: 200,
        json: { sites: [], summary: { total: 0, healthy: 0, activeIncidents: 0, averageLatency: 0 } },
      });
    }
    return route.fulfill({ status: 404, json: { error: "Not mocked" } });
  });

  await page.goto("/");
  await page.getByLabel("Admin password").fill("correct horse battery staple");
  await page.getByRole("button", { name: "Enter control room" }).click();

  await expect(page.getByRole("heading", { name: "Infrastructure, clearly monitored." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "No signals yet" })).toBeVisible();
});

test("creates a site and starts discovery", async ({ page }) => {
  let created = false;
  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/api/auth/session") return route.fulfill({ status: 200, json: { authenticated: true } });
    if (url.pathname === "/api/dashboard") {
      return route.fulfill({
        status: 200,
        json: {
          sites: created ? [{
            id: 1,
            name: "Shop",
            primary_url: "https://shop.example/",
            enabled: 1,
            current_status: "unknown",
            last_checked_at: null,
            average_latency_ms: null,
            certificate_expires_at: null,
            certificate_warning_days: 14,
            check_count: 1,
            down_count: 0,
            degraded_count: 0,
            uptime30d: 0,
          }] : [],
          summary: { total: created ? 1 : 0, healthy: 0, activeIncidents: 0, averageLatency: 0 },
        },
      });
    }
    if (url.pathname === "/api/sites" && route.request().method() === "POST") {
      created = true;
      return route.fulfill({ status: 201, json: { site: { id: 1 }, discovery: { activated: 1 } } });
    }
    return route.fulfill({ status: 404, json: { error: "Not mocked" } });
  });

  await page.goto("/");
  await page.getByRole("button", { name: "Add site" }).click();
  await page.getByLabel("Display name").fill("Shop");
  await page.getByLabel("Website address").fill("https://shop.example");
  await page.getByRole("button", { name: "Save site and scan" }).click();
  await expect(page.getByRole("heading", { name: "Shop" })).toBeVisible();
});
