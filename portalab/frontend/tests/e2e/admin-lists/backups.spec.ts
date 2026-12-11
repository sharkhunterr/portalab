import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the backups' archives — ticked and deleted together — fit a phone, a tablet and a desktop and
// pass axe.

const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();
const ARCHIVES = [
  ["portalab-2026-12-11T0300-full-with-media-and-history.tar.zst", 4_812_000_000, 0],
  ["portalab-2026-12-10T0300.tar.zst", 812_000_000, 1],
  ["portalab-2026-12-09T0300.tar.zst", 810_500_000, 2],
  ["portalab-2026-12-08T0300.tar.zst", 809_100_000, 3],
  ["avant-migration-1.15.tar.zst", 788_000_000, 9],
  ["portalab-2026-11-30T0300.tar.zst", 790_000_000, 11],
  ["portalab-2026-11-01T0300.tar.zst", 640_000_000, 40],
].map(([name, bytes, age]) => ({ name, bytes, modified_at: day(Number(age)) }));

for (const width of WIDTHS) {
  test(`the archives with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/backups", async (p) => {
      await p.route("**/api/v1/admin/backups", (route) =>
        route.fulfill(json({ archives: ARCHIVES, run: null })),
      );
      await p.route("**/api/v1/admin/system/reset**", (route) =>
        route.fulfill(json({ members: 0, backup: true, words: { en: "RESET" }, counts: {} })),
      );
    });
    await expect(page.getByText("avant-migration-1.15.tar.zst")).toBeVisible();
    await tickTwo(page, /« portalab-2026-12-10T0300/, /« avant-migration/);
    await expectCleanList(page, "/admin/backups", "backups", width);
  });
}
