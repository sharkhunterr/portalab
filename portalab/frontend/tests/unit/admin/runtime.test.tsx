import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 580 — how the portal runs: the processes (a silent worker told), the queues, the failed jobs (their
// log lines, Retry), the latest problems of each process; accessible.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import RuntimeAdmin from "../../../src/features/admin/observability/RuntimeAdmin";
import { json } from "../../support/fake-api";

const now = Date.now();
const iso = (seconds: number) => new Date(now + seconds * 1000).toISOString();

const RUNTIME = {
  full_context: true,
  processes: [
    {
      instance: "web-1:7",
      process: "serve",
      version: "1.15.2",
      started_at: iso(-3600),
      seen_at: iso(-5),
      alive: true,
      facts: {
        rss_bytes: 300 * 1024 * 1024,
        cpu_percent: 3.5,
        threads: 12,
        tasks: 40,
        loop_lag_ms: 2.1,
        pool: {
          size: 5,
          checkedout: 1,
          overflow: 0,
          held: [
            { label: "GET /api/v1/stream", age_s: 340.2 },
            { label: "GET /api/v1/me", age_s: 0.1 },
          ],
        },
      },
    },
    {
      instance: "worker-1:9",
      process: "worker",
      version: "1.15.2",
      started_at: iso(-7200),
      seen_at: iso(-900),
      alive: false,
      facts: { queues: ["default", "health", "bulk"] },
    },
  ],
  jobs: {
    queues: [
      { queue: "bulk", queued: 40, due: 30, oldest_due_seconds: 600, running: 0, retrying: 1, dead: 2 },
    ],
    running: [],
    failed: [
      {
        id: "j1",
        kind: "media.fetch_image",
        queue: "bulk",
        status: "dead",
        attempts: 5,
        max_attempts: 5,
        run_at: iso(-60),
        updated_at: iso(-60),
        locked_by: null,
        correlation_id: "abc123",
        error: "TimeoutError: Plex did not answer",
      },
    ],
    kinds: [
      {
        kind: "media.images_backfill",
        last_success: iso(-1800),
        next_run: iso(1800),
        running: 0,
        retrying: 0,
        dead: 0,
      },
    ],
  },
};

describe("runtime page", () => {
  it("tells the silent worker, the queues, the failed jobs with their logs and Retry", async () => {
    const posted: string[] = [];
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (request.method === "POST") {
        posted.push(url.pathname);
        return json(200, { queued: true });
      }
      if (url.pathname.endsWith("/observability/runtime")) return json(200, RUNTIME);
      if (url.pathname.endsWith("/observability/logs")) {
        const process = url.searchParams.get("process");
        return json(200, {
          items:
            process === "worker"
              ? [
                  {
                    seq: 1,
                    at: iso(-950),
                    process: "worker",
                    level: "ERROR",
                    source: "jobs",
                    message: "job crashed",
                  },
                ]
              : [],
          sources: null,
        });
      }
      return json(404, {});
    };
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <RuntimeAdmin />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Web server")).toBeInTheDocument();
    expect(screen.getByText(/^Silent since/)).toBeInTheDocument();
    expect(screen.getByText("300 MB")).toBeInTheDocument();
    // issue 616: the connection held for minutes is named; the one just taken is not worth it
    expect(screen.getByText("GET /api/v1/stream · 340 s")).toBeInTheDocument();
    expect(screen.queryByText(/GET \/api\/v1\/me ·/)).not.toBeInTheDocument();
    expect(screen.getByText("1 in use of 5 (+0 extra)")).toBeInTheDocument();
    expect(
      screen.getAllByText(
        "The worker is not answering: syncs, covers, e-mails and every background task are stopped",
      ).length,
    ).toBeGreaterThan(0);
    expect(screen.getByText("TimeoutError: Plex did not answer")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Log lines — media.fetch_image" })).toHaveAttribute(
      "href",
      "/admin/observability/logs?correlation=abc123",
    );
    expect(await screen.findByText("job crashed")).toBeInTheDocument();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    const failed = screen.getByRole("table", { name: "Failed jobs" });
    fireEvent.click(within(failed).getByRole("button", { name: "Retry — media.fetch_image" }));
    await waitFor(() => expect(posted).toEqual(["/api/v1/admin/observability/jobs/j1/retry"]));
  });
});
