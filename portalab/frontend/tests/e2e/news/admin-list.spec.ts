import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { expectNoOverflow, signIn, stubPortal } from "../support/portal";

// Issue 600: the news desk's compact list — articles ticked and acted on together — passes axe and fits a
// phone's width, the bulk bar included.

const SHOTS = process.env.NEWS_SHOTS; // a folder to keep screenshots in (manual review), when set

function article(id: string, title: string, status: string, featured = false) {
  return {
    id,
    slug: id,
    title,
    status,
    summary: "",
    body_md: "",
    category_id: null,
    audience: { kind: "everyone" },
    email_on_publish: false,
    notify_on_publish: false,
    feature_priority: 0,
    published_at: status === "draft" ? null : "2026-12-07T10:00:00Z",
    publish_at: null,
    publish_seq: 1,
    featured_from: featured ? "2026-12-07T10:00:00Z" : null,
    featured_until: null,
    emailed_at: null,
    reads: status === "published" ? 4 : 0,
    unread: false,
    version: 1,
    translations: {},
  };
}

const ARTICLES = [
  article("a1", "Xenoportal — Mes Statistiques du mois décembre", "archived"),
  article("a2", "Xenoportal — Prochaines sorties semaine 50", "archived"),
  article("a3", "Portalab sur ton téléphone et ta TV : la bêta est ouverte", "published", true),
  article("a4", "Portalab est en ligne : le portail de Xenocloud", "published", true),
  article("a5", "Soirée jeux de société samedi", "draft"),
];

for (const width of [360, 1280]) {
  test(`the compact list with a selection at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubPortal(page, { admin: true });
    await page.route("**/api/v1/admin/news/articles**", (route) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ARTICLES) }),
    );
    await signIn(page);
    await page.evaluate(() => window.localStorage.setItem("portalab.news.admin.layout", "list"));
    await page.goto("/admin/news");
    const table = page.getByRole("table");
    await expect(table.getByText("Soirée jeux de société samedi", { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: /Portalab sur ton téléphone/ }).check();
    await page.getByRole("checkbox", { name: /Soirée jeux/ }).check();
    await expect(page.getByText(/2 articles selected|2 actualités sélectionnées/)).toBeVisible();
    await expectNoOverflow(page, "/admin/news");
    const axe = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(" ")}`)).toEqual([]);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/news-list-${width}.png`, fullPage: true });
  });
}
