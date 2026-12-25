import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 666: a series here in part says « Partially available », how many episodes are here and when the next
// one comes; its list shows the missing episodes and those to come in their place, with their dates.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { episodesOf, type SeriesEpisodes, seasonsOf } from "../../../src/features/media/detail/episodes";
import { RequestJourney } from "../../../src/features/media/detail/Journey";
import { TitleJourney } from "../../../src/features/mediacenter/app/journey";
import { TitlePage } from "../../../src/features/mediacenter/app/TitlePage";
import { Sheet } from "../../../src/features/mediacenter/shared";
import { ShellSlotsProvider } from "../../../src/shell/slots/providers";
import { json } from "../../support/fake-api";

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY).toISOString();
const due = (season: number, episode: number, title: string | null, days: number | null) => ({
  season,
  episode,
  title,
  at: days === null ? null : at(days),
});
const PARTIAL: SeriesEpisodes = {
  here: 2,
  total: 6,
  partial: true,
  missing_count: 1,
  missing: [due(1, 2, "The Letters", -8)],
  coming: [due(1, 4, "Diagon Alley", 6), due(1, 5, null, null), due(2, 1, null, 400)],
};
const journey = (episodes: SeriesEpisodes | null) => ({
  kind: "series",
  available: true,
  request: null,
  manager: { name: "Sonarr", status: "continuing" },
  can_search: false,
  search: null,
  episodes,
  steps: [
    { key: "released", status: "done" },
    {
      key: "available",
      status: "done",
      at: at(-20),
      ...(episodes?.partial ? { detail: "partial", files: episodes.here, expected: episodes.total } : {}),
    },
  ],
});

function show(node: React.ReactNode, episodes: SeriesEpisodes | null) {
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/media/s-1/journey") return json(200, journey(episodes));
    if (path === "/api/v1/media/s-1")
      return json(200, {
        id: "s-1",
        kind: "series",
        title: "Hogwarts",
        available: true,
        fields: {},
        sources: [],
      });
    if (path === "/api/v1/media/s-1/sections/info")
      return json(200, {
        name: "info",
        data: { children: [{ id: "se-1", kind: "season", title: "S1", position: 1, available: true }] },
      });
    if (path === "/api/v1/media/se-1/sections/info")
      return json(200, {
        name: "info",
        data: {
          children: [
            { id: "e-1", kind: "episode", title: "The Boy", position: 1, available: true, duration_s: 3600 },
            { id: "e-3", kind: "episode", title: "The Train", position: 3, available: true },
          ],
        },
      });
    return json(404, {});
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ShellSlotsProvider value={{ ai: { available: false, open: vi.fn() } }}>
        <MemoryRouter initialEntries={["/app/title/s-1"]}>
          <Routes>
            <Route path="/app/title/:id" element={node} />
          </Routes>
        </MemoryRouter>
      </ShellSlotsProvider>
    </QueryClientProvider>,
  );
}

describe("a series partially available", () => {
  it("says so in the app's header, with the next episode", async () => {
    show(<TitleJourney id="s-1" title="Hogwarts" />, PARTIAL);
    const heading = await screen.findByRole("heading", { name: /Partially available/ });
    expect(heading.textContent).toMatch(/2\/6 episodes · next on /);
    expect(document.querySelector('.mc-journey__dot[data-status="partial"]')).toBeTruthy();
    const steps = [...document.querySelectorAll(".mc-journey__step")];
    expect(steps.at(-1)?.textContent).toContain("Partially available");
    expect(steps.at(-1)?.textContent).toContain("2 / 6 episodes");
  });

  it("stays « Available » when only another season is announced, and tells when", async () => {
    show(<TitleJourney id="s-1" title="Hogwarts" />, {
      ...PARTIAL,
      partial: false,
      missing_count: 0,
      missing: [],
      coming: [due(2, 1, null, 400)],
    });
    const heading = await screen.findByRole("heading", { name: /^Available/ });
    expect(heading.textContent).toMatch(/Season 2 on /);
  });

  it("says it on the portal's page, the dates once the journey is opened", async () => {
    show(<RequestJourney objectId="s-1" title="Hogwarts" />, PARTIAL);
    expect(await screen.findByText("Partially available")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "See the journey" }));
    expect(screen.getByRole("heading", { name: "Episodes to come" })).toBeTruthy();
    expect(screen.getByText(/Season 1 · 4\. Diagon Alley/)).toBeTruthy();
    expect(screen.getByText("Season 1: 1 episode")).toBeTruthy();
  });

  it("lists the missing episodes and those to come in their place", async () => {
    show(<TitlePage scrolled={false} />, PARTIAL);
    await screen.findByText("4. Diagon Alley");
    const rows = [...document.querySelectorAll(".mc-episode")];
    expect(rows.map((r) => r.querySelector("strong")?.textContent)).toEqual([
      "1. The Boy",
      "2. The Letters",
      "3. The Train",
      "4. Diagon Alley",
      "5. Episode 5",
    ]);
    expect(rows[1]?.textContent).toMatch(/Aired on .* · not in the library yet/);
    expect(rows[3]?.textContent).toMatch(/Airs on /);
    expect(rows[4]?.textContent).toContain("Date to be announced");
    expect(rows[3]?.querySelector("button")).toBeNull(); // nothing to open yet
    // a season the library has nothing of
    fireEvent.click(screen.getByRole("button", { name: "Season 2" }));
    await waitFor(() => expect(screen.getByText("1. Episode 1")).toBeTruthy());
    expect(document.querySelectorAll(".mc-episode")).toHaveLength(1);
  });
});

describe("the TV", () => {
  it("shows the episodes to come after those here, within reach of the remote, nothing to play", async () => {
    const card = { id: "s-1", kind: "series", title: "Hogwarts", available: true };
    show(<Sheet card={card as never} variant="tv" onClose={vi.fn()} />, PARTIAL);
    const next = (await screen.findByText("4. Diagon Alley")).closest("button");
    expect(next?.getAttribute("aria-disabled")).toBe("true");
    expect(next?.hasAttribute("data-nav")).toBe(true);
    expect(next?.textContent).toMatch(/Airs on /);
    expect(document.querySelectorAll(".mc-tv-episode")).toHaveLength(5);
  });
});

describe("a season's rows", () => {
  const child = (id: string, position: number | null) => ({ id, kind: "episode", position });
  it("keeps the library's own order when nothing is told", () => {
    const own = [child("b", 2), child("a", 1), child("x", null)];
    expect(episodesOf(own, null, 1).map((r) => r.key)).toEqual(["b", "a", "x"]);
    expect(seasonsOf([], undefined)).toEqual([]);
  });
  it("gives an episode of the library not here its date, never twice", () => {
    const rows = episodesOf([child("a", 1), child("b", 2)], PARTIAL, 1);
    expect(rows.map((r) => [r.key, Boolean(r.due)])).toEqual([
      ["a", false],
      ["b", true],
      ["due-1-4", true],
      ["due-1-5", true],
    ]);
  });
});
