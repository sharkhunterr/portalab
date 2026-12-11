import { expect, test } from "@playwright/test";
import { signIn, stubPortal } from "../support/portal";
import { check, choose, grant, reply, WIDTHS } from "./check";

// Issue 601: « My requests » — cards or a compact list where the ticked pending requests are cancelled together.

const card = (
  n: number,
  title: string,
  kind: string,
  state: string,
  extra: Partial<Record<string, unknown>> = {},
) => ({
  request_id: `r${n}`,
  id: state === "available" ? `m${n}` : null,
  title,
  kind,
  state,
  requested_at: `2026-12-${String(10 - n).padStart(2, "0")}T10:00:00Z`,
  updated_at: "2026-12-10T10:00:00Z",
  image_id: null,
  route: state === "available" ? `/media/m${n}` : null,
  ...extra,
});

const REQUESTS = [
  card(1, "Le Seigneur des anneaux : La Communauté de l'anneau (version longue)", "movie", "pending"),
  card(2, "Arcane", "series", "pending"),
  card(3, "Dune : Deuxième partie", "movie", "processing", { stage: "downloading", progress: 0.42 }),
  card(4, "The Legend of Zelda: Tears of the Kingdom", "game", "approved", {
    details: { platform: "Nintendo Switch" },
    stage: "searching",
  }),
  card(5, "Le Problème à trois corps", "book", "pending", { details: { edition: "Poche" } }),
  card(6, "Oppenheimer", "movie", "available", { stage: "available" }),
  card(7, "Severance", "series", "declined", { stage: "declined" }),
  card(8, "Les Misérables", "audiobook", "cancelled"),
];

for (const layout of ["cards", "list"] as const) {
  for (const width of WIDTHS) {
    test(`my requests as ${layout} at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPortal(page);
      await grant(page, ["media.read", "media.request"]);
      await page.route("**/api/v1/me/media/requests/list", (route) => reply(route, { items: REQUESTS }));
      await page.route("**/api/v1/me/media/requests/insights**", (route) => reply(route, {}));
      await signIn(page);
      await choose(page, "media.requests", layout);
      await page.goto("/media/requests");
      await expect(page.getByText("Arcane", { exact: true })).toBeVisible();
      if (layout === "list") {
        await page.getByRole("checkbox", { name: /Arcane/ }).check();
        await page.getByRole("checkbox", { name: /Oppenheimer/ }).check();
        await expect(page.getByText("2 selected")).toBeVisible();
        await expect(page.getByRole("button", { name: "Cancel · 1" })).toBeEnabled();
      }
      await check(page, "my-requests", layout, width);
    });
  }
}
