import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";
import { expectNoOverflow, signIn, stubPortal } from "../support/portal";

/**
 * Issue 601 — the administration's lists, each checked the same way: a phone, a tablet and a desktop; two
 * rows ticked; nothing wider than the screen; axe clean (WCAG 2.1 AA). ``SHOTS``: a folder to keep the
 * screenshots in (manual review).
 */
export const WIDTHS = [360, 820, 1280] as const;
export const SHOTS = process.env.SHOTS;

export const json = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

/** Signed in as an administrator, the page's own routes stubbed by ``routes`` (after the portal's). */
export async function openAdmin(
  page: Page,
  width: number,
  path: string,
  routes: (page: Page) => Promise<void>,
) {
  await page.setViewportSize({ width, height: 900 });
  await stubPortal(page, { admin: true });
  await routes(page);
  await signIn(page);
  await page.goto(path);
}

/** Two rows ticked by their boxes' names, then the bar says so. */
export async function tickTwo(page: Page, first: RegExp | string, second: RegExp | string) {
  await page.getByRole("checkbox", { name: first }).check();
  await page.getByRole("checkbox", { name: second }).check();
  await expect(page.getByText(/^(2 selected|2 sélectionnés)$/).first()).toBeVisible();
}

export async function expectCleanList(page: Page, where: string, shot: string, width: number) {
  await expectNoOverflow(page, where);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  if (SHOTS) {
    await page.evaluate(() => window.scrollTo(0, 0)); // the sticky header and bar where they belong
    await page.screenshot({ path: `${SHOTS}/${shot}-${width}.png`, fullPage: true });
  }
}
