import { expect, test } from "@playwright/test";
import { expectCleanList, json, openAdmin, tickTwo, WIDTHS } from "./bulk-lists";

// Issue 601: the runtime's failed jobs — ticked and queued again together — fit a phone, a tablet and a
// desktop and pass axe.

const at = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();

function job(id: string, kind: string, status: string, error: string, attempts = 5) {
  return {
    id,
    kind,
    queue: "default",
    status,
    attempts,
    max_attempts: 5,
    run_at: at(-120),
    updated_at: at(-90),
    locked_by: null,
    correlation_id: `corr-${id}`,
    error,
  };
}

const RUNTIME = {
  full_context: true,
  processes: [
    {
      instance: "web-1:7",
      process: "serve",
      version: "1.15.2",
      started_at: at(-3600),
      seen_at: at(-5),
      alive: true,
      facts: { rss_bytes: 300 * 1024 * 1024, cpu_percent: 3.5, threads: 12, tasks: 40, loop_lag_ms: 2.1 },
    },
  ],
  jobs: {
    queues: [
      { queue: "default", queued: 4, due: 2, oldest_due_seconds: 60, running: 1, retrying: 2, dead: 4 },
    ],
    running: [],
    failed: [
      job(
        "j1",
        "media.fetch_image",
        "dead",
        "TimeoutError: Plex did not answer within 30 seconds (http://192.168.1.20:32400/library/metadata/12345/thumb)",
      ),
      job(
        "j2",
        "notifications.send_digest",
        "retrying",
        "SMTPServerDisconnected: Connection unexpectedly closed",
        2,
      ),
      job("j3", "services.sync", "dead", "ConnectionRefusedError: [Errno 111] Connection refused"),
      job("j4", "identity.password_reset_send", "retrying", "KeyError: 'email'", 3),
      job("j5", "media.images_backfill", "dead", "OSError: [Errno 28] No space left on device"),
      job(
        "j6",
        "gamification.reckoning",
        "dead",
        "IntegrityError: duplicate key value violates unique constraint « progress_pkey »",
      ),
    ],
    kinds: [],
  },
};

for (const width of WIDTHS) {
  test(`the failed jobs with a selection at ${width} px`, async ({ page }) => {
    await openAdmin(page, width, "/admin/observability/runtime", async (p) => {
      await p.route("**/api/v1/admin/observability/runtime", (route) => route.fulfill(json(RUNTIME)));
      await p.route("**/api/v1/admin/observability/logs**", (route) =>
        route.fulfill(json({ items: [], sources: null })),
      );
    });
    await expect(page.getByRole("checkbox", { name: /« services\.sync »/ })).toBeVisible();
    await tickTwo(page, /« media\.fetch_image »/, /« services\.sync »/);
    await expectCleanList(page, "/admin/observability/runtime", "runtime", width);
  });
}
