import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — « Notifications » inside the app: one line per category, its switches under their channel's
// heading (never stacked, whatever the label's length), the app's switches, within a phone's width.

const on = { enabled: true, locked: false, mandatory: false };
const off = { enabled: false, locked: false, mandatory: false };
const required = { enabled: true, locked: true, mandatory: true };
const category = (key: string, label_key: string, channels: Record<string, typeof on>) => ({
  key,
  label_key,
  channels,
  user_mutable: true,
});
const PREFERENCES = {
  digest: "weekly",
  categories: [
    category("account.recovery", "notifications:category.recovery", { portal: required, email: required }),
    category("account.security", "notifications:category.security", { portal: required, email: required }),
    category("media.available", "media:category.available", { portal: on, email: on }),
    category("media.feed", "media:category.feed", { portal: on, email: off }),
    category("media.library", "media:category.library", { portal: on, email: off }),
    category("media.requests", "media:category.requests", { portal: on, email: off }),
  ],
};
const NEWSLETTERS = [
  {
    key: "weekly",
    kind: "automatic",
    name: "The week",
    description: "every Monday",
    icon: "newspaper",
    subscribed: true,
  },
  { key: "c-1", kind: "channel", name: "Cinema", description: "", icon: "film", subscribed: false },
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/notification-preferences", (route) => route.fulfill({ json: PREFERENCES }));
  await page.route("**/api/v1/me/newsletters", (route) => route.fulfill({ json: NEWSLETTERS }));
  await signIn(page);
  await page.goto("/app/me/settings/notifications");
}

for (const width of [360, 412]) {
  test(`notification settings in the app at ${width}px`, async ({ page }) => {
    await open(page, width);
    const rows = page.locator(".notification-preferences .settings-list > li:not(:has(.linked-service))");
    await expect(rows.first()).toBeVisible({ timeout: 20000 });
    // every row: its two switches side by side, each under its channel's heading
    const heads = await page.locator(".notif-matrix__head").first().locator("span").all();
    const columns = await Promise.all(heads.map(async (head) => (await head.boundingBox())?.x ?? 0));
    for (const row of await rows.all()) {
      const cells = await row.locator(".notif-matrix__cell").all();
      const boxes = await Promise.all(cells.map((cell) => cell.boundingBox()));
      expect(Math.abs((boxes[0]?.y ?? 0) - (boxes[1]?.y ?? 0))).toBeLessThan(2);
      boxes.forEach((box, index) => {
        expect(Math.abs((box?.x ?? 0) - (columns[index] ?? 0))).toBeLessThan(2);
      });
    }
    await expectNoOverflow(page, `app-notifications@${width}`);
    if (process.env.SHOT_DIR) {
      await page.screenshot({ path: `${process.env.SHOT_DIR}/notifications-${width}.png` });
      await page.locator(".newsletter-group").first().scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/notifications-${width}-end.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".mc-portal__page").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}
