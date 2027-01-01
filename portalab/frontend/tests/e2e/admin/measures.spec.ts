import { expect, type Page, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, SHOTS } from "../admin-lists/bulk-lists";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn, stubPortal } from "../support/portal";

// Issue 684 — an administrator warns, restricts, bans, deletes from a member's card; the member is told in the
// portal and in the phone app; axe clean, nothing overflows.

const SAM = "00000000-0000-7000-8000-000000000302";
const ago = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
const RULE = { number: 1, title: "One account, one person", text: "An account is never lent." };
const measure = (id: string, over: object) => ({
  id,
  kind: "warning",
  rule: null,
  rules: [RULE],
  message: "One account, one person: please stop lending yours.",
  features: [],
  services: [],
  quota: null,
  channels: ["portal", "email"],
  emailed: true,
  created_at: ago(50),
  created_by: null,
  author: "Jordan",
  ends_at: null,
  read_at: ago(40),
  lifted_at: null,
  lifted_by: null,
  active: false,
  deleting: false,
  ...over,
});
const STATE = {
  state: "active",
  name: "Sam",
  refusal: null,
  email: true,
  terms: 4,
  rules: [
    { ...RULE, alerts: ["Simultaneous"] },
    { number: 2, title: "Discretion", text: "The server is not talked about outside.", alerts: [] },
  ],
  measures: [measure("m1", {})],
  services: [
    { id: "00000000-0000-7000-8000-0000000000a1", name: "Grimmory", account: "sam", linked: true },
    { id: "00000000-0000-7000-8000-0000000000a2", name: "Plex", account: "sam@example.org", linked: true },
    { id: "00000000-0000-7000-8000-0000000000a3", name: "RomM", account: null, linked: false },
  ],
  accounts: [] as object[],
  quota: true,
  quota_error: null,
};
const BANNED = {
  ...STATE,
  state: "suspended",
  measures: [
    measure("m2", { kind: "ban", active: true, created_at: ago(0), read_at: null }),
    ...STATE.measures,
  ],
  accounts: [
    { service_id: "a1", name: "Grimmory", state: "cut", error: null, needs_password: true },
    { service_id: "a2", name: "Plex", state: "cutting", error: "unavailable", needs_password: false },
  ],
};
const RESTRICTION = measure("m3", {
  kind: "restriction",
  features: ["player", "shop"],
  services: ["Plex"],
  quota: { movie: { limit: 1, days: 7 }, tv: { limit: 1, days: 7 } },
  ends_at: ago(-160),
  read_at: null,
});

for (const width of [360, 1280]) {
  test(`act on a member, then ban them at ${width}px`, async ({ page }) => {
    let state: object = STATE;
    await openAdmin(page, width, `/admin/members/${SAM}?tab=vigilance`, async (p) => {
      await p.route("**/api/v1/me/permissions", (route) =>
        route.fulfill(json({ permissions: ["users.manage"], roles: ["admin"] })),
      );
      await p.route("**/api/v1/users?**", (route) =>
        route.fulfill(
          json({
            items: [
              {
                id: SAM,
                login: "sam",
                display_name: "Sam",
                email: null,
                state: "active",
                created_at: ago(9000),
                last_sign_in_at: ago(3),
                roles: [],
              },
            ],
            next_cursor: null,
          }),
        ),
      );
      await p.route(/\/api\/v1\/admin\/(gamification|economy)\//, (route) => route.fulfill(json([])));
      await p.route(`**/api/v1/admin/members/${SAM}/measures**`, (route) => route.fulfill(json(state)));
      await p.route(`**/api/v1/admin/members/${SAM}/measures/preview`, (route) =>
        route.fulfill(
          json({
            subject: "Your access is closed",
            body: "The server's rules were not respected from your account. Your access to the portal and its services is closed.",
            blocks: [
              {
                title: "Rules concerned",
                lines: [
                  { text: "1. One account, one person", why: "An account is never lent." },
                  { text: "2. Discretion", why: "" },
                ],
              },
              { title: "What changes", lines: [{ text: "Until an administrator lifts it", why: "" }] },
            ],
            said_title: "Message from the administrators",
            said: "We talked about it twice already.",
            notification: "",
          }),
        ),
      );
    });
    const act = page.getByRole("button", { name: "Act", exact: true });
    await expect(act).toBeVisible({ timeout: 20_000 });
    await act.click();
    await page.getByRole("radio", { name: /Restrict/ }).check();
    await page.getByLabel("Limit the number of requests").check();
    await expectCleanList(page, `restrict@${width}`, "measure-restrict", width);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/measure-restrict-dialog-${width}.png` });
    await page.getByRole("radio", { name: /Ban/ }).check();
    await page.getByLabel("1. One account, one person").check();
    await page.getByLabel("2. Discretion").check();
    await expect(page.getByRole("dialog").getByText("sam@example.org")).toBeVisible();
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/measure-ban-dialog-${width}.png` });
    await page.getByRole("button", { name: "See before sending" }).click();
    await expect(page.getByText("Your access is closed")).toBeVisible();
    await expectCleanList(page, `preview@${width}`, "measure-preview", width);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/measure-preview-dialog-${width}.png` });
    state = BANNED;
    await page.getByRole("button", { name: "Ban", exact: true }).click();
    await expect(page.getByText(/Sam is banned.*did not follow/)).toBeVisible();
    await expect(page.getByText("Not cut yet")).toBeVisible();
    await expectCleanList(page, `banned@${width}`, "measure-banned", width);
    await page.getByRole("button", { name: "Delete for good" }).click();
    const sure = page.getByRole("dialog").getByRole("button", { name: "Delete for good" });
    await expect(sure).toBeDisabled();
    await page.getByRole("dialog").getByRole("textbox").fill("Sam");
    await expect(sure).toBeEnabled();
  });
}

async function told(page: Page) {
  let mine = [RESTRICTION];
  await page.route("**/api/v1/me/measures", (route) => route.fulfill(json(mine)));
  await page.route("**/api/v1/me/measures/*/read", (route) => {
    mine = [{ ...RESTRICTION, read_at: ago(0) }];
    return route.fulfill({ status: 204 });
  });
}

test("a restricted member is told, confirms, and finds it on their account", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await stubPortal(page);
  await told(page);
  await signIn(page);
  await page.goto("/account");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Plex: access closed")).toBeVisible({ timeout: 20_000 });
  await expectCleanList(page, "told", "measure-told", 1280);
  await dialog.getByRole("button", { name: "I understand" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("heading", { name: "Restrictions on your account" })).toBeVisible();
  await expectCleanList(page, "account", "measure-account", 1280);
});

test("the same in the phone app", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/me/permissions", (route) =>
    route.fulfill(json({ permissions: ["users.self.manage", "media.read"], roles: [] })),
  );
  await page.route("**/api/v1/media/apps", (route) => route.fulfill(json({ enabled: true })));
  await told(page);
  await signIn(page);
  await page.goto("/app/me");
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Plex: access closed")).toBeVisible({ timeout: 20_000 });
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/measure-app-told.png` });
  await dialog.getByRole("button", { name: "I understand" }).click();
  await expect(page.getByRole("heading", { name: "Restrictions on your account" })).toBeVisible();
  await expectNoOverflow(page, "app restrictions");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/measure-app-me.png`, fullPage: true });
});
