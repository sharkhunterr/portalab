import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — Mediacards in the phone app: where the collection stands, the sealed boosters on a rail (the shop's
// wrappers) opened on the boosters' very stage, the sets as posters, a set's binder and a card's versions — all
// within a phone's width.

const HUES = ["#7a3b2e", "#2e5a7a", "#5a7a2e", "#6b2e7a", "#7a6b2e", "#2e7a6b"];
const picture = (id: string, w = 300, h = 450) => {
  const hue = HUES[id.length % HUES.length] ?? "#444";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${hue}"/><circle cx="${w / 2}" cy="${h / 2.6}" r="${w / 4}" fill="#d9b99b"/></svg>`;
};

const RARITIES = ["common", "common", "rare", "common", "epic", "rare", "common", "legendary"] as const;
const KINDS = ["title", "cast", "cast", "director", "cast", "writer", "cast", "composer"] as const;
const card = (n: number, owned: Record<string, number>) => ({
  id: `c-${n}`,
  set: "s-1",
  set_code: "NST",
  set_name: "The Last Starship",
  set_size: 16,
  set_kind: "movie",
  set_family: "sf",
  set_genre: "sf",
  set_poster: `/poster-s1.jpg`,
  set_backdrop: `/backdrop-s1.jpg`,
  year: 2019,
  number: n,
  kind: KINDS[n % KINDS.length],
  person: n % 8 ? `person-${n}` : null,
  name: n % 8 ? `Crew member ${n}` : "The Last Starship",
  role: n % 8 ? `Character ${n}` : null,
  flavor: null,
  art: `/art-${n}.jpg`,
  alt_art: null,
  rarity: RARITIES[n % RARITIES.length],
  retired: false,
  owned,
});
const CARDS = Array.from({ length: 16 }, (_, n) =>
  card(n + 1, n % 3 === 0 ? {} : n % 4 === 0 ? { normal: 2, foil: 1 } : { normal: 1 }),
);
const SET = {
  key: "s-1",
  code: "NST",
  name: "The Last Starship",
  kind: "movie",
  year: 2019,
  poster: "/poster-s1.jpg",
  saga: null,
  size: 16,
  owned: CARDS.filter((c) => Object.keys(c.owned).length).length,
  present: true,
  cards: CARDS,
};
const SETS = {
  total: 6,
  items: [
    { ...SET, cards: undefined, present: undefined },
    ...["Harbour Lights", "Dunes", "Kaiju Bay", "Moonfall", "Dust"].map((name, i) => ({
      key: `s-${i + 2}`,
      code: `S${i + 2}X`,
      name,
      kind: i % 2 ? "series" : "movie",
      year: 2000 + i,
      poster: `/poster-${i}.jpg`,
      saga: null,
      size: 12 + i,
      owned: i === 2 ? 14 : i * 3,
    })),
  ],
};
const pack = (id: string, set: string, name: string) => ({
  id,
  source: "watched",
  set,
  set_name: name,
  look: {
    kind: "movie",
    code: "NST",
    year: 2019,
    family: "sf",
    edition: null,
    poster: `/poster-${set}.jpg`,
    backdrop: `/backdrop-${set}.jpg`,
    logos: {},
    season: null,
  },
  given_at: "2026-12-01T10:00:00Z",
  opened_at: null,
  cards: [],
  count: 5,
});
const PACKS = [
  pack("p-1", "s-1", "The Last Starship"),
  pack("p-2", "s-1", "The Last Starship"),
  pack("p-3", "s-2", "Harbour Lights"),
  pack("p-4", "s-4", "Kaiju Bay"),
];

async function open(page: Page, width: number, at = "/app/play/cards") {
  await page.setViewportSize({ width, height: 1400 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route(/\/api\/v1\/media\/(images|metadata-images|artwork-images)/, (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: picture(route.request().url()) }),
  );
  await page.route(/\/api\/v1\/me\/cards(\?.*)?$/, (route) =>
    route.fulfill({ json: { unique: 37, copies: 52, sets_started: 4, cards: 412, sets: 31, unopened: 4 } }),
  );
  await page.route(/\/api\/v1\/me\/cards\/packs(\?.*)?$/, (route) => route.fulfill({ json: PACKS }));
  await page.route("**/api/v1/me/cards/packs/p-1/open", (route) =>
    route.fulfill({
      json: {
        ...PACKS[0],
        opened_at: "2026-12-13T10:00:00Z",
        cards: CARDS.slice(0, 5).map((c, i) => ({ ...c, new: i % 2 === 0, variant: "normal" })),
      },
    }),
  );
  await page.route("**/api/v1/cards/sets?**", (route) => route.fulfill({ json: SETS }));
  await page.route("**/api/v1/cards/sets/s-1", (route) => route.fulfill({ json: SET }));
  await page.route("**/api/v1/cards/pool?**", (route) =>
    route.fulfill({ json: { total: 7, countries: [], items: CARDS.slice(0, 7) } }),
  );
  await signIn(page);
  await page.goto(at);
}

for (const width of [360, 393]) {
  test(`my cards at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(page.getByRole("region", { name: "My collection" })).toBeVisible();
    // the boosters the shop shows: the two alike in one pile
    const rail = page.getByRole("region", { name: "4 packs to open" });
    await expect(rail.locator(".booster-pack")).toHaveCount(3);
    const sets = page.getByRole("region", { name: "Sets" });
    await expect(sets.getByRole("listitem")).toHaveCount(6);
    // the sets take the whole width, their title on the left as every section's (short names too)
    const box = await sets.boundingBox();
    expect(box?.x).toBe(0);
    expect(box?.width).toBe(width);
    // its chips start where its posters do
    const chip = await sets.getByRole("button", { name: "My sets" }).boundingBox();
    const poster = await sets.getByRole("listitem").first().boundingBox();
    expect(Math.abs((chip?.x ?? 0) - (poster?.x ?? 0))).toBeLessThan(2);
    await page.getByRole("button", { name: "All sets" }).click();
    await expect(sets.getByRole("listitem")).toHaveCount(6);
    await expectNoOverflow(page, `app-cards@${width}`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/cards-${width}.png` });
    const axe = await new AxeBuilder({ page })
      .include(".mc-mcards-hero")
      .include(".mc-mcards-packs")
      .include(".mc-mcards-sets")
      .analyze();
    expect(axe.violations).toEqual([]);
  });
}

for (const width of [360, 393]) {
  test(`searching the cards at ${width}px`, async ({ page }) => {
    await open(page, width);
    await page.getByRole("searchbox", { name: "Search the cards" }).fill("star");
    await expect(page.getByRole("region", { name: "Cards (7)" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Sets (6)" })).toBeVisible();
    await expect(page.locator(".booster-pack")).toHaveCount(0);
    await expectNoOverflow(page, `app-cards-search@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/cards-search-${width}.png` });
    await page.getByRole("region", { name: "Cards (7)" }).getByRole("button").first().click();
    await expect(page.getByRole("dialog")).toBeVisible();
  });
}

test("a booster opens on the boosters' stage", async ({ page }) => {
  await open(page, 393);
  await page.getByRole("button", { name: /^Open — The Last Starship/ }).click();
  const stage = page.getByRole("dialog", { name: "Opening the The Last Starship" });
  await expect(stage).toBeVisible();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/cards-stage.png` });
  const opened = page.waitForRequest("**/api/v1/me/cards/packs/p-1/open");
  // the pack floats on the stage: never still
  await stage.getByRole("button", { name: "Open the The Last Starship" }).click({ force: true });
  await opened;
  await expect(stage.locator(".booster-card")).toHaveCount(5, { timeout: 10000 });
  if (process.env.SHOT_DIR) {
    await page.waitForTimeout(2500);
    await page.screenshot({ path: `${process.env.SHOT_DIR}/cards-stage-open.png` });
  }
});

for (const width of [360, 393]) {
  test(`a set's binder at ${width}px`, async ({ page }) => {
    await open(page, width, "/app/play/cards/sets/s-1");
    await expect(page.getByRole("heading", { level: 1, name: "The Last Starship" })).toBeVisible();
    await expect(page.locator(".mc-mcards-binder__grid > li")).toHaveCount(16);
    await expectNoOverflow(page, `app-card-set@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/card-set-${width}.png` });
    await page.getByRole("button", { name: "Missing", exact: true }).click();
    await expect(page.locator(".mc-mcards-binder__grid > li")).toHaveCount(6);
    await page.getByRole("button", { name: "All", exact: true }).click();
    await page.locator(".mc-mcards-binder__grid button").nth(1).click();
    const sheet = page.getByRole("dialog", { name: "Crew member 2" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("button", { pressed: true })).toHaveCount(1);
    if (process.env.SHOT_DIR) {
      await page.waitForTimeout(2000); // the sheet slides up
      await page.screenshot({ path: `${process.env.SHOT_DIR}/card-sheet-${width}.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".mc-mcards-set-page").analyze();
    expect(axe.violations).toEqual([]);
  });
}
