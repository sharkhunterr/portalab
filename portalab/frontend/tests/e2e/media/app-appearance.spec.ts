import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — « Display » inside the app: one place (issue 633: « Me » › Settings › Appearance, no sheet saying
// half of it),
// the portal's appearance settings dressed like the app, within a phone's width.

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.goto("/app/me");
}

for (const width of [360, 412]) {
  test(`display settings in the app at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("button", { name: /^Settings/ }).click({ timeout: 20000 });
    await page.getByRole("button", { name: /^Appearance/ }).click();
    await expect(page).toHaveURL(/\/app\/me\/settings\/appearance$/);
    await expect(page.locator(".theme-card").first()).toBeVisible({ timeout: 20000 });
    await expectNoOverflow(page, `app-appearance@${width}`);
    if (process.env.SHOT_DIR) {
      const dir = process.env.SHOT_DIR;
      await page.screenshot({ path: `${dir}/appearance-${width}.png` });
      const cards = page.locator(".mc-portal__page :is(.appearance-card, .settings-card)");
      const count = await cards.count();
      for (let index = 1; index < count; index += 1) {
        await cards.nth(index).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${dir}/appearance-${width}-${index}.png` });
      }
    }
    const axe = await new AxeBuilder({ page }).include(".mc-portal__page").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}
