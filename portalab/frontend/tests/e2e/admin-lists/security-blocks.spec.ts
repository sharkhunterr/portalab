import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the intrusion guard's blocks — ticked and lifted together (or all at once) — fit a phone, a
// tablet and a desktop and pass axe.

const BLOCKS = [
  {
    key: "user:0190f0a0",
    kind: "user",
    who: "berenice.delatourdauvergne",
    reason: "Repeated requests to administration routes without the right",
    seconds_left: 3400,
  },
  {
    key: "ip:203.0.113.45",
    kind: "ip",
    who: "203.0.113.45",
    reason: "Path scanning (/wp-admin, /.env, /phpmyadmin)",
    seconds_left: 840,
  },
  { key: "session:5f3a9c1b2e7d", kind: "session", reason: "Forged CSRF token", seconds_left: 120 },
  {
    key: "ip:2001:db8:85a3::8a2e:370:7334",
    kind: "ip",
    who: "2001:db8:85a3::8a2e:370:7334",
    reason: "Too many failed sign-ins",
    seconds_left: 7200,
  },
  { key: "user:0190f0a1", kind: "user", who: "hugo", reason: "SQL injection attempt", seconds_left: 30 },
  { key: "ip:198.51.100.7", kind: "ip", who: "198.51.100.7", seconds_left: 1800 },
];

for (const width of WIDTHS) {
  test(`the blocks with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/security-blocks", async (p) => {
      await p.route("**/api/v1/admin/security/blocks", (route) => route.fulfill(json({ blocks: BLOCKS })));
    });
    await expect(page.getByText("203.0.113.45", { exact: true })).toBeVisible();
    await tickTwo(page, /« 203\.0\.113\.45 »/, /« hugo »/);
    await expectCleanList(page, "/admin/security-blocks", "security-blocks", width);
  });
}
