import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 676 — the shop of the phone app on every screen: a department with many shelves used to widen the page
// (columns, search and filters out of reach on the right); its products come a page at a time.

const TYPES = [
  "badge",
  "title",
  "avatar_frame",
  "profile_banner",
  "profile_background",
  "name_style",
  "level_badge",
];
const TOTAL = 60;
const product = (n: number) => ({
  key: `badge-${n}`,
  name: `Badge ${n}`,
  names: {},
  descriptions: {},
  type: "badge",
  rarity: "rare",
  price_coins: 1300,
  price_now: 1170,
  discount: 10,
  owned: false,
  locked: false,
  repeatable: false,
});

async function open(page: Page, width: number, height: number, at: string) {
  await page.setViewportSize({ width, height });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/marketplace/products/counts", (route) =>
    route.fulfill({ json: TYPES.map((type) => ({ type, category: null, count: 40 })) }),
  );
  await page.route("**/api/v1/marketplace/products/page?**", (route) => {
    const asked = new URL(route.request().url()).searchParams;
    const offset = Number(asked.get("offset"));
    const count = Math.max(0, Math.min(Number(asked.get("limit")), TOTAL - offset));
    return route.fulfill({
      json: { total: TOTAL, items: Array.from({ length: count }, (_, i) => product(offset + i + 1)) },
    });
  });
  await signIn(page);
  await page.goto(at);
}

for (const [width, height] of [
  [320, 640],
  [393, 852],
  [852, 393],
  [820, 1180],
  [1440, 900],
] as const) {
  test(`a department and its pages at ${width}x${height}`, async ({ page }) => {
    await open(page, width, height, "/app/shop?d=profile");
    const cards = page.locator(".mc-shop-card");
    await expect(cards).toHaveCount(24, { timeout: 20_000 });
    await expectNoOverflow(page, `app-shop@${width}`);
    await expect(page.getByRole("button", { name: "Filters" })).toBeInViewport();
    // the shelves slide on their own, to the last one
    const shelf = page.locator(".mc-shop__shelfchips .mc-chip").last();
    await shelf.scrollIntoViewIfNeeded();
    await expect(shelf).toBeInViewport();
    await page.getByRole("button", { name: "Next page" }).click();
    await expect(page.getByText("Badge 25", { exact: true }).last()).toBeVisible();
    await expect(cards).toHaveCount(24);
    // the new page is read from its top
    await expect(cards.first()).toBeInViewport();
  });
}

test("a row of the front opens in full", async ({ page }) => {
  await open(page, 393, 852, "/app/shop");
  const row = page.getByRole("region", { name: "On sale" });
  await row.getByRole("button", { name: "See all" }).click();
  await expect(page.getByRole("heading", { name: "On sale" })).toBeVisible();
  await expect(page.locator(".mc-shop-card")).toHaveCount(24);
  await expectNoOverflow(page, "app-shop-pick@393");
  await page.goBack();
  await expect(row).toBeVisible();
});
