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
    status: "resolved",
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
    status: "resolved",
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
  // under way: an incident still open (until now), a maintenance going on
  item({
    source_kind: "incident",
    source_id: "i3",
    category: "major",
    type: "incident",
    status: "identified",
    title: "INC-0022 · RomM is not responding",
    starts_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
    ends_at: new Date().toISOString(),
    url_ref: "/incidents/i3",
  }),
  item({
    source_kind: "maintenance",
    source_id: "m1",
    type: "maintenance",
    status: "active",
    title: "NAS disks swap",
    starts_at: new Date(Date.now() - 3600_000).toISOString(),
    ends_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
    url_ref: "/services",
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
    // it lands right under the sticky top (and its pinned « ongoing » row), not just somewhere on screen
    const topEdge = async () => {
      const box = await page.locator(".mc-apptop").boundingBox();
      return (box?.y ?? 0) + (box?.height ?? 0);
    };
    await expect
      .poll(async () => ((await todayDay.boundingBox())?.y ?? 9999) - (await topEdge()), { timeout: 4000 })
      .toBeLessThan(40);
    expect(((await todayDay.boundingBox())?.y ?? 0) - (await topEdge())).toBeGreaterThan(-2);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda-today-${width}.png` });
    // what is under way stays pinned, the month scrolled to its end
    const pinned = page.getByRole("region", { name: "Happening now" });
    // the open incident first
    await expect(pinned.getByText("Identified")).toBeVisible();
    await expect(pinned.locator("li").first()).toContainText("INC-0022");
    await page.evaluate(() => {
      const shell = document.querySelector(".mc");
      shell?.scrollTo(0, shell.scrollHeight);
    });
    await expect(pinned.getByText("INC-0022 · RomM is not responding")).toBeInViewport();
    await pinned.locator("ul").evaluate((rail) => rail.scrollTo(rail.scrollWidth, 0));
    await expect(pinned.getByText("Christmas")).toBeInViewport();
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/agenda-pinned-${width}.png` });
    await page.getByRole("button", { name: "Incidents", exact: true }).click();
    // the two over and done on their days, the open one pinned
    await expect(page.locator(".mc-agenda__day .mc-agenda__item")).toHaveCount(2);
    await expect(page.locator(".mc-agenda__now .mc-agenda__item")).toHaveCount(1);
    const axe = await new AxeBuilder({ page })
      .include(".mc-agenda__day")
      .include(".mc-agenda__month")
      .include(".mc-agenda__now")
      .analyze();
    expect(axe.violations).toEqual([]);
  });
}
