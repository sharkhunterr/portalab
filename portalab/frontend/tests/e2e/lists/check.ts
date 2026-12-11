import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, type Route } from "@playwright/test";
import { expectNoOverflow } from "../support/portal";

/**
 * Issue 601 — every list someone acts on, as cards or a compact list: at a phone's, a tablet's and a
 * desktop's width it fits the screen and passes axe; with ``SHOTS`` set, a full-page screenshot is kept in that
 * folder for a review by eye (``<page>-<layout>-<width>.png``).
 */
export const WIDTHS = [360, 820, 1280] as const;
const SHOTS = process.env.SHOTS;

export const reply = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

/** The permissions of the one signed in (registered after ``stubPortal``: it wins over its own). */
export async function grant(page: Page, permissions: string[], roles: string[] = ["user"]) {
  await page.route("**/api/v1/me/permissions", (route) =>
    reply(route, { permissions: ["users.self.manage", ...permissions], roles }),
  );
}

export async function choose(page: Page, key: string, layout: "cards" | "list") {
  await page.evaluate(
    ([storage, value]) => window.localStorage.setItem(storage as string, value as string),
    [`portalab.${key}.layout`, layout],
  );
}

export async function check(page: Page, name: string, layout: "cards" | "list", width: number) {
  await expectNoOverflow(page, `${name} (${layout}, ${width} px)`);
  // the wide list fits its card too: no table that has to be scrolled sideways
  const scrolled = await page.evaluate(
    () =>
      [...document.querySelectorAll(".admin-table-wrap")].filter((w) => w.scrollWidth > w.clientWidth + 1)
        .length,
  );
  expect(scrolled, `${name}: a table scrolls sideways at ${width} px`).toBe(0);
  const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
  // from the top: a full-page shot taken scrolled down paints the fixed header in the middle of the page
  await page.evaluate(() => window.scrollTo(0, 0));
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}-${layout}-${width}.png`, fullPage: true });
}
