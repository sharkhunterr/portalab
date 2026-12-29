import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { signIn } from "../support/portal";

// Issue 672 — the TV app with a remote: the ring of the card in focus whole and clear of its neighbours, a title's
// page told in full, and « back » finding the row and the card left.

const card = (n: number, kind = "movie") => ({
  id: `${kind}-${n}`,
  kind,
  title: `${kind} ${n}`,
  year: 2000 + n,
  available: true,
  image_id: null,
  at: null,
  episode: null,
  requested: false,
  locked: false,
  age: 12,
  kept: false,
  rating: 7.5,
  members: null,
});
const row = (kind: string) => Array.from({ length: 14 }, (_, n) => card(n + 1, kind));

async function open(page: Page, at: string) {
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(/\/api\/v1\/media\/discovery\/\w+(\?.*)?$/, (route) => {
    const url = new URL(route.request().url());
    const kind = url.searchParams.get("kind") ?? "";
    const items = url.pathname.endsWith("/new")
      ? kind.includes(",") || !kind
        ? row("movie")
        : row(kind)
      : [];
    return route.fulfill({ json: { shelf: "new", next_action: null, items } });
  });
  await page.route(/\/api\/v1\/media\/movie-\d+(\?.*)?$/, (route) => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1) ?? "";
    return route.fulfill({
      json: {
        ...card(Number(id.split("-")[1])),
        status: "active",
        parent_id: null,
        position: null,
        overview: "A castle, a king, and nobody leaves. ".repeat(12),
        genres: ["Fantasy"],
        age_rating: { age: 12, warnings: [] },
        ids: {},
        fields: {},
        sources: [],
        sections: [],
      },
    });
  });
  await page.route(/\/api\/v1\/media\/movie-\d+\/metadata$/, (route) =>
    route.fulfill({
      json: {
        title: "movie",
        overview: "A castle, a king, and nobody leaves. ".repeat(12),
        release_date: "2021-05-04",
        runtime_min: 102,
        vote_average: 7.8,
        vote_count: 4200,
        genres: ["Fantasy"],
        countries: ["FR"],
        people: Array.from({ length: 12 }, (_, n) => ({
          name: `Actor ${n + 1}`,
          role: `Part ${n + 1}`,
          department: "cast",
          image: null,
        })),
      },
    }),
  );
  await page.route(/\/api\/v1\/media\/movie-\d+\/reviews$/, (route) =>
    route.fulfill({
      json: {
        reviewable: true,
        can_review: true,
        count: 1,
        average: 4,
        mine: null,
        items: [
          { author: "Nina", author_id: null, rating: 4, comment: "Again!", at: "2026-01-01T00:00:00Z" },
        ],
      },
    }),
  );
  await page.route(/\/api\/v1\/media\/movie-\d+\/extras$/, (route) =>
    route.fulfill({ json: { videos: [], images: [], background: [] } }),
  );
  await page.route(/\/api\/v1\/media\/movie-\d+\/sections\/\w+$/, (route) =>
    route.fulfill({ json: { name: "info", state: "available", data: {} } }),
  );
  await signIn(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.goto(at);
}

/** The ring round the card in focus, its row, and the cards beside it. */
const ring = (page: Page) =>
  page.evaluate(() => {
    const here = document.activeElement as HTMLElement;
    const art = here.querySelector(".mc-card__art") as HTMLElement;
    const width = Number.parseFloat(getComputedStyle(art, "::after").borderTopWidth) * 1.06;
    const a = art.getBoundingClientRect();
    const track = (here.closest(".mc-row__track") as HTMLElement).getBoundingClientRect();
    const next = here.nextElementSibling?.querySelector(".mc-card__art")?.getBoundingClientRect();
    return {
      top: a.top - width - track.top,
      left: a.left - width - track.left,
      beside: next ? next.left - (a.right + width) : 1,
    };
  });

for (const [width, height] of [
  [1920, 1080],
  [1280, 720],
  [960, 540],
] as const)
  test(`the remote goes along the rows, the ring whole, at ${width}×${height}`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height });
    await open(page, "/tv");
    const first = page.locator(".mc-row .mc-card").first();
    await expect(first).toBeFocused({ timeout: 20000 });
    for (const key of ["ArrowRight", "ArrowRight", "ArrowDown", "ArrowRight"]) {
      await page.keyboard.press(key);
      await page.waitForTimeout(600); // grown, the row moved
      const at = await ring(page);
      expect(at.top, `top after ${key}`).toBeGreaterThanOrEqual(0);
      expect(at.left, `left after ${key}`).toBeGreaterThanOrEqual(0);
      expect(at.beside, `neighbour after ${key}`).toBeGreaterThanOrEqual(0);
    }
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tv-home-${width}.png` });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);
    expect(wide).toBe(true);
  });

test("a title's page in full, and back to the card it was opened from", async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, "/tv");
  await expect(page.locator(".mc-row .mc-card").first()).toBeFocused({ timeout: 20000 });
  for (const key of ["ArrowDown", "ArrowRight", "ArrowRight"]) await page.keyboard.press(key);
  const left = await page.evaluate(() => {
    const here = document.activeElement as HTMLElement;
    return [here.dataset.id, here.closest<HTMLElement>("[data-row]")?.dataset.row];
  });
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/tv\/title\/movie-\d+$/);
  await expect(page.getByRole("button", { name: "Watch" })).toBeFocused({ timeout: 10000 });
  const head = page.locator(".tv-title__head");
  for (const words of ["7.8", "1 h 42", "12+", "May 4, 2021", "Actor 1, Actor 2"])
    await expect(head).toContainText(words);
  await expect(page.getByRole("region", { name: "Cast" })).toBeVisible();
  const axe = await new AxeBuilder({ page }).include(".tv-title").analyze();
  expect(axe.violations).toEqual([]);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tv-title.png` });

  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/tv$/);
  await expect
    .poll(() =>
      page.evaluate(() => {
        const here = document.activeElement as HTMLElement;
        return [here.dataset.id, here.closest<HTMLElement>("[data-row]")?.dataset.row];
      }),
    )
    .toEqual(left);
});

test("the TV's settings hide the books at first", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, "/tv/settings");
  await expect(page.getByRole("switch", { name: "Books", exact: true })).not.toBeChecked({ timeout: 20000 });
  await expect(page.getByRole("switch", { name: "Films", exact: true })).toBeChecked();
  const axe = await new AxeBuilder({ page }).include(".tv-set").analyze();
  expect(axe.violations).toEqual([]);
});
