import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — the app's leaderboards within a phone's width: the periods, the podium and the ranks never run
// past the right edge.

const NAMES = ["Thibaut", "Dominique", "Jérémie", "Alex", "Audrey", "Bruno Lefèvre", "Béatrice"];
const ENTRIES = NAMES.map((name, n) => ({
  user_id: `u-${n}`,
  display_name: name,
  rank: n < 3 ? n + 1 : 4,
  score: [318, 30, 10][n] ?? 0,
  me: n === 2,
  anonymous: false,
  new: false,
  change: 0,
  look: null,
}));

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 760 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read", "community.read"], roles: [] } }),
  );
  await page.route(/\/api\/v1\/community\/leaderboards(\?.*)?$/, (route) =>
    route.fulfill({ json: ["xp", "level", "contribution", "achievements"] }),
  );
  await page.route(/\/api\/v1\/community\/leaderboards\/[^/?]+(\?.*)?$/, (route) =>
    route.fulfill({
      json: {
        metric: "xp",
        period: "week",
        state: "available",
        computed_at: new Date().toISOString(),
        entries: ENTRIES,
        me: ENTRIES[2],
      },
    }),
  );
  await signIn(page);
  await page.goto("/app/community/leaderboards");
}

for (const width of [360, 393]) {
  test(`the leaderboards at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(page.getByText("Bruno Lefèvre")).toBeVisible({ timeout: 20000 });
    await expectNoOverflow(page, `app-leaderboards@${width}`);
    // the periods, the podium and the ranks within the screen
    for (const selector of [".mc-segments", ".mc-board__podium", ".mc-board__row"]) {
      const box = await page.locator(selector).first().boundingBox();
      expect(box, selector).not.toBeNull();
      expect((box?.x ?? 0) + (box?.width ?? 0), selector).toBeLessThanOrEqual(width);
    }
    // every period at a glance, no scrolling
    const periods = page.locator(".mc-segments");
    expect(await periods.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/leaderboards-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-segments").include(".mc-board__podium").analyze();
    expect(axe.violations).toEqual([]);
  });
}
