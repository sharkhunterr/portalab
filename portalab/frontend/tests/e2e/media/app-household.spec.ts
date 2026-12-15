import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 633 — « My household » inside the phone app: the family's dashboard, the profiles and their settings,
// the screen-time calendar and the requests open as the app's screens (never the portal's), their dialogs over
// the app as its sheets, nothing wider than the phone.

const restrictions = {
  mode: "lock",
  allow_unrated: false,
  requests: true,
  services: false,
  rating_blend: "strictest",
  screen_scope: "media",
  max_age: 10,
  daily_minutes: 90,
  week_minutes: null,
  slots: [
    { day: 2, start: "16:30", end: "19:00", minutes: null },
    { day: 5, start: "10:00", end: "12:00", minutes: 60 },
  ],
};
const progress = (level: number) => ({ xp: level * 100, coins: level * 10, contribution: 0, level });
const member = (id: string, name: string, kind: string, color: string, extra = {}) => ({
  id,
  display_name: name,
  kind,
  color,
  has_avatar: false,
  has_pin: false,
  progress: progress(3),
  ...extra,
});
const household = {
  enabled: true,
  can_manage: true,
  economy: "pot",
  max_profiles: 6,
  me: "u-me",
  owner_id: "u-me",
  palette: ["#7c5cff", "#f0508c", "#2ec4b6"],
  rating_countries: [],
  totals: { xp: 4200, coins: 380, contribution: 12, level: 9 },
  members: [
    member("u-me", "Jérémie", "owner", "#7c5cff", { has_pin: true }),
    member("u-tom", "Tom", "child", "#2ec4b6", { has_pin: true, age: 9, effective_age: 9, restrictions }),
  ],
};

async function open(page: Page, path: string) {
  await page.setViewportSize({ width: 390, height: 844 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await signIn(page);
  await page.route("**/api/v1/household", (route) => route.fulfill({ json: household }));
  await page.route("**/api/v1/household/requests", (route) =>
    route.fulfill({
      json: [
        {
          id: "r-1",
          kind: "media",
          status: "pending",
          profile_id: "u-tom",
          profile_name: "Tom",
          subject_ref: "m-1",
          title: "Jurassic Park",
          rating: "12",
          note: "Avec papa",
          created_at: new Date().toISOString(),
          decided_at: null,
          expires_at: null,
        },
        {
          id: "r-2",
          kind: "media",
          status: "approved",
          profile_id: "u-tom",
          profile_name: "Tom",
          subject_ref: "m-2",
          title: "Shrek",
          rating: "10",
          note: null,
          created_at: "2026-12-10T18:00:00Z",
          decided_at: "2026-12-10T18:05:00Z",
          expires_at: null,
        },
      ],
    }),
  );
  await page.goto(path);
}

const shot = (page: Page, name: string) =>
  process.env.SHOT_DIR
    ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png`, fullPage: true })
    : null;

async function checked(page: Page, name: string, scope = ".mc-screen") {
  await expectNoOverflow(page, name);
  await shot(page, name);
  // the app's screen is a <main> inside the portal's (the shell's, not this page's)
  const axe = await new AxeBuilder({ page })
    .include(scope)
    .disableRules(["landmark-main-is-top-level", "landmark-no-duplicate-main"])
    .analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("the hub, then a profile's page and one of its settings", async ({ page }) => {
  await open(page, "/app/household");
  await expect(page.getByRole("button", { name: /^Profiles/ })).toBeVisible({ timeout: 20000 });
  await checked(page, "household-hub");
  await page.getByRole("button", { name: /^Profiles/ }).click();
  await expect(page.getByRole("button", { name: /^Tom/ })).toBeVisible();
  await checked(page, "household-profiles");
  await page.getByRole("button", { name: /^Tom/ }).click();
  await expect(page.getByRole("button", { name: /^Age and content/ })).toBeVisible();
  await checked(page, "household-profile");
  await page.getByRole("button", { name: /^Age and content/ }).click();
  await expect(page.getByRole("button", { name: "Save" })).toBeVisible();
  await checked(page, "household-content");
});

test("the screen-time week, a day on its sheet", async ({ page }) => {
  await open(page, "/app/household/schedule");
  await expect(page.locator(".mc-plan__week")).toBeVisible({ timeout: 20000 });
  await checked(page, "household-schedule");
  // a day on the app's sheet, one of its spans opened
  await page.locator(".mc-plan__row").nth(2).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await sheet.locator(".mc-plan__span-head").first().click();
  await expect(sheet.locator(".mc-plan__hours select").first()).toBeVisible();
  await checked(page, "household-schedule-day", "[role=dialog]");
});

test("the requests", async ({ page }) => {
  await open(page, "/app/household/requests");
  await expect(page.getByRole("button", { name: /Allow for 1 day/ })).toBeVisible({ timeout: 20000 });
  await checked(page, "household-requests");
});
