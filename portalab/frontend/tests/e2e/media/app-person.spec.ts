import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — a person's page in the phone app: portrait, roles, birth, figures, their biography, what they are
// known for, their titles in the library and their whole filmography — within a phone's width, readable, a title
// the library lacks opening the sheet to ask for it.

const HUES = ["#7a3b2e", "#2e5a7a", "#5a7a2e", "#6b2e7a", "#7a6b2e", "#2e7a6b"];
const picture = (id: string, w = 200, h = 300) => {
  const hue = HUES[id.length % HUES.length] ?? "#444";
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}" fill="${hue}"/><circle cx="${w / 2}" cy="${h / 2.6}" r="${w / 4}" fill="#d9b99b"/></svg>`;
};
const credit = (n: number, over: Record<string, unknown> = {}) => ({
  tmdb_id: String(n),
  kind: n % 4 ? "movie" : "series",
  title: `Title number ${n}`,
  year: 2024 - n,
  role: n % 5 ? `Character ${n}` : null,
  department: n % 5 ? "cast" : "directing",
  poster: `/poster${n}.jpg`,
  image_id: null,
  rating: 7,
  votes: 1000 - n,
  status: n % 3 === 0 ? "available" : n % 7 === 0 ? "requested" : "missing",
  object_id: n % 3 === 0 ? `m-${n}` : null,
  route: n % 3 === 0 ? `/media/m-${n}` : `/media/discover/movie/${n}`,
  ...over,
});
const FILMS = Array.from({ length: 42 }, (_, n) => credit(n + 1));
const PERSON = {
  name: "Camille Laurent-Fontaine",
  portrait: "/api/v1/media/person/portrait?service=00000000-0000-0000-0000-000000000000&ref=face.jpg",
  sources: ["TMDB", "Jellyfin"],
  roles: ["cast", "director", "writer"],
  titles: 14,
  credits: [
    {
      role: "cast",
      items: Array.from({ length: 8 }, (_, n) => ({
        id: `c${n}`,
        kind: "movie",
        title: `Library film ${n}`,
        year: 2000 + n,
        available: true,
        image_id: `p${n}`,
      })),
    },
  ],
  profile: {
    biography:
      "Camille Laurent-Fontaine is an actor, director and writer whose career spans three decades of cinema and television. " +
      "Born in a small coastal town, they studied drama before their first leading role brought them wide acclaim. ".repeat(
        4,
      ),
    birthday: "1971-03-14",
    deathday: null,
    place_of_birth: "Saint-Malo, Ille-et-Vilaine, France",
    known_for: "Acting",
    popularity: 30,
    also_known_as: [],
    imdb: null,
  },
  known_for: FILMS.slice(0, 10),
  filmography: FILMS,
  counts: { available: 14, missing: 22, requested: 6 },
  askable: true,
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read", "media.request"], roles: [] } }),
  );
  await page.route("**/api/v1/media/person?**", (route) => route.fulfill({ json: PERSON }));
  await page.route("**/api/v1/media/person/portrait**", (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: picture("face", 400, 600) }),
  );
  await page.route(/\/api\/v1\/media\/(images|metadata-images)/, (route) =>
    route.fulfill({ contentType: "image/svg+xml", body: picture(route.request().url()) }),
  );
  await page.route("**/api/v1/me/media/follows", (route) => route.fulfill({ json: { items: [] } }));
  await signIn(page);
  await page.goto(`/app/person/${encodeURIComponent(PERSON.name)}`);
}

for (const width of [360, 393]) {
  test(`a person's page at ${width}px`, async ({ page }) => {
    await open(page, width);
    await expect(page.getByRole("heading", { level: 1, name: PERSON.name })).toBeVisible();
    await expect(page.getByRole("region", { name: "Known for" })).toBeVisible();
    await expectNoOverflow(page, `app-person@${width}`);
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/person-${width}.png` });
    const films = page.getByRole("region", { name: "Filmography" });
    await films.scrollIntoViewIfNeeded();
    await expect(films.getByRole("listitem")).toHaveCount(30);
    await films.getByRole("button", { name: /See all 42 titles/ }).click();
    await expect(films.getByRole("listitem")).toHaveCount(42);
    if (process.env.SHOT_DIR)
      await films.screenshot({ path: `${process.env.SHOT_DIR}/person-films-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-who").analyze();
    expect(axe.violations).toEqual([]);
  });
}

test("a title the library lacks opens the sheet to ask for it", async ({ page }) => {
  await open(page, 393);
  const known = page.getByRole("region", { name: "Known for" });
  await known.getByRole("button", { name: /Title number 1\b/ }).click();
  await expect(page.getByRole("dialog", { name: "Title number 1" })).toBeVisible();
});
