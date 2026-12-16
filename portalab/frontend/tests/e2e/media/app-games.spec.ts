import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — the games inside the app: today, every game, the month's bingo and the week's challenges, playing
// together (a code to join, a party to open), the boards; each game opens inside the app, never the portal.

const HUB = {
  enabled: true,
  party: true,
  cinemot: { status: "playing", won: false },
  parties: [{ code: "WXYZ", game: "poster", status: "lobby", host: true }],
  games: [
    { key: "poster", kind: "round", solo: true, party: true, per_day: 5, today: 2, best_week: 120 },
    { key: "casting", kind: "round", solo: true, party: true },
    { key: "memory", kind: "memory", solo: true, party: false },
    { key: "cinemot", kind: "word", solo: true, party: false },
    { key: "bingo", kind: "bingo", solo: false, party: false },
    { key: "challenge", kind: "challenge", solo: false, party: false },
  ],
};

const BINGO = {
  month: "2026-12-01",
  ends_at: "2027-01-01T00:00:00Z",
  size: 3,
  cells: [
    "genre:comedy",
    "genre:drama",
    "genre:action",
    "genre:horror",
    "review",
    "later",
    "kind:book",
    "kind:game",
    "genre:music",
  ].map((key, at) => ({
    key,
    group: key.split(":")[0],
    by: at < 2 ? { id: null, title: `Title ${at}`, image_id: null, at: "2026-12-03T10:00:00Z" } : null,
  })),
  lines: [{ key: "row-0", cells: [0, 1, 2], done: false }],
  squares: 2,
  done_lines: 0,
  card: false,
  players: 3,
  cards: 0,
};

const CHALLENGE = {
  items: [
    {
      kind: "movie",
      week: "2026-W50",
      ends_at: "2026-12-20T23:00:00Z",
      title: { id: "t1", title: "Big Fish", platform: null, image_id: null },
      target: 100,
      unit: "percent",
      mine: 100,
      done: true,
      finishers: 2,
    },
    {
      kind: "game",
      week: "2026-W50",
      ends_at: "2026-12-20T23:00:00Z",
      title: { id: "t2", title: "Celeste", platform: "Switch", image_id: null },
      target: 60,
      unit: "minutes",
      mine: 25,
      done: false,
      finishers: 1,
    },
  ],
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.route("**/api/v1/games", (route) => route.fulfill({ json: HUB }));
  await page.route("**/api/v1/games/bingo", (route) => route.fulfill({ json: BINGO }));
  await page.route("**/api/v1/games/challenge", (route) => route.fulfill({ json: CHALLENGE }));
  await page.route("**/api/v1/games/leaderboard*", (route) =>
    route.fulfill({
      json: {
        game: "poster",
        period: "week",
        entries: [
          { rank: 1, name: "Sam", value: 140, me: false },
          { rank: 2, name: "Alex", value: 120, me: true },
        ],
        me: { rank: 2, value: 120 },
      },
    }),
  );
  await page.goto("/app/play/games");
}

async function axe(page: Page) {
  const found = await new AxeBuilder({ page }).include(".mc-game .mc-portal__page").analyze();
  expect(found.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

async function shot(page: Page, name: string) {
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true });
}

for (const width of [360, 412]) {
  test(`the games screen in the app at ${width}px`, async ({ page }) => {
    await open(page, width);
    const main = page.locator("main.mc-games");
    await expect(main.getByRole("button", { name: /blurred scene/ }).first()).toBeVisible({ timeout: 20000 });
    // the special games are not tiles: the day's title has its card, bingo and challenges their rows
    await expect(main.locator(".mc-tile")).toHaveCount(3);
    await expect(
      main.getByRole("region", { name: "Challenges and bingo" }).getByRole("button", { name: /bingo/i }),
    ).toContainText("2");
    await expect(
      main.getByRole("region", { name: "Challenges and bingo" }).getByRole("button", { name: /challenges/i }),
    ).toContainText("1");
    await expect(main.locator(".games-board li")).toHaveCount(2);
    // nothing leads out of the app any more
    await expect(main.locator(".mc-item .lucide-external-link, [data-icon='external']")).toHaveCount(0);
    await expectNoOverflow(page, `app-games@${width}`);
    await shot(page, `games-${width}`);
    if (process.env.SHOT_DIR) {
      const parts = main.locator(":scope > .mc-section, :scope > .mc-settings");
      const count = await parts.count();
      for (let index = 1; index < count; index += 1) {
        await parts.nth(index).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${process.env.SHOT_DIR}/games-${width}-${index}.png` });
      }
    }
    const axe = await new AxeBuilder({ page })
      .include(".mc-games .mc-section")
      .include(".mc-games .mc-settings")
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}

test("each game opens inside the app", async ({ page }) => {
  test.slow(); // six games opened one after another: past 30 s when the workers share the machine
  await open(page, 412);
  const main = page.locator("main.mc-games");
  await main
    .getByRole("region", { name: "Challenges and bingo" })
    .getByRole("button", { name: /bingo/i })
    .click({ timeout: 20000 });
  await expect(page).toHaveURL(/\/app\/play\/games\/bingo$/);
  await expect(page.locator(".mc-game .games-bingo__grid li")).toHaveCount(9);
  await expectNoOverflow(page, "app-bingo");
  await shot(page, "game-bingo");
  await axe(page);
  await page.getByRole("button", { name: /back/i }).first().click();
  await expect(page).toHaveURL(/\/app\/play\/games$/);

  await page
    .locator("main.mc-games")
    .getByRole("region", { name: "Challenges and bingo" })
    .getByRole("button", { name: /challenges/i })
    .click();
  await expect(page).toHaveURL(/\/app\/play\/games\/challenges$/);
  await expect(page.locator(".mc-game .games-challenge")).toHaveCount(2);
  await shot(page, "game-challenges");
  await axe(page);
  // a challenge's title opens the title's screen of the app
  await page.locator(".mc-game").getByRole("link", { name: "Celeste" }).click();
  await expect(page).toHaveURL(/\/app\/title\/t2$/);
  await page.goto("/app/play/games");

  await page
    .locator("main.mc-games")
    .getByRole("button", { name: /Open a party/i })
    .click({ timeout: 20000 });
  await expect(page).toHaveURL(/\/app\/play\/games\/party$/);
  await expect(page.locator(".mc-game .games-party-home")).toBeVisible();
  await expectNoOverflow(page, "app-party-home");
  await shot(page, "game-party");
  await axe(page);
  await page.goto("/app/play/games");

  await page.locator("main.mc-games").locator(".mc-tile").first().click({ timeout: 20000 });
  await expect(page).toHaveURL(/\/app\/play\/games\/play\/poster$/);
  await expectNoOverflow(page, "app-solo");
  await shot(page, "game-solo");
  await axe(page);
  await page.goto("/app/play/games");

  await page.locator("main.mc-games").locator(".mc-play__cinemot").click({ timeout: 20000 });
  await expect(page).toHaveURL(/\/app\/play\/games\/cinemot$/);
  await page.goto("/app/play/games");

  const code = page.locator("#mc-games-code");
  await code.fill("ab1cd");
  await expect(code).toHaveValue("ABCD");
  await page
    .locator("main.mc-games")
    .getByRole("button", { name: /^Join$/ })
    .click();
  await expect(page).toHaveURL(/\/app\/play\/games\/party\/ABCD\?join=1$/);
});
