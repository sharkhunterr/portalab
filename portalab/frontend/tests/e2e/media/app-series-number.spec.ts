import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 624 — which one to read first: each title of the series numbered on its poster, and the title's own
// number beside the series' name in its facts.

const TITLE = {
  id: "m-2",
  kind: "audiobook",
  title: "Alien III",
  year: 2019,
  available: true,
  fields: {},
  sources: [],
  parent_id: null,
};
const card = (id: string, title: string, position: number | null) => ({
  id,
  kind: "audiobook",
  title,
  year: 2018,
  available: true,
  image_id: null,
  position,
});
const SERIES = {
  ref: "series:ALIEN, Audible Original",
  source: "series",
  name: "ALIEN, Audible Original",
  poster: null,
  items: [
    card("m-1", "Alien: Out of the Shadows", 1),
    card("m-3", "Alien: River of Pain", 2),
    card("m-2", "Alien III", 3),
  ],
  parts: [],
  askable: false,
};

for (const width of [360, 393]) {
  test(`a series numbered on the title page at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 852 });
    await stubTourPortal(page);
    await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
    await page.route(/\/api\/v1\/media\/m-2(\?.*)?$/, (route) => route.fulfill({ json: TITLE }));
    await page.route(/\/api\/v1\/media\/m-2\/collection(\?.*)?$/, (route) => route.fulfill({ json: SERIES }));
    await page.route(/\/api\/v1\/media\/m-2\/sections\/info(\?.*)?$/, (route) =>
      route.fulfill({ json: { name: "info", data: { series: "ALIEN, Audible Original" } } }),
    );
    await signIn(page);
    await page.route("**/api/v1/me/permissions", (route) =>
      route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
    );
    await page.goto("/app/title/m-2");
    const row = page.getByRole("region", { name: "ALIEN, Audible Original" });
    await expect(row.getByText("Volume 1")).toBeAttached({ timeout: 20000 });
    await expect(row.locator(".mc-card__place [aria-hidden]")).toHaveText(["1", "2"]);
    await expect(page.getByText("ALIEN, Audible Original · Volume 3")).toBeVisible();
    await expectNoOverflow(page, `app-series-number@${width}`);
    if (process.env.SHOT_DIR) {
      await row.scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/series-number-${width}.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".mc-card__place").analyze();
    expect(axe.violations).toEqual([]);
  });
}
