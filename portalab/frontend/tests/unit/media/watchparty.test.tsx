import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Spec 033: « What are we watching? » — the presets and dates, the live count of the creation, the deck
// (buttons, arrow keys, undo, a match told at once).

const fake = vi.hoisted(() => ({
  calls: [] as { method: string; url: string; body: unknown }[],
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { CreateParty } from "../../../src/features/media/watchparty/CreateParty";
import { PartyDeck } from "../../../src/features/media/watchparty/PartyDeck";
import {
  defaultScreening,
  majorities,
  presetFilters,
  tonight,
} from "../../../src/features/media/watchparty/presets";
import { json } from "../../support/fake-api";

const PARTY = "0190f0a0-0000-7000-8000-0000000000aa";
const card = (id: string, title: string) => ({
  id,
  kind: "movie",
  title,
  year: 2010,
  image_id: null,
  genres: ["Comédie"],
  overview: null,
  rating: 7.2,
  runtime: 95,
  seasons: null,
  age: 10,
});

type Route = (request: Request, body: unknown) => Response | Promise<Response>;

function show(element: ReactNode, route: Route) {
  fake.calls = [];
  fake.handler = async (request) => {
    const text = request.method === "GET" ? null : await request.clone().text();
    const body = text ? JSON.parse(text) : null;
    fake.calls.push({ method: request.method, url: new URL(request.url).pathname, body });
    return route(request, body);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: "/", element },
      { path: "/media/watch-parties/:id", element: <p>party page</p> },
    ],
    { initialEntries: ["/"] },
  );
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("spec 033 — presets and dates", () => {
  it("fills the filters of each preset", () => {
    expect(presetFilters("surprise", "movie", 2026)).toEqual({});
    expect(presetFilters("recent", "movie", 2026).year_from).toBe(2023);
    expect(presetFilters("classics", "series", 2026).year_to).toBe(2001);
    expect(presetFilters("short", "movie", 2026)).toEqual({ runtime_max: 100 });
    expect(presetFilters("short", "series", 2026)).toEqual({ seasons_max: 1 });
    expect(presetFilters("family", "movie", 2026).max_age).toBe(10);
  });

  it("offers a majority from just over half, never everyone nor fewer than two", () => {
    expect(majorities(2)).toEqual([]);
    expect(majorities(3)).toEqual([2]);
    expect(majorities(5)).toEqual([3, 4]);
  });

  it("proposes tonight at 20:30, tomorrow once it is too late", () => {
    expect(tonight(new Date(2026, 10, 21, 18, 0))).toBe("2026-11-21T20:30");
    expect(tonight(new Date(2026, 10, 21, 20, 20))).toBe("2026-11-22T20:30");
    expect(defaultScreening(new Date(2026, 10, 21, 18, 10), 2)).toBe("2026-11-21T20:30");
    expect(defaultScreening(new Date(2026, 10, 21, 18, 40), 2)).toBe("2026-11-21T21:00");
  });
});

describe("spec 033 — creating a party", () => {
  it("counts the library titles as the filters change, and goes through who and when", async () => {
    show(<CreateParty />, (request, body) => {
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
      if (url.endsWith("/invitable")) {
        return json(200, { members: [{ id: "m1", display_name: "Max" }], profiles: [] });
      }
      if (url.endsWith("/preview")) {
        const filters = (body as { filters: { runtime_max?: number } }).filters;
        return json(200, { count: filters.runtime_max ? 3 : 40 });
      }
      return json(201, { id: PARTY });
    });
    expect(await screen.findByText("40 films of the library match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Short tonight/ }));
    expect(await screen.findByText("3 films of the library match")).toBeTruthy();
    expect(screen.getByText(/At least 5 titles are needed/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Next/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Surprise me/ }));
    expect(await screen.findByText("40 films of the library match")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    fireEvent.click(await screen.findByRole("button", { name: /Max/ }));
    fireEvent.click(screen.getByRole("button", { name: /Next/ }));
    expect(await screen.findByText("Everyone likes it")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Tomorrow/ }));
    fireEvent.click(screen.getByRole("button", { name: /Start the party/ }));
    expect(await screen.findByText("party page")).toBeTruthy();
    const created = fake.calls.find((c) => c.method === "POST" && c.url === "/api/v1/me/watch-parties");
    expect(created?.body).toMatchObject({ kind: "movie", members: ["m1"], rule_min: null, deck_size: 30 });
  });
});

describe("spec 033 — the deck", () => {
  it("answers with the buttons and the arrow keys, takes the last answer back, tells a match", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const matched = vi.fn();
    let answered = 0;
    show(<PartyDeck partyId={PARTY} onMatch={matched} />, (request, body) => {
      if (request.method === "GET") {
        return json(200, {
          total: 3,
          answered: 0,
          cards: [card("a", "Tenet"), card("b", "Dune"), card("c", "Coco")],
        });
      }
      if (request.method === "DELETE") {
        answered -= 1;
        return json(200, { object_id: "b" });
      }
      answered += 1;
      const liked = (body as { object_id: string; liked: boolean }).object_id === "c";
      return json(200, {
        answered,
        total: 3,
        finished: answered === 3,
        match: liked ? { card: card("c", "Coco"), likes: 2, matched_at: null } : null,
      });
    });
    expect(await screen.findByRole("heading", { name: "Tenet" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "I'd watch it" }));
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(await screen.findByRole("heading", { name: "Dune" })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole("heading", { name: "Dune" }), { key: "ArrowLeft" });
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(fake.calls).toContainEqual({
      method: "POST",
      url: `/api/v1/me/watch-parties/${PARTY}/votes`,
      body: { object_id: "b", liked: false },
    });
    fireEvent.click(await screen.findByRole("button", { name: "Take back « Dune »" }));
    expect(await screen.findByRole("heading", { name: "Dune" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not tonight" }));
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    fireEvent.click(await screen.findByRole("button", { name: "I'd watch it" }));
    await act(async () => {
      vi.advanceTimersByTime(400);
    });
    expect(matched).toHaveBeenCalledWith(expect.objectContaining({ likes: 2 }));
    expect(await screen.findByText(/You're done/)).toBeTruthy();
  });
});
