import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { NAVIGATION, stubApi } from "../../a11y/support";

// Issue 669 — the Configuration page: areas on the side with the open one's sections, a line per setting, the
// advanced ones one press away; everything found by the search; within a phone's width too.

const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const setting = (key: string, value: unknown, kind: string, more: Record<string, unknown> = {}) => ({
  key,
  value,
  default: value,
  kind,
  source: "default",
  description: key,
  sensitive: false,
  scopes: ["global"],
  ...more,
});
// a real portal's list may be given to look at the page as it is (SETTINGS_FILE, with SHOT_DIR)
const SETTINGS = process.env.SETTINGS_FILE
  ? JSON.parse(readFileSync(process.env.SETTINGS_FILE, "utf-8")).settings
  : [
      setting("media.player.enabled", true, "boolean"),
      setting("media.player.maxQuality", "8m", "string", { default: "original", source: "global" }),
      setting("media.player.castBaseUrl", "", "string"),
      setting("media.player.autoHoldSeconds", 60, "integer"),
      setting("media.apps.enabled", true, "boolean"),
      setting("media.apps.backgroundTrailers", false, "boolean", {
        scopes: ["global", "user"],
        user_overridable: true,
      }),
      setting("media.requests.quotaPerPeriod", 10, "integer"),
      setting("requests.config", { kinds: ["book"] }, "json"),
      setting("i18n.defaultTimeZone", "UTC", "string"),
      setting("i18n.fallbackChain", ["en"], "list", { items: "string" }),
      setting("identity.passwordPolicy", { min_length: 12, max_length: 256 }, "json"),
      setting("security.egress.enabled", false, "boolean"),
      setting("security.egress.hosts", ["themoviedb.org"], "list", { items: "string" }),
    ];

async function open(page: Page, area: string) {
  await stubApi(page);
  await page.route("**/api/v1/me/navigation", (route) =>
    route.fulfill(
      json({
        ...NAVIGATION,
        sections: [
          ...NAVIGATION.sections,
          {
            key: "admin",
            label_key: "nav.section.admin",
            audience: "administration",
            direct: false,
            topics: [],
            entries: [
              {
                key: "shell.admin.configuration",
                label_key: "nav.admin.configuration",
                route: "/admin/configuration",
              },
            ],
          },
        ],
      }),
    ),
  );
  await page.route("**/api/v1/admin/config", (route) => route.fulfill(json({ settings: SETTINGS })));
  await page.route("**/api/v1/admin/notifications/policy", (route) =>
    route.fulfill(json({ categories: [], digest: "off" })),
  );
  await page.goto("/");
  await page.getByLabel(/login/i).first().fill("alex");
  await page
    .getByLabel(/password/i)
    .first()
    .fill("correct horse battery");
  await page.keyboard.press("Enter");
  await page.goto(`/admin/configuration?area=${area}`);
}

const NAMES: Record<string, string> = {
  general: "Portal",
  authentication: "Sign-in",
  media: "Media and player",
  security: "Security and data",
  ...(process.env.SETTINGS_FILE
    ? {
        defaults: "Default preferences",
        members: "Members and community",
        content: "News and content",
        communication: "Communication and support",
        engagement: "Game and shop",
        ai: "AI assistant",
        automations: "Automations and plugins",
        services: "Services and monitoring",
      }
    : {}),
};

for (const width of [1280, 390]) {
  test(`the settings, area by area, at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height: 900 });
    await open(page, "media");
    const player = page.getByRole("region", { name: "Video player" });
    await expect(player).toBeVisible({ timeout: 20_000 });
    const apps = page.getByRole("region", { name: "Phone and TV apps" });
    await expect(apps.getByRole("switch", { name: "Trailers behind the titles' pages" })).toBeVisible();
    const more = player.getByRole("button", { name: /advanced setting/ });
    await more.click();
    await expect(player.getByLabel("Casting address")).toBeVisible();
    await more.click();
    for (const [area, name] of Object.entries(NAMES)) {
      await page
        .getByRole("navigation", { name: "Areas" })
        .getByRole("button", { name, exact: true })
        .click();
      await expect(page.getByRole("heading", { level: 2, name, exact: true })).toBeVisible();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow, area).toBeLessThanOrEqual(0);
      if (process.env.SHOT_DIR) {
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${process.env.SHOT_DIR}/set-${area}-${width}.png`, fullPage: true });
      }
      const axe = await new AxeBuilder({ page }).include(".settings-explorer").analyze();
      expect(
        axe.violations.map((v) => `${area}: ${v.id} ${v.nodes[0]?.html}`),
        area,
      ).toEqual([]);
    }
    await page.getByRole("searchbox", { name: "Find a setting" }).fill("hosts");
    await expect(page.getByText("Extra allowed hosts")).toBeVisible();
  });
}
