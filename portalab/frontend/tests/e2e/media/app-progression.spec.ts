import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — « My progression » in the phone app, as rich as the portal's page and made for a phone: the level
// and how far into it, the gains day by day stacked by source (a day touched told above), where they came from,
// the climb towards the next level with the levels reached, the plays by kind — within a phone's width.

const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
const SOURCES = ["quests", "audiobook", "minigames", "wheel", "advent", "streak", "requests", "shop", "game"];
const DAYS = Array.from({ length: 30 }, (_, i) => {
  const amounts: Record<string, number> = {};
  SOURCES.forEach((source, s) => {
    const value = ((i * 7 + s * 13) % 11) * (s < 3 ? 12 : 5);
    if (value && (i + s) % 3) amounts[source] = value;
  });
  return { day: day(29 - i), amounts: i % 9 === 4 ? {} : amounts };
});
const totals = SOURCES.map((source) => ({
  source,
  amount: DAYS.reduce((sum, d) => sum + (d.amounts[source] ?? 0), 0),
})).sort((a, b) => b.amount - a.amount);
const TOTAL = totals.reduce((sum, s) => sum + s.amount, 0);
const TIMELINE = {
  start_level: 9,
  days: DAYS.map((d) => ({
    day: d.day,
    xp: Object.values(d.amounts).reduce((a, b) => a + b, 0),
    coins: 10,
    contribution: 0,
  })),
  level_ups: [
    { level: 10, day: day(18), at: `${day(18)}T20:00:00Z` },
    { level: 11, day: day(1), at: `${day(1)}T20:00:00Z` },
  ],
};

async function open(page: Page, width: number, height = 852) {
  await page.setViewportSize({ width, height });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route("**/api/v1/me/progression", (route) =>
    route.fulfill({
      json: {
        user_id: "u-1",
        xp: TOTAL + 4200,
        level: 11,
        level_floor: TOTAL + 4100,
        next_level_at: TOTAL + 5700,
        contribution: 32,
        coins: 3905,
        reserved_coins: 250,
        achievements: 31,
        boost: null,
      },
    }),
  );
  await page.route("**/api/v1/me/progression/sources?**", (route) =>
    route.fulfill({ json: { value: "xp", total: TOTAL, sources: totals, days: DAYS } }),
  );
  await page.route("**/api/v1/me/progression/timeline?**", (route) => route.fulfill({ json: TIMELINE }));
  await page.route("**/api/v1/me/progression/plays?**", (route) =>
    route.fulfill({
      json: {
        kinds: [
          { play: "audiobook", sittings: 19, finished: 3, watched_s: 24419, xp: 677, coins: 28, members: 1 },
          { play: "game", sittings: 16, finished: 0, watched_s: 2912, xp: 43, coins: 1, members: 1 },
          { play: "book", sittings: 6, finished: 0, watched_s: 1212, xp: 17, coins: 0, members: 1 },
          { play: "movie", sittings: 3, finished: 1, watched_s: 9000, xp: 0, coins: 0, members: 1 },
        ],
        days: [],
      },
    }),
  );
  await page.route("**/api/v1/me/progression/operations**", (route) =>
    route.fulfill({ json: { items: [] } }),
  );
  await page.route("**/api/v1/me/streak", (route) => route.fulfill({ json: { enabled: false, days: 0 } }));
  await signIn(page);
  await page.goto("/app/play/progression");
}

for (const width of [360, 393]) {
  test(`my progression at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(page.getByText("1,500 XP to level 12")).toBeVisible();
    const gains = page.getByRole("region", { name: "My gains" });
    await expect(gains.locator(".mc-gain__columns > span")).toHaveCount(30);
    // six sources in colours of their own, the others together in grey — named so in the legend
    const legend = gains.locator(".mc-gain__sources").first();
    await expect(legend.locator(":scope > li")).toHaveCount(7);
    const hues = await legend
      .locator(":scope > li:not(.mc-gain__rest) .mc-gain__dot")
      .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).backgroundColor));
    expect(new Set(hues).size).toBe(6);
    await gains.getByRole("button", { name: /3 other sources/ }).click();
    await expect(gains.locator("#mc-gain-rest > li")).toHaveCount(3);
    // every colour in the columns is one of the legend's
    const legendColours = new Set(
      await gains
        .locator(".mc-gain__dot")
        .evaluateAll((dots) => dots.map((dot) => getComputedStyle(dot).backgroundColor)),
    );
    const columnColours = await gains
      .locator(".mc-gain__columns i")
      .evaluateAll((parts) => [...new Set(parts.map((part) => getComputedStyle(part).backgroundColor))]);
    for (const colour of columnColours) expect(legendColours).toContain(colour);
    // a day touched is told above the chart
    const columns = gains.locator(".mc-gain__columns");
    await columns.focus();
    await page.keyboard.press("Home");
    await expect(gains.locator(".mc-gain__readout")).not.toContainText("Best day");
    const climb = page.getByRole("region", { name: "My climb" });
    await expect(climb.locator(".mc-gain__up")).toHaveCount(2);
    await expect(page.getByRole("region", { name: "My plays" }).getByRole("listitem")).toHaveCount(4);
    await expectNoOverflow(page, `app-progression@${width}`);
    const scan = await new AxeBuilder({ page })
      .include(".mc-gain")
      .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
      .analyze();
    expect(scan.violations.map((v) => v.id)).toEqual([]);
  });
}

test("a year is told week by week", async ({ page }) => {
  await open(page, 393);
  await page.getByRole("button", { name: "1 year" }).click();
  await expect(
    page.getByRole("region", { name: "My gains" }).locator(".mc-gain__columns > span"),
  ).toHaveCount(53);
});
