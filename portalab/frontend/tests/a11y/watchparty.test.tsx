import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import axe from "axe-core";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Spec 033 — the creation, a party with its deck and its matches, and my parties have no axe violation;
// every control is reachable by keyboard (the deck's answers too: no swipe needed).

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import CreateParty from "../../src/features/media/watchparty/CreateParty";
import PartyPage from "../../src/features/media/watchparty/PartyPage";
import WatchPartiesPage from "../../src/features/media/watchparty/WatchPartiesPage";
import { json } from "../support/fake-api";

const PARTY = "0190f0a0-0000-7000-8000-0000000000aa";
const ME = "0190f0a0-0000-7000-8000-000000000001";
const card = (id: string, title: string) => ({
  id,
  kind: "movie",
  title,
  year: 2010,
  image_id: null,
  genres: [],
  overview: "A story.",
  rating: 7,
  runtime: 95,
  seasons: null,
  age: 0,
});
const summary = {
  id: PARTY,
  kind: "movie",
  state: "open",
  screening_at: "2026-11-21T20:30:00Z",
  creator: { id: ME, display_name: "Zoé" },
  me: { id: ME, state: "joined", answered: 1, total: 3, finished: false },
  participants: 2,
  invited: 0,
  matches: 1,
  chosen: null,
};
const view = {
  ...summary,
  rule_min: null,
  deck_size: 10,
  filters: {},
  can_manage: true,
  household: [],
  participants_list: [
    { id: ME, display_name: "Zoé", state: "joined", finished: false, profile: false },
    { id: "m2", display_name: "Max", state: "invited", finished: false, profile: false },
  ],
  match_list: [{ card: card("c", "Coco"), likes: 2, matched_at: null }],
  result: null,
};

function api(request: Request): Response {
  const url = new URL(request.url).pathname;
  if (url.endsWith("/facets")) {
    return json(200, {
      total: 40,
      genres: [{ key: "comedie", label: "Comédie" }],
      countries: ["FR"],
      languages: [],
      year_min: 1990,
      year_max: 2024,
    });
  }
  if (url.endsWith("/invitable"))
    return json(200, { members: [{ id: "m2", display_name: "Max" }], profiles: [] });
  if (url.endsWith("/preview")) return json(200, { count: 40 });
  if (url.endsWith("/deck"))
    return json(200, { total: 3, answered: 1, cards: [card("a", "Tenet"), card("b", "Dune")] });
  if (url.endsWith("/household/session"))
    return json(200, { enabled: false, owner_id: ME, active_id: ME, must_choose: false, members: [] });
  if (url.endsWith("/watch-parties")) return json(200, { items: [summary] });
  if (url.endsWith(PARTY)) return json(200, view);
  return json(404, { code: "not_found" });
}

function withClient(children: ReactNode, path = "/") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/" element={children} />
          <Route path="/media/watch-parties/:partyId" element={children} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

async function expectAccessible(container: HTMLElement) {
  const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
  expect(results.violations.map((violation) => violation.id)).toEqual([]);
  for (const control of container.querySelectorAll("input, select, textarea, button, a")) {
    if (control.closest("[hidden], [aria-hidden='true']")) continue;
    expect((control as HTMLElement).tabIndex).toBeGreaterThanOrEqual(0);
  }
}

describe("watch parties accessibility", () => {
  it("the creation", async () => {
    fake.handler = api;
    const { container } = render(withClient(<CreateParty />));
    await screen.findByText("40 films of the library match");
    await expectAccessible(container);
  });

  it("a party: deck, matches, people, management", async () => {
    fake.handler = api;
    const { container } = render(withClient(<PartyPage />, `/media/watch-parties/${PARTY}`));
    await screen.findByRole("heading", { name: "Tenet" });
    expect(screen.getByRole("button", { name: "I'd watch it" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Not tonight" })).toBeTruthy();
    await expectAccessible(container);
  });

  it("my parties", async () => {
    fake.handler = api;
    const { container } = render(withClient(<WatchPartiesPage />));
    await screen.findByText(/2 to swipe/);
    await expectAccessible(container);
  });
});
