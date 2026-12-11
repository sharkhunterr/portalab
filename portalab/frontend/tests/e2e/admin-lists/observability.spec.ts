import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the observability's errors and anomalies — ticked and acknowledged, resolved (one note for all),
// validated or dismissed together — fit a phone, a tablet and a desktop and pass axe.

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const ERRORS = [
  [
    "e1",
    "jobs",
    "job_failed",
    "TimeoutError: the media server did not answer within 30 seconds while fetching the posters",
    12,
    "open",
  ],
  ["e2", "sync:plex", "sync_failed", "ConnectionRefusedError: [Errno 111] Connection refused", 3, "open"],
  ["e3", "mail", "smtp_rejected", "550 5.7.1 Relaying denied for portal@example.org", 1, "acknowledged"],
  ["e4", "events", "consumer_crashed", "KeyError: 'payload'", 7, "resolved"],
  [
    "e5",
    "http",
    "unhandled_exception",
    "ValueError: invalid literal for int() with base 10: 'abc'",
    2,
    "open",
  ],
  [
    "e6",
    "automations",
    "automation_failed",
    "The automation « Bienvenue aux nouveaux membres du portail » failed twice",
    2,
    "acknowledged",
  ],
].map(([id, component, category, message, count, state]) => ({
  id,
  component,
  category,
  message,
  count,
  state,
  last_seen_at: ago(Number(count)),
}));

const ANOMALIES = [
  [
    "a1",
    "long_sync",
    "sync:plex",
    "Plex — bibliothèque Films 4K et séries d'animation",
    "warning",
    "pending_validation",
  ],
  ["a2", "error_spike", "jobs", "Background jobs", "critical", "pending_validation"],
  ["a3", "latency_spike", "http", "Web server", "info", "validated"],
  ["a4", "stuck_consumer", "events", "Rewards consumer", "warning", "dismissed"],
  ["a5", "repeated_failure", "mail", "E-mail", "warning", "pending_validation"],
  ["a6", "repeated_automation", "automations", "Automations", "info", "pending_validation"],
].map(([id, detector, component, label, severity, status]) => ({
  id,
  detector,
  component,
  label,
  severity,
  status,
}));

for (const width of WIDTHS) {
  test(`the errors and anomalies with selections at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/observability", async (p) => {
      await p.route("**/api/v1/admin/observability/**", (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path.endsWith("/overview"))
          return route.fulfill(
            json({
              portal: { status: "degraded" },
              problems: [],
              components: [
                {
                  component: "jobs",
                  label: "Background jobs",
                  technical: "ok",
                  functional: "failing",
                  status: "degraded",
                },
              ],
            }),
          );
        if (path.endsWith("/errors")) return route.fulfill(json({ items: ERRORS }));
        if (path.endsWith("/anomalies")) return route.fulfill(json({ items: ANOMALIES }));
        return route.fulfill(json({ points: [] }));
      });
    });
    await expect(page.getByText("smtp_rejected")).toBeVisible();
    await tickTwo(page, /« job_failed — jobs »/, /« smtp_rejected — mail »/);
    await page.getByRole("checkbox", { name: /« Background jobs — / }).check();
    await page.getByRole("checkbox", { name: /« Web server — / }).check();
    await expectCleanList(page, "/admin/observability", "observability", width);
  });
}
