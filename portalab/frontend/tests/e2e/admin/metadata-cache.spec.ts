import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { NAVIGATION, stubApi } from "../../a11y/support";

// Issue 625 — Settings › Media: how the metadata services' answers are kept, chosen among four ways (long
// term by default, recommended), the settings that way uses beneath, what is kept and a way to empty it —
// within a phone's width too.

const json = (body: unknown) => ({
  status: 200,
  contentType: "application/json",
  body: JSON.stringify(body),
});
const SETTINGS = [
  ["media.metadataCache.mode", "long", "choice", ["off", "short", "long", "complete"]],
  ["media.metadataCache.refreshHours", 24, "number", null],
  ["media.metadataCache.keepDays", 30, "number", null],
  ["media.player.enabled", true, "bool", null],
].map(([key, value, kind, choices]) => ({
  key,
  value,
  default: value,
  kind,
  choices,
  source: "default",
  description: "",
  sensitive: false,
}));

for (const width of [1280, 390]) {
  test(`the metadata cache's settings at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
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
    await page.route("**/api/v1/admin/media/metadata-cache", (route) =>
      route.fulfill(
        json({
          mode: "long",
          stored: 312,
          bytes: 1_468_006,
          memory: 40,
          oldest: "2026-12-01T09:00:00Z",
          kinds: { saga: 40, person: 200, extras: 72 },
        }),
      ),
    );
    await page.goto("/");
    await page.getByLabel(/login/i).first().fill("alex");
    await page
      .getByLabel(/password/i)
      .first()
      .fill("correct horse battery");
    await page.keyboard.press("Enter");
    await page.goto("/admin/configuration?area=media");
    const section = page.getByRole("region", { name: "Metadata cache" });
    await expect(section).toBeVisible({ timeout: 20000 });
    await expect(section.getByRole("radio", { name: "Long term" })).toBeChecked();
    await expect(section.getByText("Refresh after (hours)")).toBeVisible();
    await expect(section.getByText(/312 answers kept/)).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
    if (process.env.SHOT_DIR) {
      await section.scrollIntoViewIfNeeded();
      await section.screenshot({ path: `${process.env.SHOT_DIR}/metadata-cache-${width}.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".metadata-cache").analyze();
    expect(axe.violations).toEqual([]);
  });
}
