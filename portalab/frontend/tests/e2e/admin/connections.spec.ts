import { expect, type Page, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, SHOTS, WIDTHS } from "../admin-lists/bulk-lists";
import insights from "../media/app-stats.fixture.json" with { type: "json" };
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, MASTER, signIn } from "../support/portal";

// Issue 682 — « À surveiller » and the map of the connections on the dashboard; a member's own devices, map,
// rank among the others and requests on the disk, in the portal and in the phone app; axe clean.

const SAM = "00000000-0000-7000-8000-000000000302";
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const TB = 1e12;

const place = (city: string, country: string, code: string, at: [number, number], plays: number) => ({
  city,
  region: null,
  country,
  code,
  latitude: at[0],
  longitude: at[1],
  plays,
  seconds: plays * 3600,
  last_at: ago(plays),
  members: null as unknown,
});
const PLACES = [
  place("Lyon", "France", "FR", [45.7, 4.8], 64),
  place("Saint-Rémy-lès-Chevreuse", "France", "FR", [48.7, 2.1], 23),
  place("Paris", "France", "FR", [48.9, 2.4], 20),
  place("Madrid", "Spain", "ES", [40.4, -3.7], 6),
  place("Bruxelles", "Belgium", "BE", [50.8, 4.4], 3),
  place("Nantes", "France", "FR", [47.2, -1.6], 2),
  place("Marseille", "France", "FR", [43.3, 5.4], 1),
];
const MAP = { places: PLACES, home: 210, unknown: 3, portal: 9, countries: 3 };
const EVERYONE = {
  ...MAP,
  places: PLACES.map((p) => ({ ...p, members: [{ user_id: SAM, member: "Alexandre-Emmanuel", plays: 2 }] })),
};
const alert = (key: string, kind: string, severity: string, more: object) => ({
  key,
  kind,
  severity,
  at: ago(5),
  user_id: SAM,
  member: "Sam",
  account: null,
  rule: null,
  title: null,
  server: null,
  device: null,
  places: [],
  plays: null,
  count: null,
  facts: [],
  ...more,
});
const WATCH = {
  tools: [{ name: "Tracearr", answers: true }],
  items: [
    alert("rule:1", "rule", "high", {
      rule: "Too many streams",
      title: "Dune",
      server: "Attic",
      facts: [{ field: "concurrent_streams", actual: "3", threshold: "2" }],
    }),
    alert("device:2", "device", "high", { device: "SHIELD Android TV", places: ["Madrid"] }),
  ],
};
const device = (name: string, platform: string, more = {}) => ({
  key: name.toLowerCase().replace(/\W/g, ""),
  name,
  platform,
  plays: 42,
  first_at: ago(900),
  last_at: ago(3),
  home: false,
  city: "Lyon",
  country: "France",
  title: "Alien",
  converted: 0.1,
  verdict: null,
  watched: true,
  ask: false,
  ...more,
});
const DEVICES = [
  device("Salon", "Android TV", { home: true, converted: 0.82 }),
  device("SHIELD Android TV", "Android", { ask: true, city: "Madrid", plays: 2 }),
  device("iPhone", "iOS", { verdict: "not_mine" }),
];
const STORAGE = {
  period: { key: "30d", start: null },
  disk: { used: 41 * TB, total: 56 * TB },
  library: {
    bytes: 34 * TB,
    titles: 2100,
    by_kind: [
      { kind: "series", titles: 300, bytes: 20 * TB },
      { kind: "movie", titles: 1700, bytes: 13 * TB },
      { kind: "game", titles: 100, bytes: 1 * TB },
    ],
  },
  requests: {
    titles: 31,
    on_disk: 27,
    bytes: 1.6 * TB,
    unwatched: 0.4 * TB,
    by_kind: [{ kind: "movie", titles: 27, bytes: 1.6 * TB }],
    biggest: ["The Lord of the Rings: The Fellowship of the Ring", "Dune", "Dark"].map((title, n) => ({
      id: `00000000-0000-7000-8000-00000000040${n}`,
      title,
      kind: "movie",
      bytes: (90 - n * 20) * 1e9,
      watched: n === 1,
      image_id: null,
    })),
    growth: [1, 2, 3, 4].map((n) => ({ date: `2026-0${n}-01`, bytes: n * 0.4 * TB, added: 0.4 * TB })),
  },
  standing: { mine: 1.6 * TB, median: 0.5 * TB, best: 3 * TB, rank: 3, members: 12 },
};
const figure = (key: string, mine: number, median: number, best: number, rank: number) => ({
  key,
  mine,
  median,
  best,
  rank,
  members: 12,
});
const VERSUS = {
  period: { key: "30d" },
  figures: [
    figure("seconds", 90_000, 40_000, 210_000, 3),
    figure("plays", 61, 30, 61, 1),
    figure("days", 4, 12, 28, 11),
    figure("bytes", 1.6 * TB, 0.5 * TB, 3 * TB, 3),
  ],
};
const QUIET = { total: 0, members: null, points: [], buckets: [], series: [] };
const PLAYBACK = {
  section: "playback",
  unit: "day",
  buckets: ["2026-12-01"],
  has_previous: false,
  total: 10,
  total_previous: 0,
  streams: {
    totals: [{ key: "direct", count: 10, previous: 0 }],
    series: [{ current: { direct: 10 }, previous: {} }],
  },
  qualities: { totals: [], series: [] },
  platforms: [{ name: "Android", count: 10 }],
  devices: null,
};
const REQUESTS = {
  period: { key: "30d", start: null },
  summary: { total: 31, pending: 1, approved: 3, available: 27, declined: 0 },
  previous_total: null,
  by_kind: { movie: 31, series: 0 },
  timeline: { unit: "day", points: [] },
  watched: { requested: 31, watched: 20, rate: 0.65 },
  ranking: { position: 3, total: 12, count: 31, delta: null },
  top_watched: [],
  genres: { requested: [], watched: [] },
  quota: {},
  locked: [],
  scope: "me",
};

async function media(page: Page) {
  await page.route("**/api/v1/media/apps", (route) => route.fulfill(json({ enabled: true })));
  await page.route("**/api/v1/me/media/devices", (route) => route.fulfill(json(DEVICES)));
  await page.route("**/api/v1/media/library-access", (route) => route.fulfill(json([])));
  await page.route("**/api/v1/retro/accounts", (route) => route.fulfill(json([])));
  await page.route("**/api/v1/me/media/links", (route) => route.fulfill(json([])));
  await page.route(/\/api\/v1\/(me\/)?media\/(requests\/)?insights/, (route) => {
    const path = new URL(route.request().url()).pathname;
    const end = path.split("/").pop() ?? "";
    const answers: Record<string, unknown> = {
      categories: { categories: ["all", "movies", "series", "requests"] },
      locked: { locked: [] },
      map: MAP,
      storage: STORAGE,
      versus: VERSUS,
      playback: PLAYBACK,
      profile: QUIET,
    };
    if (path.includes("/requests/")) return route.fulfill(json(REQUESTS));
    return route.fulfill(json(answers[end] ?? { ...insights, scope: "me" }));
  });
}

for (const width of WIDTHS) {
  test(`what to look at and the map on the dashboard at ${width}px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/board", async (p) => {
      await p.route("**/api/v1/me/permissions", (route) =>
        route.fulfill(
          json({ permissions: ["users.self.manage", "media.read", "media.manage"], roles: ["admin"] }),
        ),
      );
      await p.route("**/api/v1/admin/media/**", (route) => route.fulfill(json([])));
      await p.route("**/api/v1/admin/media/requests?**", (route) => route.fulfill(json({ items: [] })));
      for (const list of ["announcements/banners", "admin/maintenances", "incidents**"])
        await p.route(`**/api/v1/${list}`, (route) => route.fulfill(json([])));
      await p.route("**/api/v1/media/discovery/**", (route) =>
        route.fulfill(json({ shelf: "new", items: [], next_action: null })),
      );
      await p.route("**/api/v1/admin/media/watch", (route) => route.fulfill(json(WATCH)));
      await p.route("**/api/v1/admin/media/map?**", (route) => route.fulfill(json(EVERYONE)));
    });
    await expect(page.getByText("Too many streams", { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".places__map")).toHaveCount(0); // on the watch's own tab
    await expect(page.getByRole("link", { name: "See all" }).first()).toBeVisible();
    await expectCleanList(page, `connections board@${width}`, "connections-board", width);
  });
}

for (const width of [360, 1280]) {
  test(`my devices, map, rank and disk at ${width}px`, async ({ page }) => {
    await openAdmin(page, width, "/media/insights?tab=playback", media);
    await expect(page.locator(".places__dot").first()).toBeVisible();
    await expectCleanList(page, `stats map@${width}`, "connections-map", width);
    await page.goto("/media/insights");
    await expect(page.getByText("First of 12")).toBeVisible({ timeout: 20_000 });
    await expectCleanList(page, `versus@${width}`, "connections-versus", width);
    await page.goto("/media/insights?category=requests");
    await expect(page.locator(".disk__bar")).toBeVisible();
    await expectCleanList(page, `disk@${width}`, "connections-disk", width);
  });
}

test("the same in the phone app", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill(json({ permissions: ["users.self.manage", "media.read"], roles: [] })),
  );
  await media(page);
  await signIn(page);
  const shot = async (name: string) => {
    await expectNoOverflow(page, `app ${name}`);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/app-${name}.png`, fullPage: true });
  };
  await page.goto("/app/me/stats");
  await expect(page.getByText("First of 12")).toBeVisible({ timeout: 20_000 });
  await shot("versus");
  await page.goto("/app/me/stats?tab=playback");
  await expect(page.locator(".places__dot").first()).toBeVisible();
  await shot("map");
  await page.goto("/app/me/stats?category=requests");
  await expect(page.locator(".disk__bar")).toBeVisible();
  await shot("disk");
  // a badge leads to the new device: the dock, then the settings, then the accounts
  await page.route("**/api/v1/me/attention", (route) =>
    route.fulfill(json({ items: { "media.accounts": 1 } })),
  );
  await page.goto("/app/me");
  await expect(page.locator(".mc-dock__dot")).toBeVisible();
  await shot("badge-me");
  await page.goto("/app/me/settings");
  await expect(page.getByRole("button", { name: /Linked accounts.*1 device to confirm/ })).toBeVisible();
  await shot("badge-settings");
  await page.goto("/app/me/settings/media-accounts");
  await expect(page.getByText("Yours?")).toBeVisible({ timeout: 20_000 });
  await shot("devices");
  await page.getByRole("button", { name: /^SHIELD/ }).click();
  await expect(page.getByRole("dialog").getByRole("button", { name: "Not me" })).toBeVisible();
  await shot("device");
});

test("a member's card: trust, alerts, devices and places", async ({ page }) => {
  await openAdmin(page, 393, `/admin/members/${SAM}?tab=vigilance`, async (p) => {
    await p.route("**/api/v1/me/permissions", (route) =>
      route.fulfill(json({ permissions: ["users.manage", "media.read", "media.manage"], roles: ["admin"] })),
    );
    await p.route("**/api/v1/users?**", (route) =>
      route.fulfill(
        json({
          items: [
            {
              id: SAM,
              login: "sam",
              display_name: "Sam",
              email: null,
              state: "active",
              created_at: ago(9000),
              last_sign_in_at: ago(3),
              roles: [],
            },
          ],
          next_cursor: null,
        }),
      ),
    );
    await p.route("**/api/v1/admin/media/members/*/connections**", (route) =>
      route.fulfill(
        json({ trust: { score: 62, alerts: 41 }, devices: DEVICES, map: MAP, alerts: WATCH.items }),
      ),
    );
    await p.route("**/api/v1/admin/media/playing", (route) => route.fulfill(json([])));
    await p.route(/\/api\/v1\/admin\/(gamification|economy)\//, (route) => route.fulfill(json([])));
  });
  await expect(page.getByText("/ 100 · 41 alerts so far")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Too many streams", { exact: true })).toBeVisible();
  await expect(page.locator(".places__dot").first()).toBeVisible();
  await expectCleanList(page, "member card@393", "connections-member", 393);
});

for (const width of [360, 1280]) {
  test(`the watch on its own tab at ${width}px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/board?tab=watch", async (p) => {
      await p.route("**/api/v1/me/permissions", (route) =>
        route.fulfill(
          json({ permissions: ["users.self.manage", "media.read", "media.manage"], roles: ["admin"] }),
        ),
      );
      await p.route("**/api/v1/admin/media/**", (route) => route.fulfill(json([])));
      await p.route("**/api/v1/admin/media/watch", (route) => route.fulfill(json(WATCH)));
      await p.route("**/api/v1/admin/media/map?**", (route) => route.fulfill(json(EVERYONE)));
      await p.route("**/api/v1/admin/media/watch/members", (route) =>
        route.fulfill(
          json([
            { user_id: SAM, member: "Alexandre-Emmanuel", score: 45, alerts: 27, recent: 14 },
            { user_id: MASTER, member: "Alex", score: 100, alerts: 0, recent: 0 },
          ]),
        ),
      );
      await p.route("**/api/v1/admin/media/watch/*/alerts", (route) =>
        route.fulfill(
          json(
            Array.from({ length: 25 }, (_, n) => ({
              at: ago(n * 7),
              title: "Dune",
              facts: [{ field: "concurrent_streams", actual: "3", threshold: "2" }],
            })),
          ),
        ),
      );
    });
    await expect(page.getByRole("link", { name: /Alexandre-Emmanuel.*45/ })).toHaveAttribute(
      "href",
      `/admin/members/${SAM}?tab=vigilance`,
      { timeout: 20_000 },
    );
    await page.getByRole("button", { name: /^Each alert: Too many streams/ }).click();
    await expect(page.locator(".watch__each li")).toHaveCount(20);
    await expectCleanList(page, `watch tab@${width}`, "connections-watch", width);
    await page.getByRole("button", { name: "See all 25 alerts" }).click();
    await expect(page.locator(".watch__each li")).toHaveCount(25);
    await page.getByLabel("Severity").selectOption("low");
    await expect(page.getByText("Nothing with these filters.")).toBeVisible();
  });
}
