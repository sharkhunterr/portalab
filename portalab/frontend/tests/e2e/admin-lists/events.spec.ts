import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the events' quarantine — items ticked and released or discarded together — fits a phone, a
// tablet and a desktop and passes axe.

const QUARANTINE = [
  [
    "q1",
    "media.request.created",
    "unknown_type",
    "No handler registered for this event type in version 1.15",
  ],
  [
    "q2",
    "gamification.reward.granted",
    "invalid_payload",
    "1 validation error for RewardGranted: amount — Input should be greater than 0",
  ],
  ["q3", "community.event.cancelled", "unknown_type", "unknown"],
  ["q4", "identity.user.deleted", "too_large", "The payload is 2.4 MB (the limit is 1 MB)"],
  ["q5", "news.article.published", "invalid_payload", "KeyError: 'slug'"],
  [
    "q6",
    "automations.run.finished",
    "unknown_version",
    "Schema version 3 is newer than this portal knows (2)",
  ],
].map(([id, event_type, reason, detail]) => ({ id, event_type, reason, detail }));

for (const width of WIDTHS) {
  test(`the quarantine with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/events", async (p) => {
      await p.route("**/api/v1/admin/events/deliveries**", (route) =>
        route.fulfill(
          json({
            items: [
              {
                consumer: "rewards",
                event_id: "0190f0a0-0000-7000-8000-00000000e001",
                status: "dead",
                attempts: 8,
                last_error: "ValueError: negative amount",
              },
            ],
          }),
        ),
      );
      await p.route("**/api/v1/admin/events/quarantine", (route) =>
        route.fulfill(json({ items: QUARANTINE })),
      );
    });
    await expect(page.getByRole("checkbox", { name: /« identity\.user\.deleted »/ })).toBeVisible();
    await tickTwo(page, /« media\.request\.created »/, /« identity\.user\.deleted »/);
    await expectCleanList(page, "/admin/events", "events", width);
  });
}
