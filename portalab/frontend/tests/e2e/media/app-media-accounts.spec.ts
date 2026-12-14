import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — « Linked accounts » inside the app: the portal's page dressed like the app (glass groups, the
// rows' actions on their line, the app's chips), within a phone's width.

const now = new Date().toISOString();
const SERVICES = {
  items: [
    { id: "s-plex", name: "Plex", connector: "plex" },
    { id: "s-jelly", name: "Jellyfin", connector: "jellyfin" },
    { id: "s-abs", name: "Audiobookshelf", connector: "audiobookshelf" },
  ],
};
const LINKS = [
  {
    id: "l-1",
    service_id: "s-plex",
    external_user_id: "42",
    username: "jeremie",
    verified: true,
    confirmation: "sign_in",
    created_at: now,
  },
  {
    id: "l-2",
    service_id: "s-jelly",
    external_user_id: "jeremie.d",
    username: null,
    verified: false,
    confirmation: "proof",
    created_at: now,
  },
];
const LIBRARY = [
  {
    service_id: "s-grim",
    service_name: "Grimmory",
    state: "none",
    required: true,
    service_account: false,
    linked_account: null,
    linked_username: null,
    username: null,
  },
];
const RETRO = [
  {
    service_id: "s-romm",
    service_name: "RomM",
    state: "linked",
    required: false,
    interval: 5,
    username: "jeremie",
    expires_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  },
];

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/services/health", (route) => route.fulfill({ json: SERVICES }));
  await page.route("**/api/v1/me/media/links", (route) => route.fulfill({ json: LINKS }));
  await page.route("**/api/v1/media/library-access", (route) => route.fulfill({ json: LIBRARY }));
  await page.route("**/api/v1/retro/accounts", (route) => route.fulfill({ json: RETRO }));
  await signIn(page);
  await page.goto("/app/me/settings/media-accounts");
}

for (const width of [360, 412]) {
  test(`linked accounts in the app at ${width}px`, async ({ page }) => {
    await open(page, width);
    const linked = page.getByRole("region", { name: "Linked accounts" });
    await expect(linked.getByText("Plex")).toBeVisible({ timeout: 20000 });
    // the remove button stays on its row's line
    const row = linked.getByRole("listitem").filter({ hasText: "Plex" });
    const remove = row.getByRole("button", { name: /Remove/ });
    const [rowBox, removeBox] = [await row.boundingBox(), await remove.boundingBox()];
    expect(removeBox && rowBox && removeBox.y - rowBox.y).toBeLessThan(24);
    await expectNoOverflow(page, `app-media-accounts@${width}`);
    if (process.env.SHOT_DIR)
      await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-${width}.png` });
    if (process.env.SHOT_DIR) {
      await page.locator(".library-access").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-${width}-mid.png` });
      await page.getByRole("region", { name: "Link an account" }).scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/accounts-${width}-end.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".mc-portal__page").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}
