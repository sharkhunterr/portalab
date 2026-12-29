import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { beforeAll, describe, expect, it, vi } from "vitest";

// Issue 548: the TV plays the library's streams in its own players (/tv/watch…), shows the season's and the
// trending titles the library holds, a series' episodes in its sheet, and searches the library from the sofa.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import MediaCenter from "../../../src/features/mediacenter/MediaCenter";
import { json } from "../../support/fake-api";

const card = (id: string, title: string, kind = "movie") => ({
  id,
  kind,
  title,
  year: 2000,
  available: true,
  image_id: null,
});

function serve(routes: Record<string, unknown>) {
  const asked: URL[] = [];
  const sent: { method: string; path: string; body: unknown }[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method !== "GET") {
      const text = await request.text();
      sent.push({ method: request.method, path: url.pathname, body: text ? JSON.parse(text) : null });
      return json(200, {});
    }
    // issue 548: the apps opened by the administrator, unless a test says otherwise
    const answer =
      routes[url.pathname] ??
      (url.pathname === "/api/v1/media/apps"
        ? { enabled: true }
        : url.pathname === "/api/v1/me/permissions"
          ? { permissions: ["media.read"], roles: [] }
          : undefined);
    if (typeof answer === "function") return json(200, (answer as (u: URL) => unknown)(url));
    if (answer !== undefined) return json(200, answer);
    // a title's parts the test does not tell: nothing known
    const part = /^\/api\/v1\/media\/[^/]+\/(collection|journey|reviews|extras|metadata|leaving)$/.exec(
      url.pathname,
    )?.[1];
    if (part === "extras") return json(200, { videos: [], images: [], background: [] });
    if (part) return json(200, part === "metadata" ? {} : null);
    return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
  };
  return { asked, sent };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(at: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/tv/*" element={<MediaCenter variant="tv" />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: () => Promise.resolve(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => {} });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => {} });
});

describe("the TV", () => {
  it("puts the live TV channels first on its home, one opening over the whole screen", async () => {
    const now = Date.now();
    serve({
      "/api/v1/me/permissions": { permissions: ["media.read", "media.play"], roles: [] },
      "/api/v1/media/live": {
        enabled: true,
        reason: null,
        qualities: ["original"],
        channels: [
          {
            key: "C6",
            number: "6",
            name: "RetroToon",
            logo: null,
            airings: [
              {
                title: "Spirit",
                begins_at: new Date(now - 600_000).toISOString(),
                ends_at: new Date(now + 600_000).toISOString(),
                kind: "movie",
                series: null,
                label: null,
                summary: null,
                year: 2002,
                rating: null,
                image: null,
              },
            ],
          },
        ],
      },
    });
    mount("/tv");
    const row = await screen.findByRole("region", { name: "Live TV" });
    fireEvent.click(within(row).getByText("Spirit"));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tv/live/C6"));
  });

  it("is not opened while the administrator has not opened the apps", async () => {
    serve({ "/api/v1/media/apps": { enabled: false } });
    mount("/tv");
    expect(await screen.findByText("The phone and TV apps are not open on this portal.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Back to the portal" }).getAttribute("href")).toBe("/");
  });

  it("plays a film over the whole screen, at its own address", async () => {
    serve({ "/api/v1/media/m-1/player": { item: null } });
    mount("/tv/watch/m-1");
    expect(await screen.findByRole("status", { name: /loading|chargement/i })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: /sections/i })).toBeNull();
  });

  it("shows the season's and the trending titles the library holds — never those to ask for", async () => {
    serve({
      "/api/v1/media/charts": { season: "christmas", kinds: ["movie"] },
      "/api/v1/media/charts/theme": {
        items: [1, 2, 3].map((n) => ({
          kind: "movie",
          title: `Xmas ${n}`,
          card: card(`x-${n}`, `Xmas ${n}`),
        })),
      },
      "/api/v1/media/charts/trending": {
        items: [
          ...[1, 2, 3].map((n) => ({ kind: "movie", title: `Hit ${n}`, card: card(`h-${n}`, `Hit ${n}`) })),
          { kind: "movie", title: "Not here", card: null, route: "/media/discover/movie/9" },
        ],
      },
    });
    mount("/tv");
    const season = await screen.findByRole("region", { name: "The Christmas spirit" });
    expect(within(season).getByText("Xmas 1")).toBeTruthy();
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    expect(within(trending).getByText("Hit 3")).toBeTruthy();
    expect(screen.queryByText("Not here")).toBeNull();
  });

  it("opens a series' page, its episodes in it, and plays one at the TV's address", async () => {
    serve({
      "/api/v1/media/discovery/new": {
        shelf: "new",
        next_action: null,
        items: [card("s-1", "Severance", "series")],
      },
      "/api/v1/media/s-1": { ...card("s-1", "Severance", "series"), genres: [], parent_id: null },
      "/api/v1/media/s-1/sections/info": {
        data: {
          children: [{ id: "se-1", kind: "season", title: "Season 1", position: 1, available: true }],
        },
      },
      "/api/v1/media/se-1/sections/info": {
        data: {
          children: [
            { id: "e-1", kind: "episode", title: "Good News About Hell", position: 1, available: true },
            { id: "e-2", kind: "episode", title: "Half Loop", position: 2, available: true },
          ],
        },
      },
    });
    mount("/tv");
    fireEvent.click(await screen.findByRole("button", { name: /Severance/ }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tv/title/s-1"));
    expect(await screen.findByRole("button", { name: "Play S1 E1" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Half Loop/ }));
    expect(screen.getByTestId("where").textContent).toBe("/tv/watch/e-2");
  });

  it("searches the library from the sofa, with the keyboard on the screen too", async () => {
    const { asked } = serve({
      "/api/v1/media": (url: URL) => ({
        items: url.searchParams.get("q")
          ? [card("a-1", "Alien"), card("a-2", "Alien, the book", "book")].filter(
              (c) =>
                !url.searchParams.get("kind") || url.searchParams.get("kind")?.split(",").includes(c.kind),
            )
          : [],
        next_cursor: null,
      }),
    });
    mount("/tv");
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "alie" } });
    fireEvent.click(screen.getByRole("button", { name: "n" }));
    expect(await screen.findByText("Alien", {}, { timeout: 2000 })).toBeTruthy();
    expect(screen.queryByText("Alien, the book")).toBeNull();
    const last = asked.filter((u) => u.pathname === "/api/v1/media" && u.searchParams.get("q")).at(-1);
    expect(last?.searchParams.get("q")).toBe("alien");
    expect(last?.searchParams.get("kind")).toBe("movie,series,audiobook,game"); // books stay out
  });
});

const FILM = {
  ...card("m-1", "The Castle"),
  overview: "Long ago. ".repeat(40),
  genres: ["Fantasy"],
  parent_id: null,
  position: null,
  age_rating: { age: 12, warnings: ["fear"] },
};
const TOLD = {
  title: "The Castle",
  tagline: "Nobody leaves.",
  overview: "Long ago. ".repeat(40),
  genres: ["Fantasy", "Drama"],
  release_date: "2021-05-04",
  runtime_min: 102,
  vote_average: 7.8,
  vote_count: 4200,
  studios: ["Stone Pictures"],
  countries: ["FR"],
  languages: ["fr"],
  people: [
    { name: "Ada Stone", role: "Director", department: "directing", image: null },
    { name: "Ben Hill", role: "The King", department: "cast", image: null },
    { name: "Cleo Marsh", role: "The Queen", department: "cast", image: null },
  ],
};
const film = (more: Record<string, unknown> = {}) => ({
  "/api/v1/media/m-1": FILM,
  "/api/v1/media/m-1/metadata": TOLD,
  "/api/v1/media/m-1/reviews": {
    object_id: "m-1",
    reviewable: true,
    can_review: true,
    count: 2,
    average: 4.5,
    mine: { rating: 4, comment: "Lovely", at: "2026-01-02T00:00:00Z" },
    items: [{ author: "Nina", author_id: null, rating: 5, comment: "Again!", at: "2026-01-01T00:00:00Z" }],
  },
  ...more,
});

describe("a title's page on the TV", () => {
  it("tells its scores, its length, its date, who made it and what the members think", async () => {
    serve(film());
    mount("/tv/title/m-1");
    expect(await screen.findByRole("heading", { level: 1, name: "The Castle" })).toBeTruthy();
    expect(await screen.findByText("Nobody leaves.")).toBeTruthy();
    const page = document.querySelector(".tv-title__head") as HTMLElement;
    for (const words of [
      /7\.8/,
      /4\.5/,
      /1 h 42/,
      /12\+/,
      /May 4, 2021/,
      /Ada Stone/,
      /Ben Hill, Cleo Marsh/,
    ])
      expect(page.textContent).toMatch(words);
    const cast = screen.getByRole("region", { name: "Cast" });
    expect(within(cast).getByRole("button", { name: /Ben Hill/ }).textContent).toContain("The King");
    expect(screen.getByText("Again!")).toBeTruthy();
    expect(screen.getByText("Stone Pictures")).toBeTruthy();
  });

  it("resumes where I stopped, or plays from the start", async () => {
    serve(
      film({
        "/api/v1/me/media/continue": [
          { object_id: "m-1", kind: "movie", title: "The Castle", percent: 0.5, resume_position_s: 3000 },
        ],
      }),
    );
    mount("/tv/title/m-1");
    expect(await screen.findByRole("button", { name: "From the start" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Resume/ }));
    expect(screen.getByTestId("where").textContent).toBe("/tv/watch/m-1?start=resume");
  });

  it("rates it with the remote, keeping what I wrote", async () => {
    const { sent } = serve(film());
    mount("/tv/title/m-1");
    fireEvent.click((await screen.findAllByRole("button", { name: /My rating: 4\/5/ }))[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Rate it" });
    fireEvent.click(within(dialog).getByRole("button", { name: "5 stars" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.find((s) => s.method === "PUT")).toMatchObject({
      path: "/api/v1/media/m-1/reviews/mine",
      body: { rating: 5, comment: "Lovely" },
    });
  });

  it("reads the whole summary, « back » closing it before leaving the page", async () => {
    serve(film());
    mount("/tv/title/m-1");
    fireEvent.click(await screen.findByRole("button", { name: /^Read more/ }));
    expect(await screen.findByRole("dialog", { name: "The Castle" })).toBeTruthy();
    fireEvent.keyDown(document.activeElement as Element, { key: "GoBack" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.getByTestId("where").textContent).toBe("/tv/title/m-1");
  });
});

describe("what the TV shows is the member's choice", () => {
  it("hides the books until asked for", async () => {
    serve({});
    mount("/tv");
    const tabs = await screen.findByRole("navigation", { name: /sections/i });
    expect(within(tabs).getByRole("button", { name: "Films" })).toBeTruthy();
    expect(within(tabs).queryByRole("button", { name: "Books" })).toBeNull();
  });

  it("shows them once switched on in the TV's settings", async () => {
    const { sent } = serve({});
    mount("/tv/settings");
    const books = await screen.findByRole("switch", { name: /^Books/ });
    expect(books.getAttribute("aria-checked")).toBe("false");
    expect(screen.getByRole("switch", { name: /^Films/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.click(books);
    await waitFor(() => expect(sent.at(-1)?.body).toEqual({ "shell.tv.hiddenKinds": [] }));
    expect(screen.getByRole("switch", { name: /^Books/ }).getAttribute("aria-checked")).toBe("true");
  });
});
