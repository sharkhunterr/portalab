import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 663 — « Featured »: the live TV as a row of small cards leading to the TV guide, the radio under it; the
// guide as a screen of the app. Nothing wider than a small phone, nothing axe finds wrong.

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const picture = (hue: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="hsl(${hue} 45% 35%)"/></svg>`;
const NAMES = ["Kids TV", "Top Sortie", "Ciné Aventure et Fantastique", "Séries", "RetroToon"];
const channels = NAMES.map((name, n) => ({
  key: `C${n}`,
  number: String(n + 1),
  name,
  logo: `logo${n}`,
  airings: [-25, 65, 95, 190].map((from, i, all) => ({
    title: ["Cigognes et compagnie", "Cube", "La La Land", "Prêt à tout"][(i + n) % 4],
    begins_at: at(from),
    ends_at: at(all[i + 1] ?? 300),
    kind: "movie",
    series: null,
    label: null,
    summary: "Un livreur de colis reçoit une commande inattendue.",
    year: 2016,
    rating: "PG",
    image: `art${n}${i}`,
  })),
}));

async function open(page: Page, path: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/media/live", (route) =>
    route.fulfill({ json: { enabled: true, reason: null, qualities: ["original"], channels } }),
  );
  await page.route("**/api/v1/media/live/image?*", (route) =>
    route.fulfill({
      contentType: "image/svg+xml",
      body: picture((new URL(route.request().url()).searchParams.get("ref") ?? "").charCodeAt(3) * 47),
    }),
  );
  await page.route("**/api/v1/media/radio", (route) =>
    route.fulfill({
      json: {
        available: true,
        station: "Retro Rock",
        on_air: true,
        current: { title: "Shock Me", artist: "Kiss" },
        upcoming: [],
        recent: [],
      },
    }),
  );
  await signIn(page);
  await page.goto(path);
}

async function checked(page: Page, name: string, scope: string) {
  await expectNoOverflow(page, name);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` });
  const axe = await new AxeBuilder({ page })
    .include(scope)
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the live TV row and the radio on « Featured », then the TV guide", async ({ page }) => {
  await open(page, "/app/media");
  await page.getByRole("button", { name: "Films" }).click({ timeout: 20000 });
  const row = page.getByRole("region", { name: "Live TV" });
  await expect(row).toBeVisible({ timeout: 20000 });
  await row.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(page.getByRole("region", { name: "Live radio" })).toBeVisible();
  // small cards: two whole ones on a phone's width
  const second = await row.locator(".live-card").nth(1).boundingBox();
  expect((second?.x ?? 999) + (second?.width ?? 0)).toBeLessThan(390);
  await checked(page, "app-live-row", ".mc-live");

  await row.getByRole("button", { name: "TV guide" }).click();
  await expect(page).toHaveURL(/\/app\/live$/);
  await expect(page.getByRole("button", { name: /Watch.*Kids TV/ })).toBeVisible();
  await checked(page, "app-live-guide", ".mc-guidetv");
  // to the grid's end, the channels stay at its side
  await page.locator(".epg").evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  const channel = page.getByRole("button", { name: /Watch.*Kids TV/ });
  await expect.poll(async () => Math.round((await channel.boundingBox())?.x ?? -999)).toBe(0);
  await page.locator(".epg").evaluate((el) => el.scrollTo({ left: 0 }));
  await page.locator(".epg__airing").first().click();
  await expect(page.getByRole("dialog", { name: "Cigognes et compagnie" })).toBeVisible();
  await page.waitForTimeout(500);
  await checked(page, "app-live-airing", ".mc-bsheet__panel");
});
