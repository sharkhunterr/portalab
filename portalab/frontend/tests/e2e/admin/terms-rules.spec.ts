import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin } from "../admin-lists/bulk-lists";

// Issue 684 — the rules of the server in the editor of the terms: axe clean, nothing overflows.

for (const width of [360, 1280]) {
  test(`the rules of the server at ${width}px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/terms", async (p) => {
      await p.route("**/api/v1/admin/terms", (route) =>
        route.fulfill(
          json({
            versions: [
              {
                version: 4,
                title: "Terms of use",
                summary: "",
                html: "<p>Be kind.</p>",
                body_md: "Be kind.\n\n{{rules}}",
                rules: [
                  {
                    title: "One account, one person",
                    text: "An account is never lent.",
                    alerts: ["Device Velocity", "Simultaneous"],
                  },
                ],
                requires_acceptance: true,
                published_at: "2027-01-01T10:00:00Z",
                acceptances: 5,
              },
            ],
            members_up_to_date: 5,
            enabled: true,
            on_sign_in: false,
          }),
        ),
      );
    });
    await expect(page.getByLabel("Matching Tracearr alerts")).toHaveValue("Device Velocity, Simultaneous", {
      timeout: 20_000,
    });
    await page.getByRole("button", { name: "Add a rule" }).click();
    await expect(page.getByRole("group", { name: "Rule 2", exact: true })).toBeVisible();
    await expectCleanList(page, `rules@${width}`, "terms-rules", width);
  });
}
