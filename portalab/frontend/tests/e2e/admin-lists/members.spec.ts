import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the members' list — ticked members activated, suspended or reactivated together — fits a phone,
// a tablet and a desktop and passes axe.

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

function member(id: number, name: string, login: string, state: string, email: string | null = null) {
  return {
    id: `00000000-0000-7000-8000-0000000002${String(id).padStart(2, "0")}`,
    login,
    display_name: name,
    state,
    created_at: day(40 + id),
    last_sign_in_at: state === "pending_verification" ? null : day(id),
    email,
  };
}

const MEMBERS = [
  member(1, "Alex", "alex", "active", "alex@example.org"),
  member(
    2,
    "Bérénice-Marie de La Tour d'Auvergne",
    "berenice.delatourdauvergne",
    "active",
    "berenice.marie.delatour@example.org",
  ),
  member(3, "Camille", "camille", "pending_verification", "camille@example.org"),
  member(4, "Dominique", "dominique", "pending_verification"),
  member(5, "Élodie", "elodie", "suspended", "elodie@example.org"),
  member(6, "Frédéric", "fred", "inactive"),
  member(7, "Gaëlle", "gaelle", "pending_deletion", "gaelle@example.org"),
  member(8, "Hugo", "hugo", "active"),
  member(9, "Inès", "ines", "suspended"),
];

for (const width of WIDTHS) {
  test(`the members' list with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/members", async (p) => {
      await p.route("**/api/v1/users?**", (route) =>
        route.fulfill(json({ items: MEMBERS, next_cursor: null })),
      );
    });
    await expect(page.getByRole("table").getByText("Camille", { exact: true })).toBeVisible();
    await tickTwo(page, /« Camille »/, /« Élodie »/);
    await expectCleanList(page, "/admin/members", "members", width);
  });
}
