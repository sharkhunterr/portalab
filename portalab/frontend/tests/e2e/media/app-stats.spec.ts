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
const BOARD = insights.members.slice(0, 6).map((m, i) => ({
  ...STREAK,
  user_id: m.user_id,
  name: m.name,
  days: 12 - i * 2,
  best: 15 - i,
  recent: [],
}));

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
  await page.route("**/api/v1/admin/gamification/streaks**", (route) => route.fulfill({ json: BOARD }));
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

test("the play streak: mine as fourteen days and a road, the server's beside their records", async ({
  page,
}) => {
  await openStats(page, 360, "me");
  const mine = page.getByRole("region", { name: "Streak progress" });
  await expect(mine.getByText("6 days in a row")).toBeVisible();
  await expect(mine.locator(".mc-streak__days ol > li")).toHaveCount(14);
  await expect(mine.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "6");
  await expectNoOverflow(page, "app-stats-streak@360");

  await page.goto("/app/me/stats?scope=all");
  const server = page.getByRole("region", { name: "Streaks going on" });
  await expect(server.locator("li")).toHaveCount(BOARD.length);
  await expectNoOverflow(page, "app-stats-streaks@360");
});
