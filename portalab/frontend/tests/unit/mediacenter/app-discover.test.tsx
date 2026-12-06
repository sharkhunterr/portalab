import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 549: the phone app's « Discover » proposes the databases' lists — the season's banner, what is trending
// (numbered), popular and timeless — the library's titles as its cards, the others « to request »: a book asked of
// the team in one gesture, a film on its page; the kinds as chips filter every list.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("../../../src/shell/nav/NavigationProvider", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useNavigationView: () => ({ view: { groups: [{ entries: [] }], sections: [], personal: [] } }),
  };
});

import { DiscoverView } from "../../../src/features/mediacenter/app/DiscoverView";
import { json } from "../../support/fake-api";

const card = (id: string, title: string, kind = "movie") => ({
  id,
  kind,
  title,
  year: 2014,
  available: true,
  image_id: null,
});
const LISTS: Record<string, Record<string, unknown>[]> = {
  theme: [
    { kind: "movie", title: "Le Grinch", year: 2000, creators: [], poster: null, card: card("g", "Le Grinch"), route: null },
  ],
  trending: [
    { kind: "movie", title: "Interstellar", year: 2014, creators: [], poster: null, card: card("i", "Interstellar"), route: null },
    { kind: "movie", title: "Avengers : Doomsday", year: 2026, creators: [], poster: "/doom.jpg", card: null,
      route: "/media/discover/movie/1003596" },
    { kind: "book", title: "Dune", year: 1965, creators: ["Frank Herbert"], poster: null, card: null,
      route: "/media/book?service=s&ref=312460" },
  ],
  popular: [],
  timeless: [
    { kind: "game", title: "Super Metroid", year: 1994, creators: [], poster: null, card: card("m", "Super Metroid", "game"), route: null },
  ],
}; // biome-ignore format: test data

function serve() {
  const asked: URL[] = [];
  const posted: { url: string; body: Record<string, unknown> }[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method === "POST") {
      posted.push({ url: url.pathname, body: (await request.json()) as Record<string, unknown> });
      return json(201, { id: "r1", title: "Dune", state: "pending" });
    }
    if (url.pathname === "/api/v1/media/charts")
      return json(200, { season: "christmas", kinds: ["movie", "series", "book", "game"] });
    const list = url.pathname.match(/^\/api\/v1\/media\/charts\/(\w+)$/)?.[1];
    if (list) {
      const kind = url.searchParams.get("kind") ?? "all";
      const items = (LISTS[list] ?? []).filter((i) => kind === "all" || i.kind === kind);
      return json(200, { name: list, kind, theme: null, items });
    }
    if (url.pathname === "/api/v1/requests/options") return json(200, { kinds: ["book", "game"], known: [] });
    return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
  };
  return { asked, posted };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(at = "/app/discover") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="*" element={<DiscoverView scrolled={false} />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("discover's lists", () => {
  it("shows the season's banner and the lists, the library's titles as its cards, the trending numbered", async () => {
    serve();
    mount();
    const season = await screen.findByRole("region", { name: "The Christmas spirit" });
    expect(await within(season).findByText("Le Grinch")).toBeTruthy();
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    expect(await within(trending).findByText("No. 1")).toBeTruthy();
    expect(within(trending).getAllByText("To request")).toHaveLength(2);
    expect(await screen.findByRole("region", { name: "Timeless" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Popular" })).toBeNull(); // an empty list is not shown
  });

  it("asks the team for a book in one gesture, and leads to a film's page to request it", async () => {
    const { posted } = serve();
    mount();
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    fireEvent.click(await within(trending).findByText("Dune"));
    const sheet = await screen.findByRole("dialog", { name: "Dune" });
    expect(within(sheet).getByText("by Frank Herbert")).toBeTruthy();
    fireEvent.click(await within(sheet).findByRole("button", { name: /Ask the team/ }));
    expect(await within(sheet).findByRole("button", { name: /Request sent/ })).toBeTruthy();
    expect(posted).toHaveLength(1);
    expect(posted[0]?.body).toMatchObject({
      kind: "book",
      title: "Dune",
      creators: ["Frank Herbert"],
      year: 1965,
    });
    fireEvent.click(within(sheet).getByRole("button", { name: /close|fermer/i }));

    fireEvent.click(within(trending).getByText("Avengers : Doomsday"));
    const film = await screen.findByRole("dialog", { name: "Avengers : Doomsday" });
    expect(within(film).queryByRole("button", { name: /Ask the team/ })).toBeNull();
    fireEvent.click(within(film).getByRole("button", { name: /See and request/ }));
    expect(screen.getByTestId("where").textContent).toBe("/media/discover/movie/1003596");
  });

  it("filters every list by the kind chosen", async () => {
    const { asked } = serve();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Books" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/discover?kind=book");
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    expect(await within(trending).findByText("Dune")).toBeTruthy();
    expect(within(trending).queryByText("Interstellar")).toBeNull();
    expect(
      asked.some((u) => u.pathname.endsWith("/charts/timeless") && u.searchParams.get("kind") === "book"),
    ).toBe(true);
    expect(screen.queryByRole("region", { name: "Timeless" })).toBeNull();
  });
});
