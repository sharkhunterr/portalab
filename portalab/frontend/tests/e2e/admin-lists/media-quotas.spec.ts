import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the request quotas' accounts — ticked and given the same limits — fit a phone, a tablet and a
// desktop and pass axe.

const limits = (movie: number | null, tv: number | null) => ({
  movie: { limit: movie, days: movie ? 7 : null },
  tv: { limit: tv, days: tv ? 7 : null },
});
const window = (used: number, limit: number | null) => ({
  limit,
  days: 7,
  used,
  remaining: limit === null ? null : Math.max(0, limit - used),
  restricted: limit !== null && used >= limit,
});

function account(
  id: string,
  name: string,
  member: string | null,
  own = limits(null, null),
  used = [1, 0],
  exempt = false,
) {
  return {
    account: id,
    name,
    member: member ? { id: `m-${id}`, name: member } : null,
    exempt,
    own,
    movie: exempt ? null : window(used[0] ?? 0, own.movie.limit ?? 5),
    tv: exempt ? null : window(used[1] ?? 0, own.tv.limit ?? 10),
  };
}

const OVERVIEW = {
  service_id: "seerr",
  defaults: limits(5, 10),
  accounts: [
    account("1", "admin", "Alex", limits(null, null), [0, 0], true),
    account(
      "2",
      "berenice.delatourdauvergne",
      "Bérénice-Marie de La Tour d'Auvergne",
      limits(10, 20),
      [10, 3],
    ),
    account("3", "camille", "Camille", limits(null, null), [2, 1]),
    account("4", "dominique_plex_old_account", null, limits(null, null), [5, 10]),
    account("5", "elodie", "Élodie", limits(2, null), [1, 9]),
    account("6", "fred", "Frédéric"),
    account("7", "gaelle", "Gaëlle", limits(0, 0), [0, 0]),
  ],
};

for (const width of WIDTHS) {
  test(`the quotas' accounts with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/media-quotas", async (p) => {
      await p.route("**/api/v1/admin/media/quotas", (route) => route.fulfill(json(OVERVIEW)));
    });
    await expect(page.getByText("Camille", { exact: true })).toBeVisible();
    await tickTwo(page, /« Camille »/, /« Bérénice/);
    await expectCleanList(page, "/admin/media-quotas", "media-quotas", width);
  });
}
