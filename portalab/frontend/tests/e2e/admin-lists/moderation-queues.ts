import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { expectNoOverflow, signIn, stubPortal } from "../support/portal";

/**
 * Issue 601: a moderation queue shown as cards gains a compact list — both views pass axe and fit the
 * screen on a phone, a tablet and a desktop; in the list, two rows ticked (the bulk bar showing its actions).
 * ``SHOTS`` (a folder) keeps a full-page screenshot of each, for review.
 */
const SHOTS = process.env.SHOTS;
const WIDTHS = [360, 820, 1280] as const;
const LAYOUTS = ["cards", "list"] as const;

export const fulfill = (body: unknown, status = 200) => ({
  status,
  contentType: "application/json",
  body: JSON.stringify(body),
});

export interface QueuePage {
  /** The screenshot's name: ``<name>-<layout>-<width>.png``. */
  name: string;
  path: string;
  /** ``portalab.<key>.layout``. */
  storageKey: string;
  /** The page's own API routes (registered after the portal's: they win). */
  stub: (page: Page) => Promise<void>;
  /** A text shown once the queue is drawn. */
  shown: string;
  /** The accessible names of the two rows' boxes to tick in the list. */
  tick: [RegExp, RegExp];
}

export function describeQueuePage(spec: QueuePage) {
  for (const layout of LAYOUTS) {
    for (const width of WIDTHS) {
      test(`${spec.name}: the ${layout} at ${width} px`, async ({ page }) => {
        await page.setViewportSize({ width, height: 900 });
        await stubPortal(page, { admin: true });
        await spec.stub(page);
        await signIn(page);
        await page.evaluate(([key, value]) => window.localStorage.setItem(`portalab.${key}.layout`, value), [
          spec.storageKey,
          layout,
        ] as const);
        await page.goto(spec.path);
        await expect(page.getByText(spec.shown, { exact: true }).first()).toBeVisible({ timeout: 15_000 });
        const switcher = page.getByRole("group", { name: /^(Display|Affichage)$/ });
        await expect(switcher.getByRole("button", { pressed: true })).toHaveText(
          layout === "list" ? /List|Liste/ : /Cards|Cartes/,
        );
        if (layout === "list") {
          await expect(page.getByRole("table")).toBeVisible();
          for (const name of spec.tick) await page.getByRole("checkbox", { name }).check();
          await expect(page.getByText(/\b2 (selected|sélectionnés)/).first()).toBeVisible();
        }
        await expectNoOverflow(page, spec.path);
        const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
        expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
        if (SHOTS)
          await page.screenshot({ path: `${SHOTS}/${spec.name}-${layout}-${width}.png`, fullPage: true });
      });
    }
  }
}
