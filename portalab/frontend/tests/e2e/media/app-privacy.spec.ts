import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { stubTourPortal } from "../onboarding/fixtures";
import { expectNoOverflow, signIn } from "../support/portal";

// Issue 620 — « Privacy » inside the app: the portal's page dressed like the app (glass tiles and groups, the
// visibility chosen without its words cut), its data named in the member's language, within a phone's width.

const datum = (datum_class: string, owner: string, level: string, choosable = true) => ({
  datum_class,
  owner: `module:${owner}`,
  classification: "activity",
  description: `${datum_class} (server words)`,
  default_level: level,
  effective_level: level,
  locked_by_policy: false,
  user_choosable: choosable,
  retention_days: null,
});
const INVENTORY = {
  data: [
    datum("community_activity", "community", "community"),
    datum("member_listing", "community", "community"),
    datum("now_playing", "community", "community"),
    datum("votes", "community", "private"),
    datum("media_history", "media", "private"),
    datum("statistics", "statistics", "private", false),
    datum("future_class", "media", "private"),
  ],
  export_endpoint: "/api/v1/me/export",
  deletion_endpoint: "/api/v1/me/deletion",
};

async function open(page: Page, width: number) {
  await page.setViewportSize({ width, height: 852 });
  await stubTourPortal(page);
  await page.route("**/api/v1/media/apps", (route) => route.fulfill({ json: { enabled: true } }));
  await page.route("**/api/v1/me/privacy", (route) => route.fulfill({ json: INVENTORY }));
  await signIn(page);
  await page.goto("/app/me/settings/privacy");
}

for (const width of [360, 412]) {
  test(`privacy in the app at ${width}px`, async ({ page }) => {
    await open(page, width);
    const community = page.getByRole("region", { name: "Community" });
    // the datum in the member's language, not the server's words
    await expect(community.getByText("My community activity (feed entries)")).toBeVisible({ timeout: 20000 });
    await expect(page.getByText("(server words)")).toHaveCount(1); // only the class the catalogs do not know yet
    // the choice is read whole
    const select = community.getByRole("combobox").first();
    const fits = await select.evaluate((el) => {
      const box = el as HTMLSelectElement;
      const probe = document.createElement("span");
      probe.style.font = getComputedStyle(box).font;
      probe.style.whiteSpace = "nowrap";
      // the longest choice, in the longest words a member reads (« Les membres du portail »)
      probe.textContent = "Les membres du portail";
      document.body.append(probe);
      const need = probe.getBoundingClientRect().width;
      probe.remove();
      const style = getComputedStyle(box);
      return (
        parseFloat(style.maxInlineSize === "none" ? "1e9" : style.maxInlineSize) > need ||
        style.maxInlineSize.endsWith("%")
      );
    });
    expect(fits).toBe(true);
    await expectNoOverflow(page, `app-privacy@${width}`);
    if (process.env.SHOT_DIR) {
      await page.screenshot({ path: `${process.env.SHOT_DIR}/privacy-${width}.png` });
      await page.locator(".privacy-mine").scrollIntoViewIfNeeded();
      await page.screenshot({ path: `${process.env.SHOT_DIR}/privacy-${width}-end.png` });
    }
    const axe = await new AxeBuilder({ page }).include(".mc-portal__page").analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
  });
}
