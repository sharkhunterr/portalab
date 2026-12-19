import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 652 — the portal's statistics page tells the libraries themselves under « Server » (as the app does),
// and the whole server's activity is the « Community »'s.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null, { status: 404 }),
  asked: [] as URL[],
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import InsightsPage from "../../../src/features/media/insights/InsightsPage";
import { json } from "../../support/fake-api";

globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
} as unknown as typeof ResizeObserver;

const LIBRARY = {
  period: { key: "30d", start: "2026-10-18T00:00:00Z", end: "2026-11-17T00:00:00Z" },
  category: "all",
  totals: { titles: 40, added: 6, added_before: 4, genres: 7, played: 10 },
  by_kind: [
    { kind: "movie", titles: 30, added: 5 },
    { kind: "game", titles: 10, added: 1 },
  ],
  genres: [{ name: "Drame", titles: 12, added: 2 }],
  platforms: [
    { name: "Super Nintendo", titles: 8 },
    { name: "Game Boy", titles: 2 },
  ],
  added: {
    unit: "day",
    points: [
      { date: "2026-11-15", titles: 0, by_kind: {} },
      { date: "2026-11-16", titles: 6, by_kind: { movie: 5, game: 1 } },
    ],
  },
  years: [
    { year: 1994, titles: 3 },
    { year: 2021, titles: 9 },
  ],
  coverage: [
    { kind: "movie", titles: 30, me: 3, household: null, community: 9 },
    { kind: "game", titles: 10, me: 0, household: null, community: 1 },
  ],
  recent: [{ id: "w-1", title: "Dune", kind: "movie", year: 2021, at: "2026-11-16T10:00:00Z" }],
};

function show(at: string) {
  fake.asked = [];
  fake.handler = (request) => {
    const url = new URL(request.url);
    fake.asked.push(url);
    if (url.pathname === "/api/v1/media/insights/library") return json(200, LIBRARY);
    if (url.pathname === "/api/v1/media/insights/categories")
      return json(200, { categories: ["all", "movies", "live", "requests"] });
    if (url.pathname === "/api/v1/me/media/insights/locked") return json(200, { locked: [] });
    if (url.pathname === "/api/v1/me") return json(200, { household_profiles: 0 });
    return json(404, {});
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider
        router={createMemoryRouter([{ path: "/", element: <InsightsPage /> }], { initialEntries: [at] })}
      />
    </QueryClientProvider>,
  );
}

describe("the libraries' statistics on the portal (issue 652)", () => {
  it("tells the titles, additions, discoveries, genres, consoles, years and latest arrivals", async () => {
    show("/?scope=library");
    expect(await screen.findByText("Additions over time")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Community" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Server", pressed: true })).toBeTruthy();
    expect(screen.getByText("Already discovered")).toBeTruthy();
    expect(screen.getAllByText(/3 out of 30/).length).toBeGreaterThan(0);
    expect(screen.getByText("Drame")).toBeTruthy();
    expect(screen.getByText(/\+2 new/)).toBeTruthy();
    expect(screen.getByText("Super Nintendo")).toBeTruthy();
    expect(screen.getByText(/Busiest year: 2021/)).toBeTruthy();
    expect(screen.getByRole("link", { name: /Dune/ })).toBeTruthy();
    // a library holds no live TV and no requests; the activity's figures are not asked
    expect(screen.queryByRole("button", { name: "Live TV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Requests" })).toBeNull();
    expect(fake.asked.some((u) => u.pathname === "/api/v1/media/insights")).toBe(false);
  });
});
