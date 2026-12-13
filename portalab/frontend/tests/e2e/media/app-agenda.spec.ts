import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — the app's calendar, as the portal's: a whole month (the news and incidents gone by included), opened
// on today, a step to the month before or after; within a phone's width.

const DAY = 86400_000;
const at = (days: number, hour = 18) => {
  const d = new Date(Date.now() + days * DAY);
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};
const item = (over: Record<string, unknown>) => ({
  type: "publication",
  status: "published",
  all_day: false,
  ends_at: null,
  date: null,
  reference_tz: null,
  url_ref: null,
  genres: [],
  ...over,
});
const ITEMS = [
  item({
    source_kind: "news",
    source_id: "n1",
    title: "Releases of week 50",
    starts_at: at(-2),
    url_ref: "/news/a",
  }),
  item({
    source_kind: "news",
    source_id: "n2",
    title: "Portalab is online",
    starts_at: at(-7),
    url_ref: "/news/b",
  }),
  item({
    source_kind: "incident",
    source_id: "i1",
    category: "critical",
    type: "incident",
    title: "INC-0021 · Plex is not responding",
    starts_at: at(-4, 4),
    ends_at: at(-4, 5),
    url_ref: "/incidents/i1",
  }),
  item({
    source_kind: "incident",
    source_id: "i2",
    category: "major",
    type: "incident",
    title: "INC-0018 · Hardcover is not responding",
    starts_at: at(-6, 2),
    ends_at: at(-5, 0),
    url_ref: "/incidents/i2",
  }),
  item({
    source_kind: "campaign",
    source_id: "c1",
    title: "Christmas",
    starts_at: at(-12, 0),
    ends_at: at(20, 0),
    url_ref: "/campaigns/christmas",
  }),
  ...Array.from({ length: 8 }, (_, n) =>
    item({
      source_kind: "media_release",
      source_id: `r${n}`,
      category: n % 2 ? "series" : "movie",
      title: `Release number ${n}`,
      all_day: true,
      starts_at: null,
      date: at(n % 4, 12).slice(0, 10),
      episode: n % 2 ? `S0${n}E0${n}` : null,
      genres: ["Drama", "Mystery"],
    }),
  ),
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 760 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read", "calendar.read"], roles: [] } }),
  );
  await page.route("**/api/v1/calendar?**", (route) =>
    route.fulfill({
      json: {
        as_of: new Date().toISOString(),
        lead_options: [60],
        sources: {},
        source_states: {},
        items: ITEMS,
      },
    }),
  );
  await page.route("**/api/v1/me/calendar/reminders", (route) => route.fulfill({ json: [] }));
  await signIn(page);
  await page.goto("/app/agenda");
}

for (const width of [360, 393]) {
  test(`the calendar's month at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(page.getByText("Releases of week 50")).toBeVisible();
    await expect(page.getByText("INC-0021 · Plex is not responding")).toBeVisible();
    await expect(page.getByRole("button", { name: "Incidents", exact: true })).toBeVisible();
    await expectNoOverflow(page, `app-agenda@${width}`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda-${width}.png` });
    await page.evaluate(() => document.querySelector(".mc")?.scrollTo(0, 0));
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda-top-${width}.png` });
    // « Today » always at hand: back on today from the top of the month
    const todayDay = page.locator(".mc-agenda__date[data-today]");
    await page.getByRole("button", { name: "Today", exact: true }).click();
    // it lands under the sticky top, not just somewhere on screen
    await expect
      .poll(async () => (await todayDay.boundingBox())?.y ?? 9999, { timeout: 4000 })
      .toBeLessThan(260);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda-today-${width}.png` });
    await page.getByRole("button", { name: "Incidents", exact: true }).click();
    await expect(page.locator(".mc-agenda__item")).toHaveCount(2);
    const axe = await new AxeBuilder({ page })
      .include(".mc-agenda__day")
      .include(".mc-agenda__month")
      .analyze();
    expect(axe.violations).toEqual([]);
  });
}
