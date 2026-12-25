import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 667 — a title's trailer behind its page in the phone app: the member's switch, the same on every title's
// page. YouTube's player is played by a page of the test's, which tells it plays.

const TITLE = {
  id: "s-1",
  kind: "movie",
  title: "The Castle",
  year: 2026,
  available: true,
  image_id: null,
  status: "active",
  parent_id: null,
  position: null,
  overview: "A castle.",
  genres: ["Fantasy"],
  ids: {},
  fields: {},
  sources: [],
  sections: [],
};
const PLAYER = `<!doctype html><title>player</title><body style="margin:0;background:#e8e4da">
<script>setInterval(() => parent.postMessage(JSON.stringify({event:"infoDelivery",
info:{playerState:1,currentTime:performance.now()/1000,duration:120}}), "*"), 200)</script>`;

const SETTING = "media.apps.backgroundTrailers";

async function open(page: Page, trailers: boolean) {
  const asked: string[] = [];
  let chosen = trailers;
  await stubTourPortal(page);
  await page.route("https://www.youtube-nocookie.com/**", (route) => {
    asked.push(route.request().url());
    return route.fulfill({ contentType: "text/html", body: PLAYER });
  });
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route(/\/api\/v1\/media\/s-1(\?.*)?$/, (route) => route.fulfill({ json: TITLE }));
  await page.route(/\/api\/v1\/media\/s-1\/extras$/, (route) =>
    route.fulfill({
      json: {
        images: [],
        videos: [{ index: 0, site: "youtube", youtube: "aaaaaaaaaaa", kind: "trailer", name: "Trailer" }],
        background: [{ youtube: "aaaaaaaaaaa" }],
      },
    }),
  );
  await page.route(/\/api\/v1\/media\/s-1\/sections\/\w+(\?.*)?$/, (route) =>
    route.fulfill({ json: { name: "other", state: "no-data", data: {} } }),
  );
  await signIn(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill({ json: { permissions: ["media.read"], roles: [] } }),
  );
  await page.route("**/api/v1/me/preferences", (route) => {
    if (route.request().method() === "PUT") chosen = route.request().postDataJSON()[SETTING] ?? chosen;
    return route.fulfill({ json: { preferences: [{ key: SETTING, value: chosen }] } });
  });
  await page.goto("/app/title/s-1");
  await expect(page.locator("#mc-title-name")).toBeVisible({ timeout: 20000 });
  return asked;
}

for (const width of [360, 393])
  test(`the trailer behind the title, turned off for good at ${width}px`, async ({ page }) => {
    test.slow(); // the page, its delay, the fade, then a reload
    await page.setViewportSize({ width, height: 780 });
    await open(page, true);
    const toggle = page.getByRole("switch", { name: "Trailer in the background" });
    await expect(toggle).toBeChecked();
    await expect(page.locator(".mc-trailer[data-live]")).toBeAttached({ timeout: 15000 });
    await expect(page.getByRole("button", { name: "Turn the trailer's sound on" })).toBeVisible();
    await expectNoOverflow(page, `app-trailer@${width}`);
    await page.waitForTimeout(1400); // faded in
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/trailer-${width}.png` });
    const axe = await new AxeBuilder({ page }).include(".mc-title").analyze();
    expect(axe.violations).toEqual([]);
    await toggle.click();
    await expect(page.locator(".mc-trailer")).toHaveCount(0);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/trailer-${width}-off.png` });
    await page.reload();
    await expect(toggle).not.toBeChecked({ timeout: 20000 });
    await expect(page.locator(".mc-trailer")).toHaveCount(0);
  });

test("nothing is asked of YouTube until the member turns it on", async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  const asked = await open(page, false);
  const toggle = page.getByRole("switch", { name: "Trailer in the background" });
  await expect(toggle).not.toBeChecked();
  await page.waitForTimeout(3000);
  expect(asked).toEqual([]);
  await toggle.click();
  await expect(toggle).toBeChecked();
  await expect.poll(() => asked.length).toBeGreaterThan(0);
});
