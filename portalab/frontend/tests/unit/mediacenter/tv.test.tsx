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
  fake.handler = (request) => {
    const url = new URL(request.url);
    asked.push(url);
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
    return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
  };
  return { asked };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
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

  it("opens a series' episodes in its sheet and plays one at the TV's address", async () => {
    serve({
      "/api/v1/media/discovery/new": {
        shelf: "new",
        next_action: null,
        items: [card("s-1", "Severance", "series")],
      },
      "/api/v1/media/s-1/sections/info": {
        data: { children: [{ id: "se-1", kind: "season", title: "Season 1", position: 1 }] },
      },
      "/api/v1/media/se-1/sections/info": {
        data: {
          children: [
            { id: "e-1", kind: "episode", title: "Good News About Hell", position: 1, available: true },
          ],
        },
      },
    });
    mount("/tv");
    fireEvent.click(await screen.findByRole("button", { name: /Severance/ }));
    const sheet = await screen.findByRole("dialog", { name: "Severance" });
    fireEvent.click(await within(sheet).findByRole("button", { name: /Good News About Hell/ }));
    expect(screen.getByTestId("where").textContent).toBe("/tv/watch/e-1");
  });

  it("searches the library from the sofa", async () => {
    const { asked } = serve({
      "/api/v1/media": (url: URL) => ({
        items: url.searchParams.get("q") ? [card("a-1", "Alien")] : [],
        next_cursor: null,
      }),
    });
    mount("/tv");
    fireEvent.click(await screen.findByRole("button", { name: "Search" }));
    fireEvent.change(await screen.findByRole("searchbox"), { target: { value: "alien" } });
    expect(await screen.findByText("Alien", {}, { timeout: 2000 })).toBeTruthy();
    expect(asked.some((u) => u.pathname === "/api/v1/media" && u.searchParams.get("q") === "alien")).toBe(
      true,
    );
  });
});
