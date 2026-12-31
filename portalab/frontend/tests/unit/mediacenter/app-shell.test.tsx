import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app as the portal for its members — its tabs as the menu allows, the portal's links opened
// in the app, my notifications, « today », my requests, the search's « All » (every source, in the app).

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  entries: [] as string[],
  sections: [] as unknown[],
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
        groups: [{ entries: fake.entries.map((key) => ({ key })) }],
        sections: fake.sections,
        personal: [],
      },
    }),
  };
});

import { AppShell, tabOf } from "../../../src/features/mediacenter/app/AppShell";
import { NotificationsView } from "../../../src/features/mediacenter/app/inbox";
import { appPath } from "../../../src/features/mediacenter/app/links";
import { RequestsView } from "../../../src/features/mediacenter/app/mediaTabs";
import { SearchView } from "../../../src/features/mediacenter/app/SearchView";
import { TodayView } from "../../../src/features/mediacenter/app/today";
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

function mount(children: ReactNode, at = "/app", path = "*") {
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

afterEach(() => {
  fake.entries = [];
  fake.sections = [];
});

describe("the portal's addresses in the app", () => {
  it("opens the app's own screen when it has one, the portal's page otherwise", () => {
    expect(appPath("/")).toBe("/app");
    expect(appPath("/media/abc-123")).toBe("/app/title/abc-123");
    expect(appPath("/media/requests")).toBe("/app/requests");
    expect(appPath("/media/watch-parties")).toBeNull();
    // issue 620: a person's page, in the app
    expect(appPath("/media/people/Tom%20Hanks")).toBe("/app/person/Tom%20Hanks");
    expect(appPath("/media/people")).toBeNull();
    expect(appPath("/news/big-update?lang=fr")).toBe("/app/news/big-update?lang=fr");
    expect(appPath("/news/editions/e-1")).toBeNull();
    expect(appPath("/support/tickets/t-9")).toBe("/app/support/t-9");
    expect(appPath("/community/quests")).toBe("/app/play/quests");
    expect(appPath("/marketplace/products/frame-gold")).toBe("/app/shop/product/frame-gold");
    expect(appPath("/admin/services")).toBe("/app/admin/services"); // issue 640
    // issue 548: my settings stay in the app
    expect(appPath("/settings")).toBe("/app/me/settings");
    expect(appPath("/settings/appearance")).toBe("/app/me/settings/appearance");
    expect(appPath("/account")).toBe("/app/me/settings/account");
    expect(appPath("/privacy")).toBe("/app/me/settings/privacy");
    expect(appPath("/settings/unknown")).toBeNull();
    // issue 633: my household's pages, in the app
    expect(appPath("/household")).toBe("/app/household");
    expect(appPath("/household/profiles")).toBe("/app/household/profiles");
    expect(appPath("/household/schedule?profile=u-2")).toBe("/app/household/schedule?profile=u-2");
    expect(appPath("/household/requests")).toBe("/app/household/requests");
    expect(appPath("https://example.org/x")).toBeNull();
    expect(appPath("//evil.example/x")).toBeNull();
  });

  it("knows which tab a screen belongs to", () => {
    expect(tabOf("/app")).toBe("media"); // issue 659: « Today » is off, the media tab is the home
    expect(tabOf("/app/notifications")).toBe("media");
    expect(tabOf("/app/title/x")).toBe("media");
    expect(tabOf("/app/news/x")).toBe("community");
    expect(tabOf("/app/shop/owned")).toBe("me"); // reached from « Mon suivi »
    expect(tabOf("/app/shop/reserve")).toBe("me");
    expect(tabOf("/app/shop/x")).toBe("play");
    expect(tabOf("/app/support/new")).toBe("me");
    expect(tabOf("/app/admin/members")).toBe("admin"); // issue 640
  });
});

describe("the tabs", () => {
  it("show only what the member's menu holds, the play tab as a shop when there is nothing to play", async () => {
    fake.entries = ["marketplace.catalog"];
    serve({});
    mount(<AppShell />, "/app/notifications", "/app/*");
    const dock = await screen.findByRole("navigation", { name: "Sections" });
    const labels = within(dock)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(labels).toEqual(["Media", "Shop", "Me"]);
    fireEvent.click(within(dock).getByRole("button", { name: "Media" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/media");
  });

  it("add the administration for the members who hold some of it (issue 640)", async () => {
    fake.sections = [
      {
        key: "admin",
        label_key: "nav.section.admin",
        audience: "administration",
        entries: [],
        topics: [
          {
            key: "people",
            label_key: "x",
            entries: [{ key: "admin.members", label_key: "nav.admin.members", route: "/admin/members" }],
          },
        ],
      },
    ];
    serve({});
    mount(<AppShell />, "/app/notifications", "/app/*");
    const dock = await screen.findByRole("navigation", { name: "Sections" });
    const labels = within(dock)
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(labels).toEqual(["Media", "Me", "Admin"]);
    fireEvent.click(within(dock).getByRole("button", { name: "Admin" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/admin");
  });
});

describe("my notifications", () => {
  const NOTE = {
    id: "n-1",
    title: "Your request is available",
    body: "Alien is in the library",
    action_url: "/media/m-1",
    kind: "notification",
    priority: "normal",
    category: "media.available",
    read: false,
    archived: false,
    count: 1,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  };

  it("says how much a notification brought (issue 680)", async () => {
    const gains = {
      ...NOTE,
      title: "XP earned",
      body: "Harry Potter (2026)",
      category: "gamification.rewards",
      rewards: [
        { value: "xp", amount: 1250 },
        { value: "coins", amount: 30 },
        { value: "contribution", amount: 5 },
      ],
      streak: 1.5,
    };
    serve({
      "/api/v1/me/notifications": { items: [gains], next_cursor: null, unread: 1 },
      "/api/v1/me/notifications/unread-count": { unread: 1 },
    });
    mount(<NotificationsView scrolled={false} />, "/app/notifications");
    const row = await screen.findByRole("button", { name: /^XP earned/ });
    for (const amount of [/\+1,250/, /\+30/, /\+5/, /×1\.5/]) expect(row).toHaveTextContent(amount);
  });

  it("opens what a notification is about in the app, and marks it read", async () => {
    const { bodies, asked } = serve({
      "/api/v1/me/notifications": { items: [NOTE], next_cursor: null, unread: 1 },
      "/api/v1/me/notifications/unread-count": { unread: 1 },
    });
    mount(<NotificationsView scrolled={false} />, "/app/notifications");
    const today = await screen.findByRole("region", { name: "Today" });
    fireEvent.click(within(today).getByRole("button", { name: /^Your request is available/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/title/m-1");
    await vi.waitFor(() =>
      expect(asked.some((u) => u.pathname === "/api/v1/me/notifications/n-1/read")).toBe(true),
    );
    expect(bodies.length).toBeGreaterThan(0);
  });

  it("marks all read at once", async () => {
    const { asked } = serve({
      "/api/v1/me/notifications": { items: [NOTE], next_cursor: null, unread: 1 },
      "/api/v1/me/notifications/unread-count": { unread: 1 },
    });
    mount(<NotificationsView scrolled={false} />, "/app/notifications");
    fireEvent.click(await screen.findByRole("button", { name: "Mark all as read" }));
    await vi.waitFor(() =>
      expect(asked.some((u) => u.pathname === "/api/v1/me/notifications/read-all")).toBe(true),
    );
  });
});

describe("today", () => {
  it("gives the shortcuts the menu allows, the agenda and the news", async () => {
    fake.entries = ["media.requests", "calendar.page", "news.page"];
    const soon = new Date(Date.now() + 2 * 3600_000).toISOString();
    serve({
      "/api/v1/calendar": {
        as_of: soon,
        items: [
          {
            source_kind: "community_event",
            source_id: "e-1",
            title: "Movie night",
            type: "event",
            status: "scheduled",
            all_day: false,
            starts_at: soon,
            ends_at: null,
            date: null,
            url_ref: "/community/events",
          },
        ],
        lead_options: [15],
        sources: {},
        source_states: {},
      },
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
    mount(<TodayView scrolled={false} />);
    const shortcuts = await screen.findByRole("navigation", { name: "Shortcuts" });
    expect(within(shortcuts).getByRole("button", { name: "Ask for a title" })).toBeTruthy();
    expect(within(shortcuts).queryByRole("button", { name: "Shop" })).toBeNull();
    // one way to ask (no second « My requests »), then the agenda, the news, help and my figures
    expect(within(shortcuts).queryByRole("button", { name: "My requests" })).toBeNull();
    expect(within(shortcuts).getAllByRole("button").length).toBeLessThanOrEqual(6);
    expect(within(shortcuts).getByRole("button", { name: "News" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Movie night/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/community/events");
    fireEvent.click(await screen.findByRole("button", { name: /A big update/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/news/big-update");
  });
});

describe("coming up (issue 620)", () => {
  const release = (over: Record<string, unknown>) => ({
    source_kind: "media_release",
    type: "publication",
    all_day: true,
    starts_at: null,
    ends_at: null,
    date: new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
    url_ref: "/media/insights",
    status: "scheduled",
    release: "digital",
    home_on: null,
    ...over,
  });

  it("leaves out what the library has already, and says a film is in cinemas before it comes home", async () => {
    fake.entries = ["calendar.page"];
    serve({
      "/api/v1/calendar": {
        as_of: new Date().toISOString(),
        items: [
          release({ source_id: "a", title: "Already here", status: "available" }),
          release({ source_id: "b", title: "Avatar 4", release: "cinema", home_on: "2027-03-10" }),
          release({ source_id: "c", title: "Dune 3", release: "cinema" }),
          release({ source_id: "d", title: "Heat 2" }),
        ],
        lead_options: [15],
        sources: {},
        source_states: {},
      },
    });
    mount(<TodayView scrolled={false} />);
    const coming = await screen.findByRole("region", { name: "Coming up" });
    expect(await within(coming).findByText("Heat 2")).toBeTruthy();
    expect(within(coming).queryByText("Already here")).toBeNull();
    const avatar = within(coming).getByRole("button", { name: /Avatar 4/ });
    expect(within(avatar).getByText("In cinemas")).toBeTruthy();
    expect(within(avatar).getByText("To watch at home from 10 Mar")).toBeTruthy();
    const dune = within(coming).getByRole("button", { name: /Dune 3/ });
    expect(within(dune).getByText("At home soon")).toBeTruthy();
    const heat = within(coming).getByRole("button", { name: /Heat 2/ });
    expect(within(heat).queryByText("In cinemas")).toBeNull();
  });
});

describe("my requests", () => {
  it("cancels a pending request after a word of confirmation", async () => {
    fake.entries = ["media.requests"];
    const { asked } = serve({
      "/api/v1/me/media/requests/list": {
        items: [
          {
            request_id: "r-1",
            id: null,
            title: "Dune",
            kind: "movie",
            state: "pending",
            requested_at: new Date().toISOString(),
            image_id: null,
            route: null,
          },
        ],
      },
      "POST /api/v1/media/requests/r-1/cancel": { id: "r-1", state: "cancelled" },
    });
    mount(<RequestsView scrolled={false} />, "/app/requests");
    fireEvent.click(await screen.findByRole("button", { name: "Cancel — Dune" }));
    const sheet = await screen.findByRole("dialog", { name: "Cancel this request?" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() =>
      expect(asked.some((u) => u.pathname === "/api/v1/media/requests/r-1/cancel")).toBe(true),
    );
  });
});

describe("the search's « All »", () => {
  const hit = (
    kind: string,
    id: string,
    title: string,
    url_ref: string,
    facets: Record<string, string> = {},
  ) => ({
    id,
    kind,
    title,
    url_ref,
    score: 1,
    matched_by: "exact",
    language: "en",
    facets,
    snippet: [],
  });
  const group = (kind: string, items: unknown[]) => ({
    kind,
    label_key: `search.kind.${kind}`,
    state: "ok",
    next_cursor: null,
    facets: [],
    items,
  });
  const MEMBER = "01a1041a-945d-7a7e-b623-9562492f53d5";
  const ANSWER = {
    groups: [
      group("wiki", [hit("wiki", "w-1", "How to ask for a film", "/wiki/ask-a-film")]),
      group("person", [
        hit("person", "p-1", "Mark Hamill", "/media/people/Mark%20Hamill", { roles: "cast" }),
      ]),
      group("request", [
        hit("request", "series:4194", "The Clone Wars (2008)", "/media/discover/series/4194", {
          type: "series",
          year: "2008",
        }),
        hit("request", "m-9", "Dune 3 (2026)", "/media/0190aaaa-0000-7000-8000-000000000009", {
          type: "movie",
          year: "2026",
          status: "requested",
        }),
        hit("request", "b-1", "Star Wars (2010)", "/media/book?service=s&id=1", {
          type: "book",
          year: "2010",
          creator: "Aaron Allston, Troy Denning",
        }),
      ]),
      group("users", [hit("users", MEMBER, "Chloé", `/users/${MEMBER}`)]),
      group("news", [hit("news", "n-1", "Star night", "/news/star-night")]),
    ],
    total: 6,
    took_ms: 3,
    request_id: "q",
    semantic: "off",
  };

  it("gathers people, what to ask for, members, news and the wiki — each opening in the app", async () => {
    serve({
      "/api/v1/me/permissions": { permissions: ["search.use"], roles: [] },
      "POST /api/v1/search": ANSWER,
      "/api/v1/media": { items: [], next_cursor: null },
    });
    mount(<SearchView scrolled={false} />, "/app/search?q=star");
    const sections = await screen.findAllByRole("region");
    await vi.waitFor(() =>
      expect(screen.getAllByRole("region").map((r) => r.getAttribute("aria-label"))).toEqual([
        "People",
        "To request",
        "Members",
        "News",
        "Wiki",
      ]),
    );
    expect(sections.length).toBeGreaterThan(0);
    const people = screen.getByRole("region", { name: "People" });
    fireEvent.click(within(people).getByRole("button", { name: /Mark Hamill/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/person/Mark%20Hamill");
  });

  it("asks for a title in a sheet, opens one already asked, and a member's card", async () => {
    serve({
      "/api/v1/me/permissions": { permissions: ["search.use"], roles: [] },
      "POST /api/v1/search": ANSWER,
      "/api/v1/media": { items: [], next_cursor: null },
    });
    mount(<SearchView scrolled={false} />, "/app/search?q=star");
    const toAsk = await screen.findByRole("region", { name: "To request" });
    expect(within(toAsk).getByText("Requested")).toBeTruthy();
    fireEvent.click(within(toAsk).getByRole("button", { name: /The Clone Wars/ }));
    expect(await screen.findByRole("dialog", { name: "The Clone Wars" })).toBeTruthy();
    fireEvent.click(within(toAsk).getByRole("button", { name: /Dune 3/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/title/0190aaaa-0000-7000-8000-000000000009");
  });

  it("offers a book found on Hardcover to ask for, with its author", async () => {
    serve({
      "/api/v1/me/permissions": { permissions: ["search.use"], roles: [] },
      "POST /api/v1/search": ANSWER,
      "/api/v1/media": { items: [], next_cursor: null },
    });
    mount(<SearchView scrolled={false} />, "/app/search?q=star");
    const toAsk = await screen.findByRole("region", { name: "To request" });
    const book = within(toAsk).getByRole("button", { name: /Star Wars/ });
    expect(within(book).getByText(/Aaron Allston · 2010/)).toBeTruthy();
    expect(within(book).queryByText("Requested")).toBeNull();
    fireEvent.click(book);
    expect(await screen.findByRole("dialog", { name: "Star Wars" })).toBeTruthy();
  });

  it("opens a member found in the directory on their card in the app", async () => {
    serve({
      "/api/v1/me/permissions": { permissions: ["search.use"], roles: [] },
      "POST /api/v1/search": ANSWER,
      "/api/v1/media": { items: [], next_cursor: null },
    });
    mount(<SearchView scrolled={false} />, "/app/search?q=star");
    const members = await screen.findByRole("region", { name: "Members" });
    fireEvent.click(within(members).getByRole("button", { name: /Chloé/ }));
    expect(screen.getByTestId("where").textContent).toBe(`/app/community/members/${MEMBER}`);
  });

  it("keeps to the library for a member without the portal's search", async () => {
    serve({ "POST /api/v1/search": ANSWER, "/api/v1/media": { items: [], next_cursor: null } });
    mount(<SearchView scrolled={false} />, "/app/search?q=star");
    expect(await screen.findByText(/Nothing found for/)).toBeTruthy();
    expect(screen.queryByRole("region", { name: "People" })).toBeNull();
  });
});
