import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 666 — a series here in part: « Partially available » with the episodes here and the next one's date, the
// episodes to come dated in the list; the portal's page tells the same.

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const due = (season: number, episode: number, title: string | null, days: number | null) => ({
  season,
  episode,
  title,
  at: days === null ? null : at(days),
});
const JOURNEY = {
  kind: "series",
  available: true,
  request: { state: "available", requested_at: at(-30) },
  manager: { name: "Sonarr", status: "continuing" },
  can_search: false,
  search: null,
  episodes: {
    here: 2,
    total: 8,
    partial: true,
    missing_count: 1,
    missing: [due(1, 3, "The Midnight Train", -1)],
    coming: [
      due(1, 4, "The Sorting", 6),
      due(1, 5, "The Potions Master", 13),
      due(1, 6, null, 20),
      due(1, 7, null, null),
      due(2, 1, null, 390),
    ],
  },
  steps: [
    { key: "requested", status: "done", at: at(-30), by: { me: true } },
    { key: "released", status: "done", first_aired: at(-8), next_airing: at(6) },
    { key: "available", status: "done", at: at(-7), detail: "partial", files: 2, expected: 8 },
  ],
};
const TITLE = {
  id: "s-1",
  kind: "series",
  title: "The Castle",
  year: 2026,
  available: true,
  image_id: null,
  status: "active",
  parent_id: null,
  position: null,
  overview: null,
  genres: [],
  ids: {},
  fields: {},
  sources: [],
  sections: [],
};
const episode = (id: string, title: string, position: number) => ({
  id,
  kind: "episode",
  title,
  position,
  available: true,
  duration_s: 3660,
});

async function open(page: Page, path: string) {
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(/\/api\/v1\/media\/s-1(\?.*)?$/, (route) => route.fulfill({ json: TITLE }));
  await page.route(/\/api\/v1\/media\/s-1\/journey$/, (route) => route.fulfill({ json: JOURNEY }));
  await page.route(/\/api\/v1\/media\/s-1\/sections\/\w+(\?.*)?$/, (route) =>
    route.fulfill({ json: { name: "other", state: "no-data", data: {} } }),
  );
  await page.route(/\/api\/v1\/media\/s-1\/sections\/info(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        name: "info",
        state: "available",
        data: { children: [{ id: "se-1", kind: "season", title: "Season 1", position: 1, available: true }] },
      },
    }),
  );
  await page.route(/\/api\/v1\/media\/se-1\/sections\/info(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        name: "info",
        state: "available",
        data: { children: [episode("e-1", "The Cupboard", 1), episode("e-2", "The Letters", 2)] },
      },
    }),
  );
  await signIn(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.goto(path);
}
const shot = async (page: Page, name: string) => {
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
};

for (const width of [360, 393]) {
  test(`a series partially available in the app at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await open(page, "/app/title/s-1");
    const header = page.locator("#mc-journey-title");
    await expect(header).toContainText("Partially available", { timeout: 20000 });
    await expect(header).toContainText(/2\/8 episodes · next on/);
    await expect(page.locator(".mc-episode")).toHaveCount(7);
    await expect(page.getByText("4. The Sorting")).toBeVisible();
    await expectNoOverflow(page, `app-series-partial@${width}`);
    await shot(page, `series-partial-${width}`);
    await page.locator(".mc-episode").last().scrollIntoViewIfNeeded();
    await shot(page, `series-partial-${width}-list`);
    const axe = await new AxeBuilder({ page }).include(".mc-journey").include(".mc-episodes").analyze();
    expect(axe.violations).toEqual([]);
    await page.getByRole("button", { name: "Season 2" }).click();
    await expect(page.locator(".mc-episode")).toHaveCount(1);
  });
}

test("a series partially available on the portal", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await open(page, "/media/s-1");
  await expect(page.locator(".media-badge", { hasText: "Partially available" })).toBeVisible({
    timeout: 20000,
  });
  const card = page.locator(".media-journey");
  await card.scrollIntoViewIfNeeded();
  await shot(page, "series-partial-portal");
  await card.getByRole("button").click();
  await expect(card.getByRole("heading", { name: "Episodes to come" })).toBeVisible();
  await card.scrollIntoViewIfNeeded();
  await shot(page, "series-partial-portal-open");
  const axe = await new AxeBuilder({ page }).include(".media-journey").analyze();
  expect(axe.violations).toEqual([]);
});
