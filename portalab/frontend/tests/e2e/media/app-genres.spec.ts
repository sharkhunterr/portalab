import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";
import genres from "./app-genres.fixture.json" with { type: "json" };

// Issue 620 — « Discover »'s genres as tiles (one vocabulary over every kind, a fan of posters of each) and a
// list seen whole from its « See all »: within a phone's width, readable, the library opened on a genre.

const HUES = ["#7a3b2e", "#2e5a7a", "#5a7a2e", "#6b2e7a", "#7a6b2e", "#2e7a6b"];
const poster = (id: string) => {
  const hue = HUES[id.length % HUES.length] ?? "#444";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="${hue}"/><text x="100" y="160" font-size="28" fill="white" text-anchor="middle">${id}</text></svg>`;
};
const card = (n: number, kind: string) => ({
  id: `c${n}`,
  kind,
  title: `${kind} ${n}`,
  year: 2000 + n,
  available: true,
  image_id: `p${n}`,
});
const LIST = Array.from({ length: 30 }, (_, n) =>
  n % 3
    ? { kind: "movie", title: `Film ${n}`, year: 1990 + n, creators: [], poster: null, card: card(n, "movie"), route: null }
    : { kind: "movie", title: `To ask ${n}`, year: 2020, creators: [], poster: null, card: null, route: `/media/discover/movie/${n}` },
); // biome-ignore format: test data

async function open(page: Page, width: number, at: string) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route("**/api/v1/media/genres**", (route) => route.fulfill({ json: genres }));
  await page.route("**/api/v1/media/images/**", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: poster(route.request().url().split("/").pop() ?? ""),
    }),
  );
  await page.route(/\/api\/v1\/media\/charts(\/\w+)?(\?.*)?$/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/charts"))
      return route.fulfill({ json: { season: null, kinds: ["movie", "book", "game"] } });
    return route.fulfill({ json: { name: path.split("/").pop(), kind: "all", theme: null, items: LIST } });
  });
  await signIn(page);
  await page.goto(at);
}

for (const width of [360, 393]) {
  test(`the genres as tiles at ${width}px`, async ({ page }) => {
    await open(page, width, "/app/discover");
    const region = page.getByRole("region", { name: "Genres" });
    await region.scrollIntoViewIfNeeded();
    await expect(region.getByRole("button", { name: /^Comedy, / })).toBeVisible();
    await expectNoOverflow(page, `app-genres@${width}`);
    const tiles = region.locator(".mc-gtile");
    await expect(tiles).toHaveCount(10);
    for (const box of await tiles.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right)))
      expect(box).toBeLessThanOrEqual(width);
    if (process.env.SHOT_DIR)
      await region.screenshot({ path: `${process.env.SHOT_DIR}/genres-${width}.png` });
    await region.getByRole("button", { name: /All genres/ }).click();
    await expect(tiles).toHaveCount(12);
    const axe = await new AxeBuilder({ page }).include(".mc-gtiles").analyze();
    expect(axe.violations).toEqual([]);
    await region.getByRole("button", { name: /^Comedy, / }).click();
    await expect(page).toHaveURL(/\/app\/library\?genre=comedy$/);
  });
}

test("a list seen whole from its « See all »", async ({ page }) => {
  await open(page, 393, "/app/discover");
  const trending = page.getByRole("region", { name: "Trending this week" });
  await trending.getByRole("button", { name: /See all/ }).click();
  await expect(page).toHaveURL(/\/app\/discover\/trending$/);
  await expect(page.getByRole("heading", { name: "Trending this week" })).toBeVisible();
  await expect(page.locator(".mc-chartgrid .mc-charted")).toHaveCount(30);
  await expectNoOverflow(page, "app-chart@393");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/chart-393.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-chartgrid").analyze();
  expect(axe.violations).toEqual([]);
});
