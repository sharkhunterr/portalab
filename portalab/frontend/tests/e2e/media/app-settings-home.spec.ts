import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 633 — « All my settings » as the phone app's own screen (the pages as grouped rows, a search through
// every setting) and its pages in app screens, their parts titled as the app's sections, their yes-or-no as
// the app's switches; nothing wider than a small phone.

async function open(page: Page, path: string) {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.goto(path);
}

async function checked(page: Page, name: string) {
  await expectNoOverflow(page, name);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
  const axe = await new AxeBuilder({ page })
    .include(".mc-screen")
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("all my settings, searched, then one of its pages", async ({ page }) => {
  await open(page, "/app/me/settings");
  await expect(page.getByRole("button", { name: /^Appearance/ })).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".settings-home__card")).toHaveCount(0);
  await checked(page, "settings-home");
  await page.getByRole("searchbox", { name: "Search a setting" }).fill("password");
  await expect(page.getByRole("button", { name: /^Password/ })).toBeVisible();
  await page.getByRole("button", { name: /^Password/ }).click();
  await expect(page).toHaveURL(/\/app\/me\/settings\/account$/);
  await expect(page.getByRole("heading", { name: "Password" })).toBeVisible({ timeout: 20000 });
  // the shortcuts are the « Me » screen's rows already
  await expect(page.getByRole("heading", { name: "Shortcuts" })).toHaveCount(0);
  await checked(page, "settings-account");
});

test("the display page: its parts as the app's sections, its yes-or-no as switches", async ({ page }) => {
  await open(page, "/app/me/settings/appearance");
  const toggle = page.locator(".appearance-toggles input[type=checkbox]").first();
  await expect(toggle).toBeVisible({ timeout: 20000 });
  expect(await toggle.evaluate((e) => getComputedStyle(e).appearance)).toBe("none");
  await checked(page, "settings-appearance");
});
