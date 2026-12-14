import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — a title's reviews in the app: the average on top, mine as a card (not a form left open), the
// members' below with their faces; within a phone's width.

const TITLE = {
  id: "m-2",
  kind: "audiobook",
  title: "Alien - The sea of sorrows",
  year: 2018,
  available: true,
  fields: {},
  sources: [],
  parent_id: null,
};
const REVIEWS = {
  object_id: "m-2",
  reviewable: true,
  can_review: true,
  count: 3,
  average: 4,
  mine: {
    author_id: "u-me",
    author: "Me",
    mine: true,
    rating: 5,
    comment: null,
    at: new Date(Date.now() - 2 * 3600_000).toISOString(),
  },
  items: [
    {
      author_id: "u-2",
      author: "Chloé Dubois",
      mine: false,
      rating: 4,
      comment:
        "A true radio series: the French voice cast is excellent and the sound builds the tension episode after episode.",
      at: new Date(Date.now() - 3 * 3600_000).toISOString(),
    },
    {
      author_id: "u-3",
      author: "Bruno Lefèvre",
      mine: false,
      rating: 3,
      comment: null,
      at: new Date(Date.now() - 26 * 3600_000).toISOString(),
    },
  ],
};

// issue 622: the reports open on the title — mine, and another member's (title and state only)
const REPORTS = [
  {
    id: "t-20",
    reference: "T-000020",
    title: "Sound — « Alien »",
    state: "in_progress",
    open: true,
    mine: true,
    created_at: new Date(Date.now() - 3600_000).toISOString(),
    updated_at: new Date(Date.now() - 600_000).toISOString(),
  },
  {
    id: "t-21",
    reference: "T-000021",
    title: "Subtitles — « Alien »",
    state: "open",
    open: true,
    mine: false,
    created_at: new Date(Date.now() - 86_400_000).toISOString(),
    updated_at: new Date(Date.now() - 86_400_000).toISOString(),
  },
];

async function open(page: Page, width: number, permissions = ["media.read"], openReports = 0) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(/\/api\/v1\/media\/m-2(\?.*)?$/, (route) => route.fulfill({ json: TITLE }));
  await page.route(/\/api\/v1\/media\/m-2\/reviews/, (route) => route.fulfill({ json: REVIEWS }));
  await signIn(page);
  // after the sign-in's own (the last route registered answers)
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions, roles: [] } }),
  );
  if (openReports)
    await page.route(/\/api\/v1\/tickets\/media\//, (route) =>
      route.fulfill({
        json: {
          open: openReports,
          closed: 0,
          staff: false,
          others: true,
          items: REPORTS.slice(0, openReports),
        },
      }),
    );
  await page.goto("/app/title/m-2");
}

for (const width of [360, 393]) {
  test(`a title's reviews at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("tab", { name: "Reviews" }).click({ timeout: 20000 });
    const mine = page.getByRole("article", { name: "Your review" });
    await expect(mine).toBeVisible();
    await expect(page.getByRole("textbox")).toHaveCount(0);
    const others = page.getByRole("region", { name: "Members' reviews" });
    await expect(others.getByText("Chloé Dubois")).toBeVisible();
    await expect(others.getByText("Bruno Lefèvre")).toBeVisible();
    await expectNoOverflow(page, `app-reviews@${width}`);
    await page.locator(".mc-reviews").scrollIntoViewIfNeeded();
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/reviews-${width}.png` });
    await mine.getByRole("button", { name: "Edit" }).click();
    await expect(page.getByRole("button", { name: "Cancel" })).toBeVisible();
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/reviews-edit-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-reviews").analyze();
    expect(axe.violations).toEqual([]);
  });
}

// Issue 620: « report a problem » as the app's: the title in a glass card, what is wrong in rows of two (an icon in
// its bubble, the one picked ticked), a word if need be
test("the report sheet at 360px", async ({ page }) => {
  await open(page, 360);
  await page.route("**/api/v1/tickets/types", (route) =>
    route.fulfill({ json: [{ key: "media", label: "Media", media: true, fields: [] }] }),
  );
  await page.route(/\/api\/v1\/tickets\/media\//, (route) => route.fulfill({ json: { items: [] } }));
  await page.getByRole("button", { name: "Report" }).click({ timeout: 20000 });
  const sheet = page.getByRole("dialog");
  const kinds = sheet.locator(".mc-report__kind");
  await expect(kinds.first()).toBeVisible();
  await kinds.nth(1).click();
  await expect(kinds.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(sheet.getByRole("button", { name: /Send/ })).toBeEnabled();
  await expectNoOverflow(page, "app-report@360");
  await page.waitForTimeout(600);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/report-360.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-bsheet__panel").analyze();
  expect(axe.violations).toEqual([]);
});

// Issue 620: the library's cards tell their ratings beside the year — the provider's star, the members' — short,
// never pushing the year out at a phone's width
test("the library's cards with their ratings at 360px", async ({ page }) => {
  await open(page, 360);
  const cards = [
    {
      id: "c1",
      kind: "movie",
      title: "Sisters in Arms",
      year: 2019,
      available: true,
      rating: 6.9,
      members: 4.5,
    },
    { id: "c2", kind: "movie", title: "You Can See Everything", year: 2026, available: true, rating: 7.25 },
    { id: "c3", kind: "audiobook", title: "Alien III", year: 2020, available: true, rating: 8.7, members: 2 },
    { id: "c4", kind: "book", title: "Le Figaro - 25595", year: null, available: true },
    { id: "c5", kind: "series", title: "Chernobyl", year: 2019, available: true, rating: 8.73, members: 5 },
    { id: "c6", kind: "movie", title: "The Land of Nod", year: 2023, available: true, rating: null },
  ];
  await page.route(/\/api\/v1\/media(\?.*)?$/, (route) =>
    route.fulfill({ json: { items: cards, next_cursor: null, total: cards.length } }),
  );
  await page.goto("/app/library");
  const first = page.locator(".mc-card").first();
  // the provider's on the poster, the members' beside the year
  await expect(first.locator(".mc-card__art .mc-card__rate--badge")).toContainText("6.9", { timeout: 20000 });
  await expect(first.locator(".mc-card__sub")).toContainText("2019");
  await expect(first.locator(".mc-card__sub")).toContainText("4.5");
  await expect(page.locator(".mc-card").nth(5).locator(".mc-card__rate")).toHaveCount(0);
  // the year stays whole beside both ratings
  const year = first.locator(".mc-card__sub > span").first();
  expect(await year.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  await expectNoOverflow(page, "app-library-ratings@360");
  if (process.env.SHOT_DIR)
    await page.screenshot({ path: `${process.env.SHOT_DIR}/library-ratings-360.png` });
});

// Issue 620: « Report » in the app's warning hue, the reports still open on the title as a small count on it
test("the report button tells the open reports at 360px", async ({ page }) => {
  await open(page, 360, ["media.read", "tickets.create"], 2);
  const report = page.getByRole("button", { name: /Report.*2 open reports/ });
  await expect(report).toBeVisible({ timeout: 20000 });
  await expect(report.locator(".mc-action__count")).toHaveText("2");
  await expectNoOverflow(page, "app-report-count@360");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/report-count-360.png` });
  // issue 622: under « About », the reports — mine opens my ticket, another member's opens nothing
  const list = page.getByRole("region", { name: "2 open reports" });
  await expect(list.getByRole("button", { name: /Sound — « Alien »/ })).toBeVisible();
  await expect(list.getByText("Subtitles — « Alien »")).toBeVisible();
  await expect(list.getByRole("button", { name: /Subtitles/ })).toHaveCount(0);
  await list.scrollIntoViewIfNeeded();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/reports-about-360.png` });
  // and first thing in the sheet, so nobody reports twice
  await page.route("**/api/v1/tickets/types", (route) =>
    route.fulfill({ json: [{ key: "media", label: "Media", media: true, fields: [] }] }),
  );
  await report.click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("region", { name: "2 open reports" })).toBeVisible();
  await expectNoOverflow(page, "app-report-sheet-list@360");
  await page.waitForTimeout(500);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/reports-sheet-360.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-bsheet__panel").analyze();
  expect(axe.violations).toEqual([]);
  await sheet.getByRole("button", { name: /Sound — « Alien »/ }).click();
  await expect(page).toHaveURL(/\/app\/support\/t-20$/);
});

// Issue 620: a ticket about a title shows the title as the portal does — its poster, year and kind — in a card
// that opens its page in the app
test("a ticket shows the title it is about at 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read", "tickets.create"], roles: [] } }),
  );
  await page.route(/\/api\/v1\/media\/m-2(\?.*)?$/, (route) => route.fulfill({ json: TITLE }));
  await page.route("**/api/v1/tickets/types", (route) =>
    route.fulfill({ json: [{ key: "media", label: "Media issue", media: true, fields: [] }] }),
  );
  const now = new Date().toISOString();
  await page.route(/\/api\/v1\/tickets\/t-1$/, (route) =>
    route.fulfill({
      json: {
        id: "t-1",
        reference: "T-000020",
        title: "Sound — « Alien »",
        state: "open",
        state_label: null,
        priority: "normal",
        type_key: "media",
        media_id: "m-2",
        description: "The sound is a bit too low.",
        requester_id: "u-me",
        assignee_id: null,
        assignee_name: null,
        created_at: now,
        updated_at: now,
        fields: {},
        field_defs: [],
        tags: [],
        comments: [],
        history: [],
        transitions: [],
        staff: false,
        attachments: [],
      },
    }),
  );
  await signIn(page);
  await page.goto("/app/support/t-1");
  const card = page.locator(".mc-ticket__media");
  await expect(card).toContainText("Alien - The sea of sorrows", { timeout: 20000 });
  await expect(card).toContainText("2018");
  await expectNoOverflow(page, "app-ticket-media@360");
  await page.waitForTimeout(400);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/ticket-media-360.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-ticket__media").analyze();
  expect(axe.violations).toEqual([]);
  await card.click();
  await expect(page).toHaveURL(/\/app\/title\/m-2$/);
});

// Issue 620: in my tickets, one about a title wears its poster; the others keep the ticket's icon
test("my tickets show the poster of the title they are about at 360px", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(/\/api\/v1\/media\/m-2(\?.*)?$/, (route) =>
    route.fulfill({ json: { ...TITLE, image_id: "img-2" } }),
  );
  await page.route(/\/api\/v1\/media\/images\//, (route) =>
    route.fulfill({
      contentType: "image/png",
      body: Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
        "base64",
      ),
    }),
  );
  const now = new Date().toISOString();
  const card = (id: string, title: string, media: string | null) => ({
    id,
    number: 1,
    reference: `T-0000${id.slice(2)}`,
    title,
    type_key: "media",
    state: "open",
    priority: "normal",
    requester_id: "u-me",
    assignee_id: null,
    incident_id: null,
    service_id: null,
    updated_at: now,
    media_id: media,
  });
  await page.route("**/api/v1/me/tickets", (route) =>
    route.fulfill({ json: [card("t-20", "Sound — « Alien »", "m-2"), card("t-19", "My account", null)] }),
  );
  await signIn(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read", "tickets.create"], roles: [] } }),
  );
  // issue 622: the open tickets other members opened about a title, apart below mine
  await page.route("**/api/v1/tickets/shared", (route) =>
    route.fulfill({
      json: {
        others: true,
        staff: false,
        items: [{ ...REPORTS[1], media_id: "m-2" }],
      },
    }),
  );
  await page.goto("/app/support");
  const others = page.getByRole("region", { name: "Reported by other members" });
  await expect(others.getByRole("button", { name: /Subtitles — « Alien »/ })).toBeVisible({ timeout: 20000 });
  const media = page.getByRole("button", { name: /Sound — « Alien »/ });
  await expect(media.locator("img.mc-item__art")).toHaveAttribute("src", /img-2/, { timeout: 20000 });
  await expect(page.getByRole("button", { name: /My account/ }).locator("img")).toHaveCount(0);
  await expectNoOverflow(page, "app-tickets@360");
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/tickets-360.png` });
  const axe = await new AxeBuilder({ page }).include(".mc-support__others").analyze();
  expect(axe.violations).toEqual([]);
  // the status sheet: « Tickets » beside the services and the incidents, with how many are open
  await page
    .getByRole("button", { name: /Service status/ })
    .first()
    .click();
  const tickets = page.getByRole("dialog").getByRole("button", { name: /^Tickets, 3 open$/ });
  await expect(tickets).toBeVisible();
  await expectNoOverflow(page, "app-status-sheet@360");
  await page.waitForTimeout(500);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/status-sheet-360.png` });
  // one line each, at a larger phone's width too
  await page.setViewportSize({ width: 412, height: 915 });
  await expectNoOverflow(page, "app-status-sheet@412");
  for (const button of await page.getByRole("dialog").locator(".mc-bsheet__buttons .mc-button").all()) {
    const box = await button.boundingBox();
    expect(box?.height ?? 99).toBeLessThan(56);
    expect(await button.evaluate((b) => b.scrollWidth <= b.clientWidth)).toBe(true);
  }
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/status-sheet-412.png` });
  await tickets.click();
  await expect(page).toHaveURL(/\/app\/support$/);
});
