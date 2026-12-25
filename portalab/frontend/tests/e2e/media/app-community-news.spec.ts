import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 668 — the community's news rail: small cards, and a newsletter's title once (its cover carries it).

const item = (n: number, title: string, cover: string | null, unread = true) => ({
  id: `n-${n}`,
  slug: `n-${n}`,
  title,
  summary: cover ? "4 requests · 8 releases to come" : "Watch, read, listen, play, ask",
  category_id: "c-1",
  published_at: new Date(Date.now() - n * 86_400_000).toISOString(),
  unread,
  pinned: false,
  picture: null,
  cover: cover ? { brand: "Xenoportal", title: cover, period: "From 14 to 21 Dec.", pictures: [] } : null,
});
const NEWS = [
  item(4, "Xenoportal — Releases of week 52", "Releases of week 52"),
  item(5, "Portalab on your phone and your TV: the beta is open to everyone", null),
  item(7, "Xenoportal — Films and series of week 51", "Films and series of week 51", false),
];
const ENTRY = { key: "news.page", label_key: "nav.news", route: "/news", icon: "newspaper" };
const NAVIGATION = {
  version: "v1",
  degraded: false,
  groups: [{ key: "main", label_key: "nav.group.main", entries: [ENTRY] }],
  sections: [
    {
      key: "community",
      label_key: "nav.section.community",
      icon: "users",
      audience: "everyone",
      direct: true,
      topics: [],
      entries: [ENTRY],
    },
  ],
  personal: [],
  commands: [],
  related: {},
};

for (const width of [360, 393])
  test(`the community's news at ${width}px`, async ({ page }) => {
    test.slow();
    await page.setViewportSize({ width, height: 780 });
    await stubTourPortal(page);
    await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
    await page.route(/\/api\/v1\/news(\?.*)?$/, (route) =>
      route.fulfill({ json: { items: NEWS, next_cursor: null } }),
    );
    await page.route("**/api/v1/news/categories", (route) =>
      route.fulfill({ json: [{ id: "c-1", name: "Newsletter - Films and series", position: 1 }] }),
    );
    await signIn(page);
    await page.route("**/api/v1/me/permissions", (route) =>
      route.fulfill({ json: { permissions: ["media.read", "community.read", "news.read"], roles: [] } }),
    );
    await page.route("**/api/v1/me/navigation", (route) => route.fulfill({ json: NAVIGATION }));
    await page.goto("/app/community");
    const cards = page.locator(".mc-today__news .mc-news");
    await expect(cards).toHaveCount(3, { timeout: 20000 });
    await cards.first().scrollIntoViewIfNeeded();
    // two cards in sight, none taller than a third of the screen
    const box = await cards.first().boundingBox();
    expect(box?.width).toBeLessThanOrEqual(width * 0.6);
    expect(box?.height).toBeLessThanOrEqual(260);
    // the title once in sight, on the cover — and still the card's name; an article without one keeps its own
    await expect(cards.first().locator(".mc-news__title")).toHaveCount(0);
    await expect(cards.first()).toHaveAccessibleName(/Releases of week 52/);
    await expect(cards.nth(1).locator(".mc-news__title")).toBeVisible();
    await expectNoOverflow(page, `app-community-news@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/community-news-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-today__news").analyze();
    expect(axe.violations).toEqual([]);
  });
