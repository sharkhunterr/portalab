import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// « Me »'s follow-ups in the phone app: my feed, my reserve, my requests by group (with « soon »), my lists on
// the media tab.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  services: false,
  entries: [] as string[],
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
    useNavigationView: () => ({
      view: {
        groups: [
          {
            entries: [...(fake.services ? ["health.services"] : []), ...fake.entries].map((key) => ({ key })),
          },
        ],
      },
    }),
  };
});

import { DiscoverTitleView } from "../../../src/features/mediacenter/app/discoverTitle";
import { FeedView } from "../../../src/features/mediacenter/app/feed";
import { RequestsView } from "../../../src/features/mediacenter/app/mediaTabs";
import { TasteRail } from "../../../src/features/mediacenter/app/myLists";
import { ReserveView } from "../../../src/features/mediacenter/app/reserve";
import { RowView } from "../../../src/features/mediacenter/shared";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown | ((request: Request) => unknown)>;

function serve(routes: Answers) {
  const asked: URL[] = [];
  const bodies: Array<{ path: string; body: unknown }> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method !== "GET" && !routes[`${request.method} ${url.pathname}`]) {
      bodies.push({ path: url.pathname, body: await request.json().catch(() => null) });
      return json(200, {});
    }
    if (request.method !== "GET") bodies.push({ path: url.pathname, body: null });
    const answer = routes[`${request.method} ${url.pathname}`] ?? routes[url.pathname];
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, typeof answer === "function" ? (answer as (r: Request) => unknown)(request) : answer);
  };
  return { asked, bodies };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(children: ReactNode, at = "/app") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="*" element={children} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  fake.services = false;
  fake.entries = [];
});

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();

describe("my feed", () => {
  it("shows what is announced, what arrived and why, and what I follow — and reads it", async () => {
    const { asked, bodies } = serve({
      "/api/v1/me/media/feed": {
        items: [
          {
            object_id: "o-1",
            kind: "book",
            title: "Retour au pays",
            year: null,
            image_id: null,
            at: ago(1),
            unread: true,
            because: [{ kind: "person", label: "Robin Hobb" }],
            units: [],
          },
        ],
        upcoming: [
          {
            tmdb_id: "1",
            kind: "movie",
            title: "Les Moutons détectives",
            year: 2026,
            role: "voice",
            department: "cast",
            poster: null,
            image_id: null,
            status: "missing",
            object_id: null,
            route: "/media/discover/movie/1",
            cover: null,
            person: "Patrick Stewart",
          },
        ],
        seen_at: ago(5),
      },
      "/api/v1/me/media/follows": {
        items: [{ kind: "person", ref: "Robin Hobb", label: "Robin Hobb", since: ago(30) }],
      },
    });
    mount(<FeedView scrolled={false} />, "/app/feed");
    const arrived = await screen.findByRole("region", { name: "Arrived for you" });
    expect(within(arrived).getByText("Retour au pays")).toBeTruthy();
    expect(within(arrived).getByText(/Robin Hobb/)).toBeTruthy();
    const coming = screen.getByRole("region", { name: "Coming soon" });
    expect(within(coming).getByText(/Patrick Stewart/)).toBeTruthy();
    await vi.waitFor(() => expect(bodies.some((b) => b.path === "/api/v1/me/media/feed/seen")).toBe(true));
    fireEvent.click(screen.getByRole("button", { name: "Stop following Robin Hobb" }));
    await vi.waitFor(() =>
      expect(
        asked.some(
          (u) => u.pathname === "/api/v1/me/media/follows" && u.searchParams.get("ref") === "Robin Hobb",
        ),
      ).toBe(true),
    );
    // not on the server: a sheet to see its page in the app, or to request it right there
    fireEvent.click(within(coming).getByRole("button", { name: /Les Moutons détectives/ }));
    const sheet = await screen.findByRole("dialog", { name: "Les Moutons détectives" });
    expect(within(sheet).getByRole("button", { name: "Request" })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "See" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/discover/movie/1");
  });
});

describe("my sources in my feed", () => {
  it("shows what my sources published, stops one, follows a suggestion and adds one by its address", async () => {
    const { asked, bodies } = serve({
      "/api/v1/me/media/feed": { items: [], upcoming: [], seen_at: null },
      "/api/v1/me/media/follows": { items: [] },
      "/api/v1/me/news/sources": {
        items: [{ id: "s-1", name: "Le blog", kind: "rss", status: "ok", url: "https://blog.example/feed" }],
      },
      "/api/v1/me/news/sources/items": {
        items: [
          {
            id: "n-1",
            title: "Un billet",
            link: "https://blog.example/billet",
            source: "Le blog",
            source_kind: "rss",
            published_at: ago(1),
            picture: null,
            mentions: [],
          },
          {
            id: "n-2",
            title: "Un piège",
            link: "javascript:alert(1)",
            source: "Le blog",
            source_kind: "rss",
            published_at: ago(1),
            picture: null,
            mentions: [],
          },
        ],
      },
      "/api/v1/me/news/suggestions": [
        { name: "Une chaîne", url: "https://youtube.example/c", kind: "youtube" },
      ],
    });
    mount(<FeedView scrolled={false} />, "/app/feed");
    const latest = await screen.findByRole("region", { name: "From my sources" });
    expect(within(latest).getByText("Un billet")).toBeTruthy();
    expect(within(latest).queryByText("Un piège")).toBeNull(); // only a web address opens
    const sources = screen.getByRole("region", { name: "My sources" });
    fireEvent.click(within(sources).getByRole("button", { name: "Follow Une chaîne" }));
    await vi.waitFor(() =>
      expect(bodies.find((b) => b.path === "/api/v1/me/news/sources")?.body).toEqual({
        url: "https://youtube.example/c",
      }),
    );
    fireEvent.click(within(sources).getByRole("button", { name: "Stop following Le blog" }));
    await vi.waitFor(() =>
      expect(asked.some((u) => u.pathname === "/api/v1/me/news/sources/s-1")).toBe(true),
    );
    fireEvent.click(within(sources).getByRole("button", { name: "Add a source" }));
    const sheet = await screen.findByRole("dialog", { name: "Add a source" });
    fireEvent.change(within(sheet).getByLabelText(/address/i), {
      target: { value: "https://podcast.example" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "Follow" }));
    await vi.waitFor(() =>
      expect(bodies.some((b) => (b.body as { url?: string } | null)?.url === "https://podcast.example")).toBe(
        true,
      ),
    );
  });
});

describe("my reserve", () => {
  const PRODUCT = {
    key: "extra-request",
    name: "Extra request",
    type: "consumable",
    descriptions: { en: "One more request this month." },
    rarity: "common",
  };
  it("shows what to use and what waits for my level, and uses one in its sheet", async () => {
    const { bodies } = serve({
      "/api/v1/marketplace/reserve": [
        { product: PRODUCT, quantity: 2, needs_configuration: false, booster: false },
      ],
      "/api/v1/me/marketplace/purchases": [
        {
          id: "p-1",
          product_key: "golden-frame",
          product_name: "Golden frame",
          product_type: "cosmetic",
          state: "locked",
          conditions_snapshot: [{ kind: "min_level", level: 12 }],
        },
      ],
      "/api/v1/marketplace/products": [],
      "/api/v1/me/cards/packs": [],
      "POST /api/v1/marketplace/reserve/extra-request/use": { state: "used" },
    });
    mount(<ReserveView scrolled={false} />, "/app/shop/reserve");
    const use = await screen.findByRole("region", { name: "To use" });
    fireEvent.click(within(use).getByRole("button", { name: /Extra request/ }));
    const sheet = await screen.findByRole("dialog", { name: "Extra request" });
    expect(within(sheet).getByText("One more request this month.")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Use now" }));
    await vi.waitFor(() =>
      expect(bodies.some((b) => b.path === "/api/v1/marketplace/reserve/extra-request/use")).toBe(true),
    );
    expect(await screen.findByText("“Extra request” is used.")).toBeTruthy();
    const waiting = screen.getByRole("region", { name: "Waiting for their level" });
    expect(within(waiting).getByText("Golden frame")).toBeTruthy();
    await vi.waitFor(() =>
      expect(bodies.some((b) => b.path === "/api/v1/marketplace/reserve/seen")).toBe(true),
    );
  });
});

describe("my requests by group", () => {
  it("counts each group as the portal's list does, « soon » among them, the group in the address", async () => {
    fake.entries = ["media.requests"];
    serve({
      "/api/v1/me/media/requests/list": {
        items: [
          { request_id: "r1", title: "Dune", state: "pending", requested_at: ago(2) },
          { request_id: "r2", title: "Heat", state: "processing", requested_at: ago(3) },
          { request_id: "r3", title: "Alien", state: "available", requested_at: ago(9) },
        ],
      },
      "/api/v1/me/media/requests/soon": {
        items: [{ request_id: "r2", title: "Heat", phase: "downloading", progress: 0.4 }],
      },
    });
    mount(<RequestsView scrolled={false} />, "/app/requests?group=approved");
    expect(await screen.findByRole("button", { name: "All · 3" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "On their way · 1" }).getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(screen.queryByText("Dune")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Coming soon · 1" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/requests?group=soon");
    expect(await screen.findByRole("region", { name: "Coming soon" })).toBeTruthy();
  });
});

describe("my lists on the media tab", () => {
  it("keeps to the kind chosen above", async () => {
    serve({
      "/api/v1/me/media/taste/lists/like": {
        items: [
          { id: "c-1", title: "Arrival", kind: "movie" },
          { id: "c-2", title: "Severance", kind: "series" },
        ],
      },
    });
    mount(<TasteRail verdict="like" title="My favourites" kinds={["series"]} />);
    const rail = await screen.findByRole("region", { name: "My favourites" });
    expect(within(rail).getByText("Severance")).toBeTruthy();
    expect(within(rail).queryByText("Arrival")).toBeNull();
  });
});

describe("leaving the library", () => {
  it("shows the titles the cleanup will delete, each saying when", async () => {
    const { asked } = serve({
      "/api/v1/media/discovery/leaving": {
        items: [
          {
            id: "m-1",
            kind: "movie",
            title: "Borderlands",
            year: 2024,
            at: new Date(Date.now() + 3 * DAY).toISOString(),
          },
        ],
      },
    });
    mount(
      <RowView
        row={{ key: "leaving", shelf: "leaving" }}
        variant="app"
        onFocus={() => {}}
        onOpen={() => {}}
      />,
      "/app/media",
    );
    const row = await screen.findByRole("region", { name: "Leaving soon" });
    expect(within(row).getByText("Borderlands")).toBeTruthy();
    // as on the portal's shelf: on its poster, its year under its title
    expect(
      within(row)
        .getByText(/deleted in 3 days/)
        .closest(".mc-card__flag"),
    ).toBeTruthy();
    expect(within(row).getByText("2024")).toBeTruthy();
    expect(asked.some((u) => u.pathname === "/api/v1/media/discovery/leaving")).toBe(true);
  });
});

const SERIES = {
  tmdb_id: "77",
  kind: "series",
  title: "Pluribus",
  year: 2025,
  overview: "A happy world.",
  poster: null,
  backdrop: null,
  rating: 8.1,
  release_date: null,
  status: "partial",
  object_id: null,
  request: null,
  route: "/media/discover/series/77",
  genres: ["Drame"],
  runtime: null,
  tagline: null,
  cast: [{ name: "Rhea Seehorn", character: "Carol", profile: null }],
  trailer: null,
  ids: { tmdb: "77" },
  seasons: [
    { number: 1, name: null, episodes: 9, air_date: "2025-11-07", status: "available" },
    { number: 2, name: null, episodes: 8, air_date: "2026-11-07", status: "unknown" },
  ],
  four_k: false,
  age: 0,
  metadata: {
    studios: ["Sony Pictures Television"],
    countries: ["US"],
    keywords: ["hive mind"],
    certification: "TP",
    people: [
      { name: "Rhea Seehorn", role: "Carol", department: "cast", image: null },
      { name: "Vince Gilligan", role: "Creator", department: "creator", image: null },
    ],
  },
};

describe("a title the library lacks, in the app", () => {
  it("shows its page and asks for the seasons still missing, right here", async () => {
    const { bodies } = serve({
      "/api/v1/media/discover/series/77": SERIES,
      "/api/v1/media/discover-extras": {
        videos: [{ index: 0, kind: "trailer", name: "Official trailer", site: "youtube", youtube: "abc" }],
        images: [],
      },
      "/api/v1/media/discover/series/77/related": {
        items: [
          {
            ...SERIES,
            tmdb_id: "78",
            title: "Severance",
            status: "unknown",
            route: "/media/discover/series/78",
          },
        ],
      },
      "/api/v1/me/media/requests/quota": {
        base_limit: 0,
        base_used: 0,
        base_remaining: 3,
        extra_units: 0,
        period: "month",
        service: null,
      },
      "POST /api/v1/media/requests": (request: Request) => ({ request_id: "r-9", url: request.url }),
    });
    mount(
      <Routes>
        <Route path="/app/discover/:kind/:tmdb" element={<DiscoverTitleView scrolled={false} />} />
      </Routes>,
      "/app/discover/series/77",
    );
    expect(await screen.findByRole("heading", { name: "Pluribus" })).toBeTruthy();
    // as a library title's page: its age (« TP »: for everyone, as on a library title), its sections — the
    // seasons first, where each stands
    expect(screen.getByText("All ages")).toBeTruthy();
    const tabs = screen.getAllByRole("tab").map((tab) => tab.textContent);
    expect(tabs).toEqual(["Seasons", "About", "Cast", "Videos"]);
    expect(screen.getByText("Season 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "About" }));
    expect(screen.getByText("A happy world.")).toBeTruthy();
    expect(screen.getByText("Sony Pictures Television")).toBeTruthy();
    expect(screen.getByText("hive mind")).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Cast" }));
    expect(screen.getByRole("button", { name: /Rhea Seehorn/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Vince Gilligan" })).toBeTruthy();
    fireEvent.click(screen.getByRole("tab", { name: "Videos" }));
    expect(await screen.findByText("Official trailer")).toBeTruthy();
    // titles like it, from the request service
    expect(await screen.findByRole("button", { name: /Severance/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Request" }));
    const sheet = await screen.findByRole("dialog");
    // season 1 is here already: only season 2 can be chosen, and is
    expect(
      within(sheet)
        .getByRole("button", { name: /Season 1/ })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(
      within(sheet)
        .getByRole("button", { name: /Season 2/ })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(await within(sheet).findByText("3 requests left")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Request" }));
    expect(await within(sheet).findByText(/Requested!/)).toBeTruthy();
    expect(bodies.some((b) => b.path === "/api/v1/media/requests")).toBe(true);
  });

  it("opens the library's page once it has the title", async () => {
    serve({ "/api/v1/media/discover/movie/5": { ...SERIES, kind: "movie", seasons: [], object_id: "o-5" } });
    mount(
      <Routes>
        <Route path="/app/discover/:kind/:tmdb" element={<DiscoverTitleView scrolled={false} />} />
        <Route path="/app/title/:id" element={<p>library page</p>} />
      </Routes>,
      "/app/discover/movie/5",
    );
    expect(await screen.findByText("library page")).toBeTruthy();
  });
});
