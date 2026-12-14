import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";
import insights from "./app-stats.fixture.json" with { type: "json" };

// Issue 620 — the phone app's statistics for the whole server (an anonymised month of a real server: ten
// members, every kind): within a phone's width whatever the « whose » control holds, the charts in the app's
// own colours, the course of the month by kind or by member, in time or in plays.

// a play streak of six days (one covered by a freeze), the administrator having turned the streaks on
const DAYS = Array.from({ length: 14 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 30 + i)).toISOString().slice(0, 10),
);
const STREAK = {
  enabled: true,
  days: 6,
  multiplier: 1.1,
  next: { days: 7, multiplier: 1.25 },
  tiers: [
    { days: 3, multiplier: 1.1 },
    { days: 7, multiplier: 1.25 },
    { days: 14, multiplier: 1.5 },
  ],
  today: false,
  best: 11,
  last_day: DAYS[12],
  freezes: 2,
  last_frozen: DAYS[9],
  recent: DAYS.map((day, i) => ({
    day,
    state: i === 13 ? "pending" : i === 9 ? "frozen" : i < 4 || i === 6 ? "missed" : "done",
  })),
};
// the month of the statistics, day by day: a 9-day streak, a freeze, a break, then today's 6 days
const MONTH = Array.from({ length: 30 }, (_, i) =>
  new Date(Date.UTC(2026, 10, 14 + i)).toISOString().slice(0, 10),
);
const STATES = MONTH.map((_, i) =>
  i === 29 ? "pending" : i === 5 ? "frozen" : (i >= 2 && i <= 10) || (i >= 23 && i <= 28) ? "done" : "missed",
);
let run = 0;
const PERIOD_DAYS = MONTH.map((day, i) => {
  const state = STATES[i] as string;
  run = state === "done" || state === "frozen" ? run + 1 : 0;
  return { day, state, length: run };
});
const PERIOD = {
  enabled: true,
  start: MONTH[0],
  end: MONTH[29],
  days: PERIOD_DAYS,
  counted: 15,
  frozen: 1,
  missed: 14,
  longest: 9,
  runs: 2,
  breaks: 1,
  average: 7.5,
  bonus_days: 11,
  best_multiplier: 1.25,
  weekdays: [3, 2, 2, 2, 2, 2, 1],
  current: 6,
};
const BOARD = {
  enabled: true,
  start: MONTH[0],
  end: MONTH[29],
  members: insights.members.slice(0, 6).map((m, i) => ({
    ...PERIOD,
    user_id: m.user_id,
    name: m.name,
    longest: 14 - i * 2,
    counted: 20 - i,
    current: i % 2 ? 0 : 5 - i,
  })),
  days: MONTH.map((day, i) => ({ day, members: (i * 7) % 6 })),
};

async function openStats(page: Page, width: number, scope = "all") {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  // a member allowed the media (the apps need it)
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route(/\/api\/v1\/(me\/)?media\/insights/, (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith("/categories"))
      return route.fulfill({ json: { categories: ["all", "movies", "series"] } });
    if (path.endsWith("/locked")) return route.fulfill({ json: { locked: [] } });
    return route.fulfill({ json: insights });
  });
  await page.route("**/api/v1/me/streak", (route) => route.fulfill({ json: STREAK }));
  await page.route("**/api/v1/me/streak/period**", (route) => route.fulfill({ json: PERIOD }));
  await page.route("**/api/v1/admin/gamification/streaks/period**", (route) =>
    route.fulfill({ json: BOARD }),
  );
  await signIn(page);
  await page.goto(`/app/me/stats?scope=${scope}`);
  await expect(page.getByRole("heading", { name: "Members" })).toBeVisible();
}

for (const width of [360, 393]) {
  test(`the whole server's statistics in the app at ${width}px`, async ({ page }) => {
    await openStats(page, width);
    await expectNoOverflow(page, `app-stats@${width}`);
    // the « whose » control and every card stay within the page's margins
    const edges = await page.evaluate(() =>
      [".mc-stats__scopes", ".mc-stats__hero", ...document.querySelectorAll(".mc-stats__card")].map(
        (target) => {
          const el = typeof target === "string" ? document.querySelector(target) : target;
          const box = (el as Element).getBoundingClientRect();
          return Math.round(box.right);
        },
      ),
    );
    for (const right of edges) expect(right).toBeLessThanOrEqual(width);
  });
}

test("the course of the month: by member, in plays, in the app's palette", async ({ page }) => {
  await openStats(page, 393);
  const course = page.locator(".mc-stats__card", { has: page.getByRole("heading", { name: "Day by day" }) });
  // the kinds' colours are the app's own (not left to the portal's theme, which painted them black)
  const film = await course
    .locator('.mc-stats__column [data-kind="movie"]')
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(film).toBe("rgb(57, 135, 229)");
  await course.getByRole("button", { name: "By person" }).click();
  await expect(course.getByRole("button", { name: "By person" })).toHaveAttribute("aria-pressed", "true");
  await expect(course.locator(".mc-stats__keys li")).toHaveCount(insights.timeline.members.length);
  await course.getByRole("button", { name: "Plays" }).click();
  await expect(course.locator(".mc-stats__caption")).toContainText("plays");
  // the app's screens are each a <main> inside the portal's (all of them, not this page's doing): left aside here
  const scan = await new AxeBuilder({ page })
    .include(".mc-stats")
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(scan.violations.map((v) => v.id)).toEqual([]);
});

test("the play streak over the period: mine day by day, the server's members", async ({ page }) => {
  await openStats(page, 360, "me");
  const mine = page.getByRole("region", { name: "Play streak" });
  await expect(mine.getByText("6 days in a row")).toBeVisible();
  await expect(mine.getByText("longest streak")).toBeVisible();
  await expect(mine.locator(".mc-streak__columns button")).toHaveCount(30); // its length, day by day
  await expect(mine.locator(".mc-streak__weeks > span")).toHaveCount(30); // the calendar
  await expect(mine.locator(".mc-streak__weekdays li")).toHaveCount(7);
  await expect(mine.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "6");
  await expectNoOverflow(page, "app-stats-streak@360");

  await page.goto("/app/me/stats?scope=all");
  const server = page.getByRole("region", { name: "Streaks going on" });
  await expect(server.locator(".mc-streak__board > li")).toHaveCount(BOARD.members.length);
  await expect(server.locator(".mc-streak__columns button")).toHaveCount(30);
  await expectNoOverflow(page, "app-stats-streaks@360");
});

// Issue 620: this period's streams over the previous one's in one donut (an outer and an inner ring), players and
// platforms side by side — the slice touched told in the center, nothing floating over the figure
const BREAKDOWN = (rows: Array<[string, number, number]>) => ({
  totals: rows.map(([key, count, previous]) => ({ key, count, previous })),
  series: [],
});
const PLAYBACK = {
  total: 661,
  total_previous: 540,
  has_previous: true,
  unit: "month",
  buckets: [],
  streams: BREAKDOWN([
    ["direct", 420, 330],
    ["copy", 150, 120],
    ["transcode", 91, 90],
  ]),
  qualities: BREAKDOWN([["1080p", 400, 300]]),
  devices: [
    { name: "ION", count: 437 },
    { name: "MIBOX3", count: 96 },
    { name: "Pixel 9 Pro XL", count: 34 },
    { name: "Chrome", count: 22 },
    { name: "Portalab", count: 8 },
  ],
  platforms: [
    { name: "Android", count: 567 },
    { name: "Portalab", count: 51 },
    { name: "Chrome", count: 30 },
    { name: "PlayStation", count: 5 },
    { name: "Game Boy Advance", count: 5 },
    { name: "Game Boy", count: 3 },
  ],
};

for (const width of [360, 393]) {
  test(`the streams over the previous period in one donut at ${width}px`, async ({ page }) => {
    await openStats(page, width);
    // registered last, answered first
    await page.route(/\/api\/v1\/media\/insights\/playback/, (route) => route.fulfill({ json: PLAYBACK }));
    await page.goto("/app/me/stats?scope=all&category=movies&tab=playback");
    const streams = page.locator(".deep-rings").first();
    await expect(streams.locator("[data-ring]")).toHaveCount(2);
    await expect(streams.locator(".deep-rings__center strong")).toHaveText("661");
    await streams.getByRole("button", { name: /Direct play/ }).click();
    await expect(streams.locator(".deep-rings__center")).toContainText("Direct play");
    await expect(streams.locator(".deep-rings__center strong")).toHaveText("420");
    // players and platforms: two donuts, one ring each
    const players = page.locator(".deep-rings").nth(1);
    const platforms = page.locator(".deep-rings").nth(2);
    await expect(players.locator("[data-ring]")).toHaveCount(1);
    await expect(platforms.locator("[data-ring]")).toHaveCount(1);
    await expect(players.locator(".deep-rings__center strong")).toHaveText("597");
    await platforms.getByRole("button", { name: /Android/ }).click();
    await expect(platforms.locator(".deep-rings__center strong")).toHaveText("567");
    await expectNoOverflow(page, `app-stats-rings@${width}`);
    if (process.env.SHOT_DIR) {
      await streams.screenshot({ path: `${process.env.SHOT_DIR}/streams-${width}.png` });
      await page.locator(".deep-pair").screenshot({ path: `${process.env.SHOT_DIR}/pair-${width}.png` });
    }
    const scan = await new AxeBuilder({ page }).include(".deep-rings").analyze();
    expect(scan.violations.map((v) => v.id)).toEqual([]);
  });
}

// Issue 620: « since always » spans years — the activity's axis tells the year, or the months read as one year
// jumbled up
const MONTHS = Array.from({ length: 71 }, (_, n) =>
  new Date(Date.UTC(2021, 1 + n, 1)).toISOString().slice(0, 10),
);
const PROFILE = {
  has_previous: false,
  unit: "month",
  buckets: MONTHS,
  genres: [],
  summary: { new: [], rising: [], always: [], gone: [] },
  genre_series: [],
  genre_buckets: MONTHS.map(() => ({})),
  activity: MONTHS.map((_, n) => ({
    plays: 100 + ((n * 37) % 500),
    completed: 50,
    previous_plays: 0,
    previous_completed: 0,
  })),
  hours: Array(24).fill(1),
  weekdays: Array(7).fill(1),
};

test("the activity since always tells the years on its axis", async ({ page }) => {
  await openStats(page, 393);
  await page.route(/\/api\/v1\/media\/insights\/profile/, (route) => route.fulfill({ json: PROFILE }));
  await page.goto("/app/me/stats?scope=all&category=movies&period=all&tab=profile");
  const figure = page.locator(".deep-figure").first();
  await expect(figure.locator("svg").first()).toBeVisible();
  const ticks = figure.locator(".recharts-xAxis-tick-labels .recharts-cartesian-axis-tick-value");
  await expect(ticks.first()).toBeVisible();
  const labels = await ticks.allTextContents();
  // every tick with its year, the years in order
  const years = labels.map((label) => Number(label.match(/(\d{2})$/)?.[1]));
  expect(years.every((year) => year >= 21 && year <= 26)).toBe(true);
  expect(new Set(years).size).toBeGreaterThan(2);
  expect([...years].sort((a, b) => a - b)).toEqual(years);
  if (process.env.SHOT_DIR)
    await page
      .locator(".deep-figure")
      .first()
      .screenshot({ path: `${process.env.SHOT_DIR}/activity-years.png` });
});
