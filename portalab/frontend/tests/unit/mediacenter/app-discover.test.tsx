import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 549: the phone app's « Discover » proposes the databases' lists — the season's banner, what is trending
// (numbered), popular and timeless — the library's titles as its cards, the others « to request »: a book asked of
// the team in one gesture, a film on its page; the kinds as chips filter every list. Issue 659: those chips are the
// media tab's own, shared by its four pages — picked on « Discover », kept on « Library ».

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

import { ChartView } from "../../../src/features/mediacenter/app/charts";
import { DiscoverView } from "../../../src/features/mediacenter/app/DiscoverView";
import { KindPicking } from "../../../src/features/mediacenter/app/kindFilters";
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
  provider: [
    { kind: "series", title: "Lupin", year: 2021, creators: [], poster: null, card: card("l", "Lupin", "series"), route: null },
  ],
}; // biome-ignore format: test data
// issue 629: the rails made for me
const RAILS = [
  { key: "person:christopher nolan", type: "person", name: "Christopher Nolan", slot: "top", items: [card("t", "Tenet")] },
  { key: "hot:scifi", type: "hot", name: "scifi", slot: "middle", items: [card("d", "Dune")] },
  { key: "server", type: "server", name: null, slot: "middle", items: [card("o", "Oppenheimer")] },
  { key: "rewatch", type: "rewatch", name: null, slot: "bottom", items: [card("p", "Le Prestige")] },
  { key: "saga:empty", type: "saga", name: "Rien", slot: "top", items: [] },
]; // biome-ignore format: test data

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
      return json(200, {
        season: "christmas",
        kinds: ["movie", "series", "book", "game"],
        platforms: ["netflix", "canal"],
        country: "FR",
      });
    if (url.pathname === "/api/v1/me/media/discover/rails")
      return json(200, {
        items: RAILS.filter((r) => url.searchParams.get("kind") === "all" || r.key !== "hot:scifi"),
      });
    const list = url.pathname.match(/^\/api\/v1\/media\/charts\/(\w+)$/)?.[1];
    if (list) {
      const kind = url.searchParams.get("kind") ?? "all";
      const items = (LISTS[list] ?? []).filter((i) => kind === "all" || i.kind === kind);
      return json(200, { name: list, kind, theme: null, items });
    }
    if (url.pathname === "/api/v1/media/genres")
      return json(200, {
        items: [
          {
            key: "comedy",
            count: 1322,
            kinds: { movie: 1023, book: 242, series: 57 },
            shown: [
              { id: "c1", kind: "movie", title: "Le Loup de Wall Street", image_id: "i1" },
              { id: "c2", kind: "book", title: "Astérix", image_id: "i2" },
            ],
          },
          { key: "platform", count: 2666, kinds: { game: 2666 }, shown: [] },
        ],
      });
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
        <KindPicking>
          <Routes>
            <Route path="/app/discover/:chart" element={<ChartView scrolled={false} />} />
            <Route path="*" element={<DiscoverView scrolled={false} />} />
          </Routes>
        </KindPicking>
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

  it("asks the team for a book in one gesture, and opens a film's page in the app or requests it there", async () => {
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
    // a film: « Request » right in the app, or « See » its page — in the app, not the portal
    expect(within(film).getByRole("button", { name: "Request" })).toBeTruthy();
    fireEvent.click(within(film).getByRole("button", { name: "See" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/discover/movie/1003596");
  });

  it("filters every list by the kind chosen", async () => {
    const { asked } = serve();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Books" }));
    expect(screen.getByRole("button", { name: "Books" }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: "All" }).getAttribute("aria-pressed")).toBe("false");
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    expect(await within(trending).findByText("Dune")).toBeTruthy();
    expect(within(trending).queryByText("Interstellar")).toBeNull();
    expect(
      asked.some((u) => u.pathname.endsWith("/charts/timeless") && u.searchParams.get("kind") === "book"),
    ).toBe(true);
    expect(screen.queryByRole("region", { name: "Timeless" })).toBeNull();
  });

  it("opens a list whole from « See all », its kind kept, as a grid", async () => {
    const { asked } = serve();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Films" })); // the rails are the films'
    const trending = await screen.findByRole("region", { name: "Trending this week" });
    fireEvent.click(await within(trending).findByRole("button", { name: /See all/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/discover/trending?kind=movie");
    expect(await screen.findByRole("heading", { name: "Trending this week" })).toBeTruthy();
    expect(await screen.findByText("Interstellar")).toBeTruthy();
    expect(screen.getByText("No. 1")).toBeTruthy();
    const whole = asked.find((u) => u.pathname.endsWith("/charts/trending") && u.searchParams.get("limit"));
    expect(whole?.searchParams.get("limit")).toBe("60");
    expect(whole?.searchParams.get("kind")).toBe("movie");
  });

  it("sends an unknown list back to discover", async () => {
    serve();
    mount("/app/discover/nothing");
    expect(await screen.findByRole("region", { name: "Trending this week" })).toBeTruthy();
    expect(screen.getByTestId("where").textContent).toBe("/app/discover");
  });
});

describe("issue 620 — discover's genres", () => {
  it("shows each genre as a tile — its name, its count, its posters — and opens the library on it", async () => {
    serve();
    mount();
    const genres = await screen.findByRole("region", { name: "Genres" });
    const comedy = await within(genres).findByRole("button", { name: "Comedy, 1,322 titles" });
    expect(comedy.querySelectorAll("img")).toHaveLength(2);
    expect(within(genres).getByRole("button", { name: "Platformer, 2,666 titles" })).toBeTruthy();
    fireEvent.click(comedy);
    expect(screen.getByTestId("where").textContent).toBe("/app/library?genre=comedy");
  });

  it("adds the rails made for me and two streaming platforms' lists, in the portal's country", async () => {
    const { asked } = serve();
    mount();
    const nolan = await screen.findByRole("region", { name: "Because you follow Christopher Nolan" });
    expect(within(nolan).getByText("Tenet")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Popular on the server" })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Worth another look" })).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Continue Rien" })).toBeNull(); // an empty rail is not shown
    const netflix = await screen.findByRole("region", { name: "Popular on Netflix" });
    expect(await within(netflix).findByText("Lupin")).toBeTruthy();
    expect(await screen.findByRole("region", { name: "Popular on Canal+" })).toBeTruthy();
    expect(
      asked.some(
        (u) => u.pathname === "/api/v1/media/charts/provider" && u.searchParams.get("theme") === "netflix:FR",
      ),
    ).toBe(true);
    // the genre of the moment leads to the whole of it in the library
    const hot = await screen.findByRole("region", { name: "Genre of the moment: Science fiction" });
    fireEvent.click(within(hot).getByRole("button", { name: /See all/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/library?genre=scifi");
  });

  it("tells no streaming platform for books, and my rails of that kind", async () => {
    const { asked } = serve();
    mount();
    await screen.findByRole("region", { name: "Popular on Netflix" }); // every kind: the platforms told
    asked.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Books" }));
    await screen.findByRole("region", { name: "Popular on the server" });
    expect(screen.queryByRole("region", { name: /Popular on Netflix/ })).toBeNull();
    expect(asked.some((u) => u.pathname === "/api/v1/media/charts/provider")).toBe(false);
    expect(
      asked.some(
        (u) => u.pathname === "/api/v1/me/media/discover/rails" && u.searchParams.get("kind") === "book",
      ),
    ).toBe(true);
  });

  it("asks the genres of the kind chosen and keeps it for the library", async () => {
    const { asked } = serve();
    mount();
    fireEvent.click(await screen.findByRole("button", { name: "Books" }));
    const genres = await screen.findByRole("region", { name: "Genres" });
    fireEvent.click(await within(genres).findByRole("button", { name: /Comedy/ }));
    expect(
      asked.some((u) => u.pathname === "/api/v1/media/genres" && u.searchParams.get("kind") === "book"),
    ).toBe(true);
    expect(screen.getByTestId("where").textContent).toBe("/app/library?genre=comedy&kind=book");
  });
});
