import { expect, test } from "@playwright/test";
import { MASTER, signIn, stubPortal } from "../support/portal";
import { check, choose, grant, reply, WIDTHS } from "./check";

// Issue 601: the team's support queue — cards or a compact list where ticked tickets are taken, resolved or
// closed together.

const ticket = (n: number, title: string, state: string, extra: Partial<Record<string, unknown>> = {}) => ({
  id: `00000000-0000-7000-8000-0000000002${String(n).padStart(2, "0")}`,
  number: n,
  reference: `T-${String(n).padStart(6, "0")}`,
  title,
  type_key: "question",
  state,
  priority: "normal",
  requester_id: "00000000-0000-7000-8000-000000000009",
  requester_name: "Clément Durand-Lefebvre",
  assignee_id: null,
  assignee_name: null,
  incident_id: null,
  service_id: null,
  media_id: null,
  created_at: "2026-12-09T16:58:00Z",
  updated_at: "2026-12-11T07:30:00Z",
  ...extra,
});

const TICKETS = [
  ticket(
    31,
    "Le film « Le Seigneur des anneaux : La Communauté de l'anneau (version longue) » n'a pas de sous-titres français",
    "open",
    { priority: "high" },
  ),
  ticket(30, "Plex ne marche plus sur la TV du salon", "open"),
  ticket(29, "Mot de passe oublié", "in_progress", { assignee_id: MASTER, assignee_name: "Alex" }),
  ticket(28, "Demande de compte pour ma sœur", "waiting_user", {
    assignee_id: "a2",
    assignee_name: "Jérémie",
  }),
  ticket(27, "Coupure pendant la lecture", "in_progress", {
    priority: "urgent",
    assignee_id: "a2",
    assignee_name: "Jérémie",
  }),
  ticket(26, "Son décalé sur les épisodes de la saison 2", "resolved", {
    assignee_id: MASTER,
    assignee_name: "Alex",
  }),
  ticket(25, "Merci !", "resolved", { priority: "low" }),
  ticket(24, "Ancienne demande", "closed", { requester_name: null }),
];

for (const layout of ["cards", "list"] as const) {
  for (const width of WIDTHS) {
    test(`the support queue as ${layout} at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPortal(page);
      await grant(page, ["tickets.create", "tickets.manage"], ["support"]);
      await page.route("**/api/v1/support/tickets/counts**", (route) =>
        reply(route, { states: { open: 2, in_progress: 2, waiting_user: 1, resolved: 2, closed: 1 } }),
      );
      await page.route("**/api/v1/support/tickets?**", (route) =>
        reply(route, { items: TICKETS, next_cursor: null }),
      );
      await signIn(page);
      await choose(page, "support.queue", layout);
      await page.goto("/support/queue");
      await expect(page.getByText("Mot de passe oublié", { exact: true })).toBeVisible();
      if (layout === "list") {
        await page.getByRole("checkbox", { name: /Plex ne marche plus/ }).check();
        await page.getByRole("checkbox", { name: /Son décalé/ }).check();
        await expect(page.getByText("2 selected")).toBeVisible();
        await expect(page.getByRole("button", { name: "Assign to me · 1" })).toBeEnabled();
        await expect(page.getByRole("button", { name: "Resolve · 1" })).toBeEnabled();
        await expect(page.getByRole("button", { name: "Close · 1" })).toBeEnabled();
      }
      await check(page, "support-queue", layout, width);
    });
  }
}
