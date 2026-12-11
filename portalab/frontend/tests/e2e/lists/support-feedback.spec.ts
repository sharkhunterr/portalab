import { expect, test } from "@playwright/test";
import { signIn, stubPortal } from "../support/portal";
import { check, choose, grant, reply, WIDTHS } from "./check";

// Issue 601: the members' feedback, reviewed by the team — cards or a compact list where ticked feedback is
// marked as read or closed together.

const feedback = (
  n: number,
  name: string | null,
  form: string,
  status: string,
  what: string,
  extra = {},
) => ({
  id: `00000000-0000-7000-8000-0000000003${String(n).padStart(2, "0")}`,
  form_key: form.toLowerCase().replace(/\W+/g, "_"),
  form_label: form,
  form_version: 1,
  kind: "suggestion",
  status,
  payload: { what, rating: 4 },
  submitter_id: name ? `00000000-0000-7000-8000-0000000004${String(n).padStart(2, "0")}` : null,
  submitter_name: name,
  created_at: `2026-12-${String(11 - (n % 9)).padStart(2, "0")}T09:00:00Z`,
  reply: null,
  rewards: [],
  ...extra,
});

const ITEMS = [
  feedback(
    1,
    "Clément Durand-Lefebvre",
    "Suggestion",
    "new",
    "Ce serait génial de pouvoir trier mes demandes par date de sortie et pas seulement par date de demande.",
  ),
  feedback(2, "Léa", "Bug report", "new", "Le lecteur se fige à la reprise"),
  feedback(3, null, "Suggestion", "new", "Un mode sombre plus contrasté"),
  feedback(
    4,
    "Marc-Antoine",
    "Satisfaction de décembre (questionnaire de fin d'année)",
    "reviewed",
    "Très content du portail",
    {
      reply: "Merci !",
    },
  ),
  feedback(5, "Sophie", "Bug report", "reviewed", "Les sous-titres sont décalés", { rewards: ["50 XC"] }),
  feedback(6, "Jules", "Suggestion", "dismissed", "Ajouter Netflix"),
  feedback(7, "Nina", "Suggestion", "converted", "Une soirée ciné par mois"),
];

for (const layout of ["cards", "list"] as const) {
  for (const width of WIDTHS) {
    test(`the feedback to review as ${layout} at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPortal(page);
      await grant(page, ["tickets.create", "feedback.read"], ["support"]);
      await page.route("**/api/v1/support/feedback?**", (route) => reply(route, ITEMS));
      await page.route("**/api/v1/support/feedback", (route) => reply(route, ITEMS));
      await page.route("**/api/v1/admin/support/forms", (route) => reply(route, []));
      await signIn(page);
      await choose(page, "support.feedback", layout);
      await page.goto("/support/feedback");
      await page.getByRole("button", { name: "All 7", exact: true }).click();
      await expect(page.getByText("Marc-Antoine", { exact: true })).toBeVisible();
      if (layout === "list") {
        await page.getByRole("checkbox", { name: /Léa/ }).check();
        await page.getByRole("checkbox", { name: /Sophie/ }).check();
        await expect(page.getByText("2 selected")).toBeVisible();
        await expect(page.getByRole("button", { name: "Mark as read · 1" })).toBeEnabled();
        await expect(page.getByRole("button", { name: "Close · 2" })).toBeEnabled();
      }
      await check(page, "support-feedback", layout, width);
    });
  }
}
