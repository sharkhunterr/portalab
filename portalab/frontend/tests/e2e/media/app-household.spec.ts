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
  await page.route("**/api/v1/household/requests", (route) => route.fulfill({ json: [] }));
  await page.goto(path);
}

const shot = (page: Page, name: string) =>
  process.env.SHOT_DIR ? page.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }) : null;

test("the profiles, and a profile's settings as the app's sheet", async ({ page }) => {
  await open(page, "/app/household/profiles");
  await expect(page.getByRole("heading", { level: 3, name: /Tom/ })).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("button", { name: "Add a profile" })).toBeVisible();
  await expectNoOverflow(page, "app-household-profiles");
  await shot(page, "household-profiles");
  await page.getByRole("button", { name: "Edit Tom" }).click();
  const dialog = page.getByRole("dialog", { name: "Edit Tom" });
  await expect(dialog).toBeVisible();
  // over the app, not under it: the dialog is what a tap in its middle reaches
  const box = await dialog.boundingBox();
  expect(box).not.toBeNull();
  const onTop = await page.evaluate(
    ([x, y]) => Boolean(document.elementFromPoint(x as number, y as number)?.closest(".ds-dialog")),
    [(box?.x ?? 0) + (box?.width ?? 0) / 2, (box?.y ?? 0) + Math.min(80, (box?.height ?? 0) / 2)],
  );
  expect(onTop).toBe(true);
  await shot(page, "household-editor");
  const axe = await new AxeBuilder({ page }).include(".ds-dialog").analyze();
  expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
});

test("the screen-time calendar in the app", async ({ page }) => {
  await open(page, "/app/household/schedule");
  await expect(page.locator(".screen-cal__frame")).toBeVisible({ timeout: 20000 });
  await expectNoOverflow(page, "app-household-schedule");
  await shot(page, "household-schedule");
});

test("the family's dashboard in the app", async ({ page }) => {
  await open(page, "/app/household/overview");
  await expect(
    page.getByRole("heading", { name: "Household totals" }).or(page.locator(".household-wallet")),
  ).toBeVisible({
    timeout: 20000,
  });
  await expectNoOverflow(page, "app-household-overview");
  await shot(page, "household-overview");
});
