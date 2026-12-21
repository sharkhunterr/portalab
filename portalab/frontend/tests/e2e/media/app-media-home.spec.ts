import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 659 — the media tab as the phone app's home: the kinds as filters one ticks (several at once), led by
// the button that sets them up in a sheet; nothing wider than a small phone, nothing axe finds wrong.

async function open(page: Page) {
  await page.setViewportSize({ width: 360, height: 800 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.goto("/app");
}

async function checked(page: Page, name: string, scope: string) {
  await expectNoOverflow(page, name);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
  const axe = await new AxeBuilder({ page })
    .include(scope)
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the media tab opens the app, its kinds ticked and set up", async ({ page }) => {
  await open(page);
  await expect(page).toHaveURL(/\/app\/media$/, { timeout: 20000 });
  const kinds = page.getByRole("group", { name: "Sections" });
  await expect(kinds.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true", {
    timeout: 20000,
  });
  await kinds.getByRole("button", { name: "Films" }).click();
  await kinds.getByRole("button", { name: "Series" }).click();
  await expect(kinds.getByRole("button", { name: "Films" })).toHaveAttribute("aria-pressed", "true");
  await expect(kinds.getByRole("button", { name: "Series" })).toHaveAttribute("aria-pressed", "true");
  await expect(kinds.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "false");
  // one line of chips, as before: no chip under another
  const tops = await kinds
    .getByRole("button")
    .evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
  expect(new Set(tops).size).toBe(1);
  await checked(page, "app-media-kinds", ".mc-apptop");

  await kinds.getByRole("button", { name: "Customize the filters" }).click();
  const sheet = page.getByRole("dialog", { name: "Media filters" });
  await expect(sheet.getByRole("checkbox", { name: "Show the « Books » filter" })).toBeVisible();
  await checked(page, "app-media-kinds-setup", ".mc-bsheet__panel");
  await sheet.getByRole("checkbox", { name: "Show the « Books » filter" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(kinds.getByRole("button", { name: "Books", exact: true })).toHaveCount(0);
  // hiding a kind keeps what was ticked on this visit
  await expect(kinds.getByRole("button", { name: "Films" })).toHaveAttribute("aria-pressed", "true");
});
