import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app plays the library's real streams in its own players — a film over the whole screen
// (no tabs), the radio and audiobooks in a bar above the tabs — and its shop shows a front of shelves from one
// cached catalogue, filtered in the phone.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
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
      view: { groups: [{ entries: fake.entries.map((key) => ({ key })) }], sections: [], personal: [] },
    }),
  };
});

import { closeBook, currentChapter, openBook } from "../../../src/features/media/listen/store";
import { closeRadio } from "../../../src/features/media/radio/store";
import { AppShell } from "../../../src/features/mediacenter/app/AppShell";
import { NowPlaying, RadioCard } from "../../../src/features/mediacenter/app/players";
import { ShopView } from "../../../src/features/mediacenter/app/shop";
import { json } from "../../support/fake-api";

function serve(routes: Record<string, unknown>) {
  const asked: URL[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    const answer = routes[`${request.method} ${url.pathname}`] ?? routes[url.pathname];
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, answer);
  };
  return { asked };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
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

beforeAll(() => {
  // the test browser plays nothing: a play that resolves at once
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: () => Promise.resolve(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => {} });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => {} });
});

afterEach(() => {
  fake.entries = [];
  closeRadio();
});

describe("a film in the app", () => {
  it("plays over the whole screen, without the tabs", async () => {
    serve({ "/api/v1/media/m-1/player": { item: null } });
    mount(<AppShell />, "/app/watch/m-1", "/app/*");
    expect(await screen.findByRole("status", { name: /loading|chargement/i })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Sections" })).toBeNull();
  });
});

describe("the radio", () => {
  const RADIO = {
    available: true,
    on_air: true,
    station: "SUB/WAVE",
    current: { title: "Midnight City", artist: "M83", cover_ref: null },
    upcoming: [{ title: "Intro", artist: "The xx" }],
  };

  it("tunes in from « today »'s card, then shows in the bar and its whole player", async () => {
    serve({ "/api/v1/media/radio": RADIO });
    mount(
      <>
        <RadioCard />
        <NowPlaying />
      </>,
      "/app",
    );
    // a row of its own, titled as the others, the station on its card
    const row = await screen.findByRole("region", { name: "Live radio" });
    expect(within(row).getByRole("heading", { name: "Live radio" })).toBeTruthy();
    expect(within(row).getByText("SUB/WAVE")).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: /Radio — Play/ }));
    const bar = await screen.findByRole("region", { name: "Radio" });
    expect(within(bar).getByText("Midnight City")).toBeTruthy();
    fireEvent.click(within(bar).getByRole("button", { name: /expand|open/i }));
    const player = await screen.findByRole("dialog", { name: "Radio" });
    expect(within(player).getByText("Intro")).toBeTruthy();
  });
});

describe("the shop", () => {
  const product = (key: string, name: string, extra: Record<string, unknown> = {}) => ({
    key,
    name,
    names: {},
    descriptions: {},
    type: "badge",
    category: "looks",
    rarity: "common",
    price_coins: 100,
    owned: false,
    locked: false,
    eligibility: [],
    repeatable: false,
    featured: false,
    state: "published",
    config_required: false,
    ...extra,
  });

  it("asks the server a page at a time: the front's picks, a department's grid, its filters", async () => {
    const items = [
      product("gold", "Golden frame", { discount: { percent: 10, name: "Xmas" }, price_now: 90 }),
      product("neon", "Neon frame", { featured: true }),
      ...Array.from({ length: 40 }, (_, i) => product(`b-${i}`, `Badge ${i}`)),
    ];
    const asked: URL[] = [];
    fake.handler = (request) => {
      const url = new URL(request.url);
      asked.push(url);
      if (url.pathname === "/api/v1/marketplace/products/counts")
        return json(200, [{ type: "badge", category: null, count: 42 }]);
      if (url.pathname === "/api/v1/marketplace/products/page") {
        const pick = url.searchParams.get("pick");
        const q = url.searchParams.get("q");
        const chosen = items.filter(
          (p) =>
            (pick !== "featured" || p.featured) &&
            (pick !== "deal" || "discount" in p) &&
            (!q || p.name.toLowerCase().includes(q)) &&
            !["afford", "soon", "boosters", "mediacards", "free"].includes(pick ?? ""),
        );
        const offset = Number(url.searchParams.get("offset") ?? 0);
        const limit = Number(url.searchParams.get("limit") ?? 24);
        return json(200, { items: chosen.slice(offset, offset + limit), total: chosen.length });
      }
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    mount(<ShopView scrolled={false} />, "/app/shop");
    expect(await screen.findByRole("region", { name: "Spotlight" })).toBeTruthy();
    expect(await screen.findByRole("region", { name: "On sale" })).toBeTruthy();
    // the whole catalogue is never asked
    expect(asked.some((u) => u.pathname === "/api/v1/marketplace/products")).toBe(false);
    expect(
      asked.every((u) => !u.pathname.endsWith("/page") || Number(u.searchParams.get("limit")) <= 24),
    ).toBe(true);
    fireEvent.change(screen.getByPlaceholderText(/search/i), { target: { value: "neon" } });
    expect(await screen.findByText("1 product")).toBeTruthy();
    expect(asked.some((u) => u.pathname.endsWith("/page") && u.searchParams.get("q") === "neon")).toBe(true);
    // the showcase's filters, in a sheet
    fireEvent.click(screen.getByRole("button", { name: /Filters/ }));
    const sheet = await screen.findByRole("dialog", { name: "Filters" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Price, low to high" }));
    await vi.waitFor(() =>
      expect(
        asked.some(
          (u) => u.pathname.endsWith("/page") && (u.searchParams.get("sort") ?? "").startsWith("price"),
        ),
      ).toBe(true),
    );
  });
});

// An audiobook in the app: its chapters cut into the bar, and their list a tap away under the controls — the one
// playing marked, a chapter chosen plays from its start.
describe("an audiobook's chapters", () => {
  const chapter = (index: number, title: string, start: number, end: number) => ({
    index,
    title,
    start_s: start,
    end_s: end,
  });
  const LISTEN = {
    item: {
      title: "Le Petit Prince",
      author: "Saint-Exupéry",
      narrator: null,
      kind: "audiobook",
      external_id: "ab-1",
      codec: "mp3",
      bitrate_kbps: 128,
      duration_s: 3600,
      tracks: [{ index: 0, title: "Le Petit Prince", start_s: 0, duration_s: 3600 }],
      chapters: [
        chapter(0, "Le dessin", 0, 900),
        chapter(1, "L'astéroïde B 612", 900, 2400),
        chapter(2, "Le renard", 2400, 3600),
      ],
    },
    resume: { position_s: 1000, track: 0, percent: 0.28 },
    service_name: "Audiobookshelf",
    synced: true,
    ticket: "t".repeat(40),
  };

  afterEach(() => closeBook());

  it("lists the chapters, the one playing marked, and plays the one chosen", async () => {
    serve({ "/api/v1/media/ab-1/listen": LISTEN });
    mount(<NowPlaying />, "/app");
    await openBook("ab-1", { play: false });
    fireEvent.click(await screen.findByRole("button", { name: "Expand the player" }));
    expect(document.querySelectorAll(".mc-player__mark")).toHaveLength(2);
    const toggleList = screen.getByRole("button", { name: /Chapters/ });
    expect(toggleList.textContent).toContain("2 / 3");
    fireEvent.click(toggleList);
    const playing = screen.getByRole("button", { name: /L'astéroïde B 612/ });
    expect(playing.getAttribute("aria-current")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Le renard/ }));
    await waitFor(() => expect(currentChapter()?.title).toBe("Le renard"));
    expect(screen.queryByRole("button", { name: /Le dessin/ })).toBeNull(); // the list closed
  });
});
