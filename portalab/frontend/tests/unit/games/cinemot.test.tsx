import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 518: the day's title at three levels — chosen before the first guess; the clues given or unlocked
// by the letters found; the letters given greyed in the row being typed.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  sent: [] as unknown[],
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import type { CinemotView } from "../../../src/features/games/api";
import CinemotPage from "../../../src/features/games/CinemotPage";
import { json } from "../../support/fake-api";

const LEVELS: CinemotView["levels"] = [
  { key: "easy", tries: 8, factor: 1, open: true },
  { key: "normal", tries: 7, factor: 2, open: true },
  { key: "hard", tries: 6, factor: 3, open: true },
];

function view(over: Partial<CinemotView>): CinemotView {
  return {
    id: "s1",
    day: "2026-11-23",
    pattern: [4, 5],
    hints: { kind: "movie", year: 2006, genres: ["Drama"] },
    guesses: [],
    tries: 6,
    status: "playing",
    won: false,
    score: 0,
    level: null,
    levels: LEVELS,
    clues: [],
    points: 0,
    next_at: null,
    left: 0,
    revealed: {},
    ...over,
  };
}

function show(first: CinemotView, chosen: CinemotView) {
  fake.sent = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/games/cinemot") return json(200, first);
    if (path === "/api/v1/games/cinemot/level") {
      fake.sent.push(await request.json());
      return json(200, chosen);
    }
    return json(200, { game: "cinemot", period: "week", entries: [], me: null });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider
        router={createMemoryRouter([{ path: "/games/cinemot", element: <CinemotPage /> }], {
          initialEntries: ["/games/cinemot"],
        })}
      />
    </QueryClientProvider>,
  );
}

afterEach(() => cleanup());

describe("issue 518 — the day's title at three levels", () => {
  it("asks for a level first, then shows its clues and the letters given", async () => {
    const easy = view({
      level: "easy",
      levels: LEVELS.map((l) => ({ ...l, open: l.key === "easy" })),
      tries: 8,
      clues: [
        { key: "director", value: ["Christopher Nolan"] },
        { key: "actor1", value: "Hugh Jackman" },
        { key: "actor2", value: "Christian Bale" },
      ],
      next_at: 3,
      left: 4,
      revealed: { "0": "F", "4": "B" },
    });
    const { container } = show(view({}), easy);
    expect(await screen.findByText("Choose your level")).toBeTruthy();
    expect(screen.getByText(/8 tries · score ×1/)).toBeTruthy();
    expect(container.querySelector(".games-keyboard")).toBeNull(); // no guess before a level
    fireEvent.click(screen.getByRole("button", { name: /^Easy/ }));
    expect(await screen.findByText("Christopher Nolan")).toBeTruthy();
    expect(screen.getByText("Hugh Jackman, Christian Bale")).toBeTruthy();
    expect(screen.getByText(/next clue at 3 points/)).toBeTruthy();
    expect(fake.sent).toEqual([{ level: "easy" }]);
    const given = [...container.querySelectorAll(".games-cinemot__cell[data-given]")].map(
      (c) => c.textContent,
    );
    expect(given).toEqual(["F", "B"]);
    // the easy clues seen: no harder level left, so nothing to change to
    expect(screen.queryByRole("button", { name: "Change level" })).toBeNull();
  });

  it("tells the clue points and the clues unlocked once guessing", async () => {
    const playing = view({
      level: "hard",
      guesses: [{ letters: "FIZZZZZZZ", marks: "ccaaaaaaa" }],
      clues: [{ key: "actor3", value: "Scarlett Johansson" }],
      points: 4,
      next_at: 8,
      left: 4,
    });
    show(playing, playing);
    expect(await screen.findByText("Scarlett Johansson")).toBeTruthy();
    expect(screen.getByText(/4 clue points/)).toBeTruthy();
    expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe("4");
    expect(screen.queryByRole("button", { name: "Change level" })).toBeNull(); // too late
    await waitFor(() => expect(screen.getByText(/Hard ×3/)).toBeTruthy());
  });
});
