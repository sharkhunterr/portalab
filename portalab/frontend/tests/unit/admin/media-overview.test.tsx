import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 579 — the media at a glance: titles per kind, ids coverage, synchronizations (running, failing)
// and their history, covers to fetch, media cards; accessible, read only.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import MediaOverviewAdmin from "../../../src/features/admin/media/MediaOverviewAdmin";
import { json } from "../../support/fake-api";

const MEDIA = {
  kinds: [
    { kind: "movie", total: 200, available: 190, posters: 150, with_image: 200 },
    { kind: "game", total: 100, available: 100, posters: 100, with_image: 100 },
    { kind: "episode", total: 900, available: 900, posters: 900, with_image: 900 },
  ],
  coverage: [
    { kind: "movie", scheme: "tmdb", count: 200 },
    { kind: "movie", scheme: "imdb", count: 150 },
    { kind: "game", scheme: "igdb", count: 50 },
  ],
  sources: [{ service_id: "s1", name: "Plex", kinds: { movie: 200, episode: 900 }, titles: 200 }],
  enrichment: [{ provider: "t", name: "TMDB", found: 180, missing: 15, error: 5 }],
  images: { stored: 1150, with_image: 1200, queued: 40, running: 2 },
  recent: { day: 1, week: 12, month: 40 },
};
const SYNCS = {
  services: [
    {
      service_id: "s1",
      name: "Plex",
      connector: "plex",
      state: "enabled",
      sync: {
        status: "running",
        last_success_at: "2026-12-09T08:00:00Z",
        next_run_at: null,
        failures: 0,
        progress: { capability: "media.library", done: 50, total: 200 },
      },
    },
    {
      service_id: "s2",
      name: "RomM",
      connector: "romm",
      state: "enabled",
      sync: { status: "failed", last_success_at: null, next_run_at: null, failures: 3, progress: null },
    },
  ],
  runs: [
    {
      id: "r1",
      service_id: "s2",
      service: "RomM",
      kind: "scheduled",
      capability: "media.library",
      status: "failed",
      started_at: "2026-12-09T07:00:00Z",
      finished_at: "2026-12-09T07:01:00Z",
      added: 0,
      modified: 0,
      removed: 0,
      errored: 0,
      last_error: "RomM did not answer",
    },
  ],
};
const CARDS = {
  sets: [{ kind: "movie", total: 10, present: 9, generated_at: null }],
  cards: [{ kind: "cast", total: 100, pictured: 80, looked_for: 60, cut_out: 40, retired: 2 }],
  copies: 30,
  collectors: 2,
  packs: { given: 12, opened: 10 },
};

describe("media overview", () => {
  it("shows the library, its ids, the syncs and their history, the covers and the cards", async () => {
    const posted: string[] = [];
    fake.handler = (request) => {
      const path = new URL(request.url).pathname;
      if (request.method === "POST") {
        posted.push(path);
        return json(202, { queued: true });
      }
      if (path.endsWith("/admin/media/overview")) return json(200, MEDIA);
      if (path.endsWith("/admin/sync/overview")) return json(200, SYNCS);
      if (path.endsWith("/admin/cards/overview")) return json(200, CARDS);
      return json(404, {});
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MediaOverviewAdmin />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("Titles by kind")).toBeInTheDocument();
    expect(screen.getByText("300")).toBeInTheDocument(); // the works only, episodes apart
    expect(await screen.findByRole("progressbar", { name: "IMDb — 75% (150)" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "IGDB — 50% (50)" })).toBeInTheDocument();
    expect(screen.getByText("42 covers being fetched")).toBeInTheDocument();
    expect(await screen.findByText("Failed (3 times in a row)")).toBeInTheDocument();
    expect(screen.getByText("RomM did not answer")).toBeInTheDocument();
    expect(await screen.findByRole("progressbar", { name: "Cast: 80 of 100 pictured" })).toBeInTheDocument();
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    // issue 576: the covers checked and fetched again on demand
    fireEvent.click(screen.getByRole("button", { name: "Check and fetch the missing covers" }));
    expect(await screen.findByText(/Started: the covers come back/)).toBeInTheDocument();
    expect(posted).toEqual(["/api/v1/admin/media/images/catch-up"]);
  });
});
