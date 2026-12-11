import { expect, test } from "@playwright/test";
import { signIn, stubPortal } from "../support/portal";
import { check, reply, WIDTHS } from "./check";

// Issue 601: the wiki's administration — pages ticked and published, archived or put back to draft together.

const node = (id: string, title: string, status: string, children: unknown[] = []) => ({
  id,
  slug: id,
  title,
  status,
  summary: "",
  children,
});

const TREE = [
  node("start", "Bien démarrer sur le portail : compte, profil et premières demandes", "published", [
    node("profile", "Choisir son avatar et ses couleurs", "published"),
    node("household", "Créer un foyer et gérer les profils des enfants (contrôle parental)", "draft"),
  ]),
  node("media", "Demander un film, une série ou un livre", "published", [
    node("quality", "Pourquoi mon film est-il en 720p alors que j'ai demandé la 4K ?", "archived"),
    node("subtitles", "Sous-titres", "draft"),
  ]),
  node("support", "Ouvrir un ticket", "published"),
  node("old", "Ancienne procédure de connexion à Plex (avant la migration de novembre)", "archived"),
  node("faq", "FAQ", "draft"),
];

for (const width of WIDTHS) {
  test(`the wiki's pages as a compact list at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await stubPortal(page, { admin: true });
    await page.route("**/api/v1/wiki/tree**", (route) => reply(route, TREE));
    await page.route("**/api/v1/admin/wiki/broken-links", (route) =>
      reply(route, [{ page: "faq", title: "FAQ", target: "/wiki/plex-old" }]),
    );
    await signIn(page);
    await page.goto("/admin/wiki");
    const table = page.getByRole("table", { name: "Pages" });
    await expect(table.getByText("FAQ", { exact: true })).toBeVisible();
    await page.getByRole("checkbox", { name: /Bien démarrer/ }).check();
    await page.getByRole("checkbox", { name: /Sous-titres/ }).check();
    await expect(page.getByText("2 selected")).toBeVisible();
    await expect(page.getByRole("button", { name: "Publish · 1" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Archive · 1" })).toBeEnabled();
    await expect(page.getByRole("button", { name: "Back to draft · 0" })).toBeDisabled();
    await check(page, "wiki-admin", "list", width);
  });
}
