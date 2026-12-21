import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 659: the media tab is the app's home (« Today » is off); its kinds are filters one ticks, several at once,
// set up per member (shown or not, ticked by default or not, « All » or not); the portal's alert sits under the
// media tab's top, the running campaign on « Play », the latest news on « Community ».

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  entries: [] as string[],
  signals: [] as unknown[],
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
vi.mock("../../../src/shell/status/signals", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    usePortalSignals: () => ({
      now: Date.now(),
      canRead: false,
      incidents: [],
      week: [],
      announcements: [],
      services: [],
      troubled: 0,
      signals: fake.signals,
      ok: { state: "ok", count: 0, label: "All good", icon: "heart" },
    }),
  };
});

import { AppShell } from "../../../src/features/mediacenter/app/AppShell";
import { CommunityView } from "../../../src/features/mediacenter/app/community";
import { PlayView } from "../../../src/features/mediacenter/app/play";
import { ROWS, rowsOf } from "../../../src/features/mediacenter/shared";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown>;

function serve(routes: Answers) {
  const asked: URL[] = [];
  const saved: unknown[] = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method === "PUT" && url.pathname === "/api/v1/me/preferences") {
      saved.push(await request.json());
      return json(200, {});
    }
    const answer = routes[url.pathname];
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, answer);
  };
  return { asked, saved };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(children: ReactNode, at = "/app/media", path = "/app/*") {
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

const preferences = (filters: unknown) => ({
  "/api/v1/me/preferences": { preferences: [{ key: "shell.app.mediaFilters", value: filters }] },
});
/** The kinds each « new » shelf was asked for. */
const newShelves = (asked: URL[]) =>
  asked.filter((u) => u.pathname === "/api/v1/media/discovery/new").map((u) => u.searchParams.get("kind"));

afterEach(() => {
  fake.entries = [];
  fake.signals = [];
});

describe("the rows of the kinds ticked", () => {
  const every = ["movie", "series", "audiobook", "book", "game"];
  it("are the home's for all of them, a kind's own for one, those kinds together for some", () => {
    expect(rowsOf(every, every)).toBe(ROWS.home);
    expect(rowsOf(["series"], every)).toEqual(ROWS.series);
    const some = rowsOf(["movie", "series"], every);
    expect(some.slice(0, 3)).toEqual([
      { key: "continue", shelf: "continue", kind: "movie,series" },
      { key: "new", shelf: "new", kind: "movie,series" },
      { key: "released", shelf: "released", kind: "movie,series" },
    ]);
    expect(
      some.filter((r) => r.shelf === "new" && r.kind && !r.kind.includes(",")).map((r) => r.kind),
    ).toEqual(["movie", "series"]);
    expect(some.find((r) => r.key === "recommended")?.only).toEqual(["movie", "series"]);
  });
});

describe("the media tab as the app's home", () => {
  it("opens on the media tab, « Today » being off", async () => {
    serve({});
    mount(<AppShell />, "/app");
    await vi.waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/app/media"));
  });
});

describe("the kinds as filters", () => {
  it("shows what the member set up, ticks several at once and never none", async () => {
    const { asked } = serve(
      preferences({
        hidden: ["book", "audiobook", "game"],
        unticked: ["series", "book", "audiobook", "game"], // hidden and not ticked: never in
        all: false,
      }),
    );
    mount(<AppShell />);
    const kinds = await screen.findByRole("group", { name: "Sections" });
    // once the member's setup arrived: books gone, series not ticked
    await vi.waitFor(() => expect(within(kinds).queryByRole("button", { name: "Books" })).toBeNull());
    const buttons = within(kinds)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(buttons).toEqual(["Customize the filters", "Films", "Series"]); // no « All », no books
    expect(within(kinds).getByRole("button", { name: "Series" }).getAttribute("aria-pressed")).toBe("false");
    await vi.waitFor(() => expect(newShelves(asked)).toContain("movie"));

    fireEvent.click(within(kinds).getByRole("button", { name: "Series" }));
    expect(within(kinds).getByRole("button", { name: "Series" }).getAttribute("aria-pressed")).toBe("true");
    await vi.waitFor(() => expect(newShelves(asked)).toContain("movie,series"));

    fireEvent.click(within(kinds).getByRole("button", { name: "Films" }));
    expect(within(kinds).getByRole("button", { name: "Films" }).getAttribute("aria-pressed")).toBe("false");
    // the last one ticked stays ticked
    fireEvent.click(within(kinds).getByRole("button", { name: "Series" }));
    expect(within(kinds).getByRole("button", { name: "Series" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lights « All » alone by default, a kind tapped then being that kind alone, as before", async () => {
    const { asked } = serve({});
    mount(<AppShell />);
    const kinds = await screen.findByRole("group", { name: "Sections" });
    const all = within(kinds).getByRole("button", { name: "All" });
    const films = within(kinds).getByRole("button", { name: "Films" });
    const series = within(kinds).getByRole("button", { name: "Series" });
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(films.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(films);
    expect(all.getAttribute("aria-pressed")).toBe("false");
    expect(films.getAttribute("aria-pressed")).toBe("true");
    expect(series.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(series);
    expect(films.getAttribute("aria-pressed")).toBe("true");
    expect(series.getAttribute("aria-pressed")).toBe("true");
    await vi.waitFor(() => expect(newShelves(asked)).toContain("movie,series"));
    fireEvent.click(all);
    expect(all.getAttribute("aria-pressed")).toBe("true");
    expect(films.getAttribute("aria-pressed")).toBe("false");
    expect(newShelves(asked)).toContain(null); // every kind: the shelf of all of them
  });

  it("are set up in a sheet, saved on the member's account", async () => {
    const { saved } = serve(preferences({ hidden: ["book"], unticked: [], all: true }));
    mount(<AppShell />);
    fireEvent.click(await screen.findByRole("button", { name: "Customize the filters" }));
    const sheet = await screen.findByRole("dialog", { name: "Media filters" });
    const books = within(sheet).getByRole("checkbox", {
      name: "Show the « Books » filter",
    }) as HTMLInputElement;
    await vi.waitFor(() => expect(books.checked).toBe(false));
    fireEvent.click(books);
    await vi.waitFor(() =>
      expect(saved.at(-1)).toEqual({ "shell.app.mediaFilters": { hidden: [], unticked: [], all: true } }),
    );
    fireEvent.click(within(sheet).getByRole("checkbox", { name: "Tick « Series » by default" }));
    await vi.waitFor(() =>
      expect(saved.at(-1)).toEqual({
        "shell.app.mediaFilters": { hidden: [], unticked: ["series"], all: true },
      }),
    );
    const kinds = screen.getByRole("group", { name: "Sections" });
    expect(within(kinds).getByRole("button", { name: "Series" }).getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(within(sheet).getByRole("button", { name: "Reset" }));
    await vi.waitFor(() =>
      expect(saved.at(-1)).toEqual({ "shell.app.mediaFilters": { hidden: [], unticked: [], all: true } }),
    );
  });

  it("keep one kind ticked by default at least", async () => {
    serve(preferences({ hidden: [], unticked: ["series", "audiobook", "book", "game"], all: true }));
    mount(<AppShell />);
    fireEvent.click(await screen.findByRole("button", { name: "Customize the filters" }));
    const sheet = await screen.findByRole("dialog", { name: "Media filters" });
    const films = within(sheet).getByRole("checkbox", {
      name: "Tick « Films » by default",
    }) as HTMLInputElement;
    await vi.waitFor(() => expect(films.disabled).toBe(true));
  });
});

describe("what « Today » held, elsewhere", () => {
  it("puts the portal's alert under the media tab's top", async () => {
    fake.signals = [
      { key: "i-1", state: "incident", tone: "critical", icon: "alert", label: "Plex is down" },
    ];
    serve({});
    mount(<AppShell />);
    const segments = await screen.findByRole("navigation", { name: "Media" });
    const alert = document.querySelector(".mc-today__alert");
    expect(alert?.textContent).toContain("Plex is down");
    if (!alert) return;
    expect(alert.compareDocumentPosition(segments) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(alert.closest(".mc-apptop")).toBeNull();
  });

  it("shows the running campaign on « Play »", async () => {
    fake.entries = ["games.page"];
    serve({
      "/api/v1/me/permissions": { permissions: ["campaigns.read"], roles: [] },
      "/api/v1/campaigns": [
        {
          key: "christmas",
          name: "Christmas",
          description: "",
          status: "live",
          starts_at: new Date(Date.now() - 86_400_000).toISOString(),
          ends_at: new Date(Date.now() + 86_400_000).toISOString(),
          boosts: [],
        },
      ],
    });
    mount(<PlayView scrolled={false} />, "/app/play", "/app/play");
    expect(await screen.findByRole("button", { name: /Christmas/ })).toBeTruthy();
  });

  it("shows the latest news on « Community »", async () => {
    fake.entries = ["news.page"];
    serve({
      "/api/v1/news": {
        items: [
          {
            id: "a-1",
            slug: "big-update",
            title: "A big update",
            summary: "",
            status: "published",
            category_id: null,
            published_at: new Date().toISOString(),
            unread: true,
          },
        ],
        next_cursor: null,
      },
    });
    mount(<CommunityView scrolled={false} />, "/app/community", "/app/community");
    fireEvent.click(await screen.findByRole("button", { name: /A big update/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/news/big-update");
  });
});
