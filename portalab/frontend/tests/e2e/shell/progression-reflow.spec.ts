import { expect, type Page, test } from "@playwright/test";
import { stubApi } from "../../a11y/support";

// « My progression » (and the engagement admin, which shows the same journal) fits a phone's width: a gain of
// a campaign in the operations journal carries a badge whose words for screen readers are absolutely placed —
// they escaped the journal's sideways-scrolling table and the whole page slid sideways.

test.use({ viewport: { width: 352, height: 760 }, hasTouch: true });

const operation = (id: number, campaign: boolean) => ({
  id: `00000000-0000-7000-8000-0000000000${String(id).padStart(2, "0")}`,
  user_id: "00000000-0000-7000-8000-000000000001",
  occurred_at: `2026-12-0${id}T10:00:00Z`,
  value: "xp",
  delta: 40,
  balance: 400 + id * 40,
  kind: "grant",
  source: "media.watched",
  source_kind: "rule",
  label: "A film watched",
  reason: null,
  name: "Alex",
  level: 4,
  level_up: false,
  bonuses: [],
  campaign: campaign ? { key: "christmas", names: { en: "Christmas in the cinema" } } : null,
});

async function serve(page: Page) {
  const json = (body: unknown) => ({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(body),
  });
  await stubApi(page);
  await page.route("**/api/v1/me/progression/operations**", (route) =>
    route.fulfill(
      json({
        items: [operation(1, true), operation(2, false), operation(3, true)],
        next_cursor: null,
        total: 3,
      }),
    ),
  );
  await page.route("**/api/v1/leaderboards/**", (route) => {
    const url = new URL(route.request().url());
    return route.fulfill(
      json({
        computed_at: null,
        entries: [],
        me: null,
        metric: url.pathname.split("/").at(-1),
        period: url.searchParams.get("period") ?? "week",
      }),
    );
  });
}

test("a campaign's gain in the operations journal keeps My progression within the screen", async ({
  page,
}) => {
  await serve(page);
  await page.goto("/");
  await page.getByLabel(/login/i).first().fill("alex");
  await page
    .getByLabel(/password/i)
    .first()
    .fill("correct horse battery");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("banner")).toBeVisible();
  await page.goto("/progression");
  await expect(page.locator(".gam-ops .campaign-badge").first()).toBeVisible();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);
});
