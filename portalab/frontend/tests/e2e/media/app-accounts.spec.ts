import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 633 — « My linked accounts » as the phone app's own screen: the linked accounts in one group, each
// opening on the app's sheet (its code, its removal), one more linked from a sheet, the libraries' sign-ins and
// the game libraries' accounts the same way, what the member came for as chips; nothing wider than the phone.

const PLEX = "11111111-1111-4111-8111-111111111111";
const BOOKS = "22222222-2222-4222-8222-222222222222";
const SEERR = "33333333-3333-4333-8333-333333333333";
const ROMM = "44444444-4444-4444-8444-444444444444";
const link = (id: string, service: string, account: string, verified: boolean, confirmation = "admin") => ({
  id,
  service_id: service,
  external_user_id: account,
  username: account,
  verified,
  confirmation,
  created_at: "2026-11-01T10:00:00Z",
});

async function open(page: Page, width = 390) {
  await page.setViewportSize({ width, height: 844 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.route("**/api/v1/me/media/links", (route) =>
    route.fulfill({
      json: [
        link("aaaaaaaa-0000-4000-8000-000000000001", PLEX, "Jérémie.D", true),
        link("aaaaaaaa-0000-4000-8000-000000000002", BOOKS, "jeremie", true),
        link("aaaaaaaa-0000-4000-8000-000000000003", SEERR, "jd@example.org", false, "proof"),
      ],
    }),
  );
  await page.route("**/api/v1/services/health", (route) =>
    route.fulfill({
      json: {
        items: [
          { id: PLEX, name: "Plex", connector: "plex" },
          { id: BOOKS, name: "Grimmory", connector: "grimmory" },
          { id: SEERR, name: "Seerr", connector: "seerr" },
          { id: ROMM, name: "RomM", connector: "romm" },
        ],
      },
    }),
  );
  await page.route("**/api/v1/media/library-access", (route) =>
    route.fulfill({
      json: [
        {
          service_id: BOOKS,
          service_name: "Grimmory",
          state: "expired",
          required: true,
          service_account: false,
          username: null,
          linked_account: "jeremie",
          linked_username: "jeremie",
        },
      ],
    }),
  );
  await page.route("**/api/v1/retro/accounts", (route) =>
    route.fulfill({
      json: [
        {
          service_id: ROMM,
          service_name: "RomM",
          state: "linked",
          required: false,
          interval: 5,
          username: "jeremie",
          expires_at: null,
        },
      ],
    }),
  );
  await page.goto("/app/me/settings/media-accounts");
}

const shot = (page: Page, name: string) =>
  process.env.SHOT_DIR
    ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true })
    : null;

async function checked(page: Page, name: string, scope = ".mc-screen") {
  await expectNoOverflow(page, name);
  await shot(page, name);
  const axe = await new AxeBuilder({ page })
    .include(scope)
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the linked accounts, one of them and one more on the app's sheets", async ({ page }) => {
  await open(page);
  await expect(page.getByRole("button", { name: /^Plex/ })).toBeVisible({ timeout: 20000 });
  await expect(page.locator(".settings-card")).toHaveCount(0); // the app's own screen, not the portal's page
  await checked(page, "accounts");
  // an account waiting for its code
  await page.getByRole("button", { name: /^Seerr/ }).click();
  const sheet = page.getByRole("dialog", { name: "Seerr" });
  await expect(sheet.getByLabel("Verification code")).toBeVisible();
  await checked(page, "accounts-link", "[role=dialog]");
  await sheet.getByRole("button", { name: "Remove this link" }).click();
  await expect(sheet.getByText(/no longer be credited/)).toBeVisible();
  await page.keyboard.press("Escape");
  // one more
  await page.getByRole("button", { name: /^Link an account/ }).click();
  await expect(page.getByRole("dialog").getByLabel("Service", { exact: true })).toBeVisible();
  await checked(page, "accounts-add", "[role=dialog]");
  await page.keyboard.press("Escape");
  // the library's sign-in, on its sheet
  await page.getByRole("button", { name: /^Grimmory.*Expired/ }).click();
  await expect(page.getByRole("dialog").getByLabel("Password")).toBeVisible();
  await checked(page, "accounts-library", "[role=dialog]");
});

test("the linked accounts within a small phone's width", async ({ page }) => {
  await open(page, 360);
  await expect(page.getByRole("button", { name: /^Plex/ })).toBeVisible({ timeout: 20000 });
  await checked(page, "accounts-360");
});
