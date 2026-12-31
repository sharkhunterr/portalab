import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 680 — my notifications in the app say how much was gained: XP, coins, contribution, a series' and a
// boost's multipliers, within a phone's width.

const note = (n: number, title: string, body: string, more: Record<string, unknown> = {}) => ({
  id: `00000000-0000-7000-8000-00000000068${n}`,
  title,
  subtitle: null,
  body,
  action_url: null,
  kind: "notification",
  priority: "normal",
  category: "gamification.rewards",
  read: false,
  archived: false,
  count: 1,
  rewards: [],
  boost: null,
  streak: null,
  created_at: new Date().toISOString(),
  updated_at: new Date().toISOString(),
  ...more,
});
const items = [
  note(1, "Quest completed: Advent calendar", "Well done, the quest is complete and its rewards are yours.", {
    rewards: [
      { value: "xp", amount: 1250 },
      { value: "coins", amount: 300 },
      { value: "contribution", amount: 45 },
    ],
    boost: "2",
    streak: 1.5,
  }),
  note(2, "XP earned", "The Hunger Games: Sunrise on the Reaping (2026)", {
    rewards: [{ value: "xp", amount: 40 }],
  }),
  note(3, "Your request is available", "Alien is in the library", { category: "media.available" }),
];

for (const width of [320, 412]) {
  test(`the amounts gained in the app's notifications at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await stubTourPortal(page);
    await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
    await page.route("**/api/v1/me/notifications?**", (route) =>
      route.fulfill({
        json: { items, next_cursor: null, unread: 3, total: 3, as_of: new Date().toISOString() },
      }),
    );
    await signIn(page);
    await page.goto("/app/notifications");
    const quest = page.getByRole("button", { name: /^Quest completed/ });
    await expect(quest).toBeVisible({ timeout: 20_000 });
    for (const amount of ["+1,250", "+300", "+45", "×1.5", "×2"]) await expect(quest).toContainText(amount);
    await expect(page.getByRole("button", { name: /^XP earned/ })).toContainText("+40 XP");
    // the tallest one is shown whole
    const clipped = await page
      .locator(".mc-notice")
      .evaluateAll((rows) => rows.filter((row) => row.scrollHeight > row.clientHeight + 1).length);
    expect(clipped).toBe(0);
    await expectNoOverflow(page, `app-notifications@${width}`);
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/app-notes-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-inbox__top").include(".mc-settings").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}
