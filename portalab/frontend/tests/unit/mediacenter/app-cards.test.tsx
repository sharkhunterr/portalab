import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 620: Mediacards in the phone app — where my collection stands, my sealed boosters opened on the shop's
// very stage (torn, then turned), my sets as posters, a set's binder with a card's versions in a sheet.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("../../../src/features/cards/collects", () => ({ useCollectsCards: () => true }));

import { CardSetView, CardsView } from "../../../src/features/mediacenter/app/cards";
import { json } from "../../support/fake-api";

beforeEach(() => {
  // jsdom draws no layout: the stage's rows have nothing to scroll
  HTMLElement.prototype.scrollTo = () => {};
});
afterEach(cleanup);

function card(over: Record<string, unknown>) {
  return {
    id: "c-1",
    set: "s-1",
    set_code: "ALN",
    set_name: "Alien",
    set_size: 2,
    set_kind: "movie",
    year: 1979,
    number: 1,
    kind: "title",
    person: null,
    name: "Alien",
    role: null,
    flavor: null,
    art: null,
    alt_art: null,
    rarity: "common",
    retired: false,
    owned: {},
    ...over,
  };
}

const PACK = {
  id: "p-1",
  source: "quest",
  set: "s-1",
  set_name: "Alien",
  given_at: "2026-12-01T10:00:00Z",
  opened_at: null,
  cards: [],
  count: 2,
};

function serve(routes: Record<string, unknown>) {
  const sent: string[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      sent.push(url.pathname);
      return json(200, routes[`${request.method} ${url.pathname}`] ?? {});
    }
    const answer = routes[url.pathname];
    return json(200, answer === undefined ? [] : answer);
  };
  return { sent };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function mount(children: ReactNode, at: string, path = "*") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path={path} element={children} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const MINE = { unique: 4, copies: 5, sets_started: 1, cards: 40, sets: 3, unopened: 1 };
const SETS = {
  total: 1,
  items: [
    {
      key: "s-1",
      code: "ALN",
      name: "Alien",
      kind: "movie",
      year: 1979,
      poster: null,
      saga: null,
      size: 2,
      owned: 1,
    },
  ],
};

describe("my cards", () => {
  it("show where the collection stands and open a sealed booster on the boosters' stage", async () => {
    const { sent } = serve({
      "/api/v1/me/preferences": { preferences: [] },
      "/api/v1/me/cards": MINE,
      "/api/v1/me/cards/packs": [PACK],
      "/api/v1/cards/sets": SETS,
      "POST /api/v1/me/cards/packs/p-1/open": {
        ...PACK,
        opened_at: "2026-12-06T10:00:00Z",
        cards: [
          card({ id: "c-1", name: "Ellen Ripley", kind: "cast", rarity: "legendary", new: true }),
          card({ id: "c-2", name: "Nostromo", rarity: "common" }),
        ],
      },
    });
    mount(<CardsView scrolled={false} />, "/app/play/cards");
    const hero = await screen.findByRole("region", { name: "My collection" });
    expect(within(hero).getByText("10")).toBeTruthy();
    expect(hero.textContent).toContain("/40");

    // the booster the shop shows, not a button beside a thumbnail
    fireEvent.click(await screen.findByRole("button", { name: /^Open — Alien/ }));
    const stage = await screen.findByRole("dialog", { name: "Opening the Alien" });
    expect(stage.classList.contains("booster-stage")).toBe(true);
    expect(sent).toEqual([]);
    fireEvent.click(within(stage).getByRole("button", { name: "Open the Alien" }));
    await waitFor(() => expect(sent).toContain("/api/v1/me/cards/packs/p-1/open"));
  });

  it("lists my sets and opens one in the app", async () => {
    serve({
      "/api/v1/me/preferences": { preferences: [] },
      "/api/v1/me/cards": MINE,
      "/api/v1/me/cards/packs": [],
      "/api/v1/cards/sets": SETS,
    });
    mount(<CardsView scrolled={false} />, "/app/play/cards");
    const mineChip = await screen.findByRole("button", { name: "My sets" });
    expect(mineChip.getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByText("Tap a booster to open it")).toBeNull();
    fireEvent.click(await screen.findByRole("button", { name: /Alien/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/play/cards/sets/s-1");
  });
});

describe("searching the cards", () => {
  it("finds sets and cards as one types, the boosters and my sets set aside meanwhile", async () => {
    const asked: string[] = [];
    serve({
      "/api/v1/me/preferences": { preferences: [] },
      "/api/v1/me/cards": MINE,
      "/api/v1/me/cards/packs": [PACK],
      "/api/v1/cards/sets": SETS,
      "/api/v1/cards/pool": {
        total: 1,
        countries: [],
        items: [card({ id: "c-9", name: "Ellen Ripley", kind: "cast" })],
      },
    });
    const served = fake.handler;
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname.startsWith("/api/v1/cards/")) asked.push(url.pathname + url.search);
      return served(request);
    };
    mount(<CardsView scrolled={false} />, "/app/play/cards");
    const field = await screen.findByRole("searchbox", { name: "Search the cards" });
    expect(await screen.findByRole("button", { name: /^Open — Alien/ })).toBeTruthy();
    fireEvent.change(field, { target: { value: "ripley" } });
    expect(await screen.findByRole("region", { name: "Card (1)" })).toBeTruthy();
    expect(screen.getByRole("region", { name: "Set (1)" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Open — Alien/ })).toBeNull();
    expect(asked.some((q) => q.startsWith("/api/v1/cards/pool") && q.includes("q=ripley"))).toBe(true);
    expect(asked.some((q) => q.startsWith("/api/v1/cards/sets") && q.includes("q=ripley"))).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Ellen Ripley" }));
    expect(await screen.findByRole("dialog", { name: "Ellen Ripley" })).toBeTruthy();
  });

  it("says when nothing matches", async () => {
    serve({
      "/api/v1/me/preferences": { preferences: [] },
      "/api/v1/me/cards": MINE,
      "/api/v1/me/cards/packs": [],
      "/api/v1/cards/sets": { total: 0, items: [] },
      "/api/v1/cards/pool": { total: 0, countries: [], items: [] },
    });
    mount(<CardsView scrolled={false} />, "/app/play/cards");
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "zzz" } });
    expect(await screen.findByText("Nothing matches “zzz”.")).toBeTruthy();
  });
});

describe("a set", () => {
  const SET = {
    key: "s-1",
    code: "ALN",
    name: "Alien",
    kind: "movie",
    year: 1979,
    poster: null,
    saga: null,
    size: 2,
    owned: 1,
    present: true,
    cards: [
      card({ id: "c-1", name: "Alien", owned: { normal: 2, foil: 1 } }),
      card({ id: "c-2", number: 2, name: "Ellen Ripley", kind: "cast", rarity: "rare" }),
    ],
  };

  it("shows its binder, the missing ones on their own, and a card's versions", async () => {
    serve({ "/api/v1/me/preferences": { preferences: [] }, "/api/v1/cards/sets/s-1": SET });
    mount(<CardSetView scrolled={false} />, "/app/play/cards/sets/s-1", "/app/play/cards/sets/:key");
    expect(await screen.findByRole("heading", { level: 1, name: "Alien" })).toBeTruthy();
    expect(screen.getByText("1 of 2 cards")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Ellen Ripley" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Missing" }));
    expect(screen.queryByRole("button", { name: "Alien" })).toBeNull();
    expect(screen.getByRole("button", { name: "Ellen Ripley" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "All" }));
    fireEvent.click(screen.getByRole("button", { name: "Alien" }));
    const sheet = await screen.findByRole("dialog", { name: "Alien" });
    expect(within(sheet).getByText("3 copies")).toBeTruthy();
    const versions = within(sheet).getAllByRole("button", { pressed: false });
    expect(versions.length).toBeGreaterThan(0);
    // the best one owned is shown first, the owned ones before the others
    const pressed = within(sheet).getByRole("button", { pressed: true });
    expect(pressed.hasAttribute("data-owned")).toBe(true);
  });

  it("says so when the set cannot be shown", async () => {
    fake.handler = async () => json(404, { detail: "missing" });
    mount(<CardSetView scrolled={false} />, "/app/play/cards/sets/nope", "/app/play/cards/sets/:key");
    expect(await screen.findByText("This set can't be shown.")).toBeTruthy();
  });
});
