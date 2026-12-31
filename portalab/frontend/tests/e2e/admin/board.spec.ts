import { expect, type Page, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, SHOTS, WIDTHS } from "../admin-lists/bulk-lists";

// Issue 671 — the administrators' dashboard: what plays, who is here, what waits, with an action on each line;
// the play history, its lines unfolding on their details. A phone, a tablet and a desktop, axe clean.

const id = (n: number) => `00000000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`;
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const [ALEX, SAM, ZOE] = [id(1), id(2), id(3)] as const;

const PERMISSIONS = [
  "users.self.manage",
  "users.manage",
  "media.read",
  "media.manage",
  "tickets.manage",
  "feedback.read",
  "gamification.manage",
  "ai.manage",
  "news.create",
  "notifications.broadcast",
  "configuration.manage",
];

const presence = (user: string, name: string, online: boolean, hours: number, more = {}) => ({
  id: user,
  login: name.toLowerCase(),
  display_name: name,
  state: "active",
  online,
  sessions: online ? 1 : 0,
  last_seen_at: ago(hours),
  last_sign_in_at: ago(hours + 2),
  master: null,
  ...more,
});
const PRESENCE = [
  presence(ALEX, "Alexandre-Emmanuel", true, 0),
  presence(SAM, "Sam", false, 3),
  presence(ZOE, "Zoé", false, 90, { login: null, master: ALEX }),
];

const playing = (key: string, title: string, more: Record<string, unknown>) => ({
  key,
  source: "server",
  id: null,
  title,
  subtitle: null,
  episode: null,
  kind: "movie",
  state: "playing",
  position_s: 1800,
  duration_s: 7200,
  progress: 0.25,
  channel: null,
  device: "Living room TV",
  service: "Plex",
  started_at: ago(0.5),
  user_id: SAM,
  member: "Sam",
  account: null,
  stoppable: true,
  image_id: null,
  poster_ref: null,
  cover: null,
  ...more,
});
// issue 679: how it is streamed, as long as it gets
const STREAM = {
  method: "transcode",
  video: "transcode",
  audio: "copy",
  subtitles: "burn",
  video_file: { codec: "hevc", resolution: "2160p", dynamic_range: "Dolby Vision" },
  video_sent: { codec: "h264", resolution: "1080p", dynamic_range: "SDR" },
  audio_sent: { codec: "eac3", channels: "5.1", language: "Français" },
  audio_file: null,
  subtitles_file: { codec: "pgs", language: "Français" },
  container: "mp4",
  bitrate: 8200,
  file_bitrate: 62000,
  bandwidth: 9600,
  decoder: null,
  encoder: "Intel (VAAPI)",
  speed: 4.2,
  throttled: true,
  app: "Plex for Android (TV)",
  platform: "Android",
  secure: true,
  network: "remote",
  address: "2001:db8:85a3:1234:5678:8a2e:370:7334",
  place: { city: "Saint-Rémy-lès-Chevreuse", region: "Île-de-France", country: "France" },
};
const HOME = {
  ...STREAM,
  method: "direct",
  video: "direct",
  audio: "direct",
  subtitles: null,
  video_file: null,
  subtitles_file: null,
  file_bitrate: null,
  encoder: null,
  speed: null,
  throttled: false,
  network: "local",
  address: "192.168.1.20",
  place: null,
};
const PLAYING = [
  playing("s:1", "Dark", {
    id: id(20),
    kind: "episode",
    episode: "S01E02",
    subtitle: "Lies",
    stream: STREAM,
  }),
  playing("s:2", "Heat", { stream: HOME, state: "paused", user_id: null, member: null, account: "42" }),
];

const play = (n: number, title: string, more: Record<string, unknown> = {}) => ({
  id: id(40 + n),
  object_id: id(20),
  work_id: id(20),
  kind: "movie",
  title,
  parent_title: null,
  episode: null,
  year: 1995,
  user_id: SAM,
  member: "Sam",
  account: null,
  started_at: ago(n * 5),
  stopped_at: ago(n * 5 - 2),
  watched_s: 5400,
  duration_s: 10200,
  progress: 0.53,
  device: "Living room TV",
  platform: "Android",
  stream: "transcode",
  quality: "1080p",
  service: "Plex",
  ...more,
});
const PLAYS = [
  play(1, "Heat"),
  play(2, "Lies", { kind: "episode", parent_title: "Dark", episode: "S01E02", progress: 1 }),
  play(3, "Elsewhere", { user_id: null, member: null, account: "42", work_id: null, object_id: null }),
];

const days = Array.from({ length: 14 }, (_, n) => ago((13 - n) * 24).slice(0, 10));
const progress = (user: string, name: string, base: number) => ({
  user_id: user,
  name,
  balance: base * 40,
  gained: base * 14,
  days: days.map((day, n) => ({ day, amounts: { media: base + n * 3, quests: base / 2 } })),
  points: days.map((day, n) => ({ day, total: base * (20 + n) })),
  sources: [
    { source: "media", amount: base * 10 },
    { source: "quests", amount: base * 4 },
  ],
});

async function routes(page: Page, sent: string[]) {
  const serve = (glob: string, body: unknown) => page.route(glob, (route) => route.fulfill(json(body)));
  const act = (glob: string, name: string) =>
    page.route(glob, (route) => {
      sent.push(`${name} ${route.request().postData() ?? ""}`.trim());
      return route.fulfill({ status: 204 });
    });
  await serve("**/api/v1/me/permissions", { permissions: PERMISSIONS, roles: ["admin"] });
  await serve("**/api/v1/admin/presence", PRESENCE);
  await serve("**/api/v1/admin/media/playing", PLAYING);
  await serve("**/api/v1/admin/media/last-plays", [
    play(1, "Heat"),
    play(2, "Lies", {
      kind: "episode",
      parent_title: "Dark",
      episode: "S01E02",
      user_id: ALEX,
      member: "Alexandre-Emmanuel",
    }),
  ]);
  await act("**/api/v1/admin/media/playing/stop", "stop");
  await act("**/api/v1/admin/notifications/members/*/notice", "message");
  await serve("**/api/v1/admin/gamification/streaks**", [
    {
      user_id: ALEX,
      name: "Alexandre-Emmanuel",
      enabled: true,
      days: 12,
      best: 30,
      today: true,
      freezes: 1,
      multiplier: 1.2,
      last_day: null,
      profile_of: null,
      next: { days: 30, multiplier: 1.5 },
      recent: [],
      tiers: [{ days: 7, multiplier: 1.2 }],
    },
  ]);
  await serve("**/api/v1/admin/gamification/members?**", {
    value: "xp",
    members: [progress(ALEX, "Alexandre-Emmanuel", 60), progress(SAM, "Sam", 40)],
  });
  const climber = (user: string, name: string, level: number, length: number, pace: number) => ({
    user_id: user,
    name,
    since: ago(length * 24).slice(0, 10),
    days: length,
    xp: pace * length,
    level,
    points: Array.from({ length: length + 1 }, (_, day) => ({ day, xp: pace * day })),
  });
  await serve("**/api/v1/admin/gamification/climb", {
    base: 100,
    exponent: 1.5,
    rate_median: 60,
    rate_high: 140,
    members: [climber(ALEX, "Alexandre-Emmanuel", 18, 80, 95), climber(SAM, "Sam", 7, 40, 40)],
  });
  await serve("**/api/v1/admin/media/under-way", [
    {
      id: id(20),
      user_id: SAM,
      member: "Sam",
      title: "Dark",
      kind: "series",
      subtitle: "Lies",
      episode: "S01E02",
      progress: 1,
      plays: 2,
      at: ago(4),
      image_id: null,
      poster_ref: null,
    },
  ]);
  await serve("**/api/v1/admin/media/requests?**", {
    items: [
      {
        id: id(60),
        object_id: null,
        title: "A film with quite a long title, as they come",
        kind: "movie",
        state: "pending",
        requested_at: ago(6),
        seasons: null,
        is4k: true,
        requester: { id: SAM, name: "Sam" },
        decidable: true,
        decision: null,
        image_id: null,
      },
    ],
  });
  await page.route("**/api/v1/admin/media/requests/*/approve", (route) => {
    sent.push("approve");
    return route.fulfill(json({ state: "approved" }));
  });
  await page.route("**/api/v1/support/tickets?**", (route) =>
    route.fulfill(
      json({
        items: route.request().url().includes("state=open")
          ? [
              {
                id: id(70),
                number: 7,
                reference: "T-7",
                title: "No subtitles on episode 3",
                type_key: "media",
                state: "open",
                priority: "high",
                requester_id: SAM,
                requester_name: "Sam",
                assignee_id: null,
                assignee_name: null,
                service_id: null,
                incident_id: null,
                created_at: ago(20),
                updated_at: ago(2),
              },
            ]
          : [],
        next_cursor: null,
      }),
    ),
  );
  await serve("**/api/v1/support/feedback**", [
    {
      id: id(80),
      form_key: "general",
      form_version: 1,
      form_label: "General feedback",
      kind: "general",
      status: "new",
      payload: { rating: 4, message: "The app is lovely, the search could be faster." },
      submitter_id: SAM,
      submitter_name: "Sam",
      created_at: ago(30),
      reply: null,
      replied_at: null,
      rewards: [],
    },
  ]);
  await serve("**/api/v1/admin/support/forms", []);
  await serve("**/api/v1/media/discovery/new**", {
    shelf: "new",
    next_action: null,
    items: ["Alien", "Dark", "Arrival"].map((title, n) => ({
      id: id(20 + n),
      kind: n === 1 ? "series" : "movie",
      title,
      year: 2016,
      available: true,
      image_id: null,
      at: ago(8 + n),
      episode: n === 1 ? "S03E01" : null,
      requested: false,
      locked: false,
      kept: false,
      age: null,
    })),
  });
  await serve("**/api/v1/admin/ai/dashboard**", {
    days: 30,
    totals: {
      questions: 120,
      members: 5,
      answered: 114,
      errors: 2,
      unanswered: 4,
      sourced: 90,
      nudged: 3,
      latency_median_ms: 4200,
      latency_p90_ms: 9000,
      tokens_per_answer: 800,
      rated_up: 9,
      rated_down: 1,
    },
    errors: [],
    models: [],
    per_day: days.map((day, n) => ({ day, questions: 4 + n, members: 2, errors: n % 5 ? 0 : 1 })),
    hours_utc: Array(24).fill(2),
    members: [],
    tools: [],
    rated_down: [],
  });
  await serve("**/api/v1/announcements/banners", [
    {
      id: id(90),
      title: "Maintenance on Sunday",
      body: "The portal closes an hour.",
      link: null,
      tone: "warning",
      banner_until: null,
      dismissible: true,
      created_at: ago(10),
    },
  ]);
  await serve("**/api/v1/admin/news/articles", [
    {
      id: id(95),
      slug: "christmas",
      title: "The Christmas programme",
      status: "published",
      category_id: null,
      body_md: "",
      summary: "",
      audience: {},
      published_at: ago(26),
      publish_at: null,
      featured_from: null,
      featured_until: null,
      feature_priority: 0,
      reads: 14,
      edition_id: null,
      emailed_at: null,
      notify_on_publish: false,
      email_on_publish: false,
      publish_seq: 1,
    },
  ]);
  await page.route("**/api/v1/admin/media/plays**", (route) => {
    const url = new URL(route.request().url());
    sent.push(`plays${url.search}`);
    if (/plays\/[0-9a-f-]+$/.test(url.pathname))
      return route.fulfill(json({ ...PLAYS[0], others: [play(9, "Heat", { member: "Zoé", user_id: ZOE })] }));
    return route.fulfill(
      json({
        items: PLAYS,
        totals: { plays: 3, seconds: 16200, titles: 3, members: 1 },
        next_cursor: "next",
      }),
    );
  });
  await serve("**/api/v1/admin/media/plays/streams?**", [
    { ...STREAM, play_id: id(41) },
    { ...HOME, play_id: id(42) },
  ]);
}

for (const width of WIDTHS) {
  test(`the dashboard at ${width} px`, async ({ page }) => {
    test.setTimeout(90_000);
    const sent: string[] = [];
    await openAdmin(page, width, "/admin/board", (p) => routes(p, sent));
    const figures = page.getByRole("list", { name: "Right now" });
    await expect(figures.getByRole("link", { name: /Members online\s*1/ })).toBeVisible({ timeout: 20_000 });
    await expect(figures.getByRole("link", { name: /Playing now\s*2/ })).toBeVisible();
    for (const block of [
      "Playing now",
      "Members",
      "Progress since the start",
      "Requests under way",
      "Open tickets",
      "Feedback to handle",
      "In the middle of",
      "Latest additions",
      "Assistant",
      "Latest news",
    ])
      await expect(page.getByRole("heading", { name: block, exact: true })).toBeVisible();
    await expectCleanList(page, "/admin/board", "board", width);

    // one member's climb: the levels reached marked on the way, where they stand against the computed pace
    const climb = page.getByRole("list", { name: /against the computed progression/ });
    await climb.getByRole("button", { name: /Alexandre-Emmanuel.*levels ahead/ }).click();
    await expect(climb.getByRole("button", { pressed: true })).toHaveCount(1);
    await expect(page.locator("#board-climb svg text").getByText("18", { exact: true })).toBeVisible();

    if (SHOTS) await page.getByRole("heading", { name: "Progress since the start" }).scrollIntoViewIfNeeded();
    if (SHOTS) await page.locator("#board-climb").screenshot({ path: `${SHOTS}/climb-${width}.png` });

    // a quick action, on the spot: what it did is said
    await page.getByRole("button", { name: /^Approve: A film/ }).click();
    await expect(page.getByRole("status").getByText(/was approved/)).toBeVisible();
    await page.getByRole("button", { name: "Stop the play: Dark" }).click();
    const dialog = page.getByRole("dialog", { name: "Stop “Dark”?" });
    await dialog.getByLabel(/Message shown/).fill("Maintenance");
    await dialog.getByRole("button", { name: "Stop the play" }).click();
    await expect(page.getByText("“Dark” was stopped.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop the play: Dark" })).toHaveCount(0);
    await page.getByRole("button", { name: "Send a message: Sam" }).first().click();
    const message = page.getByRole("dialog", { name: "Message to Sam" });
    await message.getByLabel("Subject").fill("Your film is here");
    await message.getByRole("button", { name: "Send" }).click();
    await expect(page.getByText("Message sent to Sam.")).toBeVisible();
    expect(sent.filter((s) => !s.startsWith("plays"))).toEqual([
      "approve",
      'stop {"key":"s:1","reason":"Maintenance"}',
      'message {"title":"Your film is here","body":""}',
    ]);
  });

  test(`the play history at ${width} px`, async ({ page }) => {
    test.setTimeout(60_000);
    const sent: string[] = [];
    await openAdmin(page, width, "/admin/board?tab=history", (p) => routes(p, sent));
    const table = page.getByRole("table", { name: "Every play" });
    await expect(table.getByText("S01E02 · Lies")).toBeVisible({ timeout: 20_000 }); // a cold server
    await table.getByRole("button", { name: "Details: Heat" }).click();
    // how it was streamed (issue 679): on the line, and in full once unfolded
    await expect(table.getByText("1080p H.264 · 8.2 Mb/s").first()).toBeVisible();
    await expect(table.getByText("4K HEVC Dolby Vision → 1080p H.264")).toBeVisible();
    await expect(table.getByText("Other plays of this title")).toBeVisible();
    await expect(table.getByText("Zoé")).toBeVisible();
    await expectCleanList(page, "/admin/board?tab=history", "board-history", width);

    await page.getByRole("combobox", { name: "Member" }).selectOption({ label: "Sam" });
    await expect(page).toHaveURL(new RegExp(`member=${SAM}`));
    await expect.poll(() => sent.some((s) => s.includes(`user_id=${SAM}`))).toBe(true);
    await page.getByRole("button", { name: "Show more" }).click();
    await expect.poll(() => sent.some((s) => s.includes("cursor=next"))).toBe(true);
  });
}

// the phone app shows the same pages (issue 640): a member, a play is a short line there
test("the dashboard and the history in the phone app", async ({ page }) => {
  test.setTimeout(90_000);
  const sent: string[] = [];
  await openAdmin(page, 393, "/app/admin/board", async (p) => {
    await p.setViewportSize({ width: 393, height: Number(process.env.TALL ?? 900) });
    await routes(p, sent);
    await p.route("**/api/v1/media/apps", (route) => route.fulfill(json({ enabled: true })));
  });
  const sam = page.locator(".board-members > li").filter({ hasText: "3 hours ago" });
  await expect(sam).toBeVisible({ timeout: 20_000 });
  expect((await sam.boundingBox())?.height).toBeLessThan(90);
  await expect(sam).toContainText("PlayingDark S01E02"); // now, rather than what they played last
  const alex = page.locator(".board-members > li").filter({ hasText: "Alexandre-Emmanuel" }).first();
  await expect(alex).toContainText("Online");
  await expect(alex).toContainText(/Dark S01E02.*10 hours ago/);
  await expect(page.locator(".board-members > li").filter({ hasText: "Zoé" })).toContainText("No play yet");
  await expect(page.locator(".board-members .streak-meter")).toBeVisible(); // the streak and its bar
  // issue 679: in short…
  await expect(page.locator("#board-playing").getByText("1080p · 8.2 Mb/s").first()).toBeVisible();
  await expect(page.getByText("9.6 Mb/s set aside")).toHaveCount(0);
  if (SHOTS) await page.locator("#board-playing").screenshot({ path: `${SHOTS}/app-playing-short.png` });
  await page.getByRole("button", { name: /^Details: Dark/ }).click(); // … and in full
  await expect(page.getByText("9.6 Mb/s set aside")).toBeVisible();
  await expect(page.getByText("4K HEVC Dolby Vision → 1080p H.264")).toBeVisible();
  if (SHOTS) await page.locator("#board-playing").screenshot({ path: `${SHOTS}/app-playing.png` });
  await expectCleanList(page, "/app/admin/board", "app-board", 393);
  await page.goto("/app/admin/board?tab=history");
  const heat = page.getByRole("row").filter({ hasText: "Heat" }).first();
  await expect(heat).toBeVisible({ timeout: 20_000 });
  await expect(heat.getByText("Transcoding · GPU")).toBeVisible();
  expect((await heat.boundingBox())?.height).toBeLessThan(150);
  await heat.click({ position: { x: 60, y: 12 } }); // anywhere on the line
  await expect(page.getByText("4K HEVC Dolby Vision → 1080p H.264")).toBeVisible();
  await expectCleanList(page, "/app/admin/board?tab=history", "app-history", 393);
});
