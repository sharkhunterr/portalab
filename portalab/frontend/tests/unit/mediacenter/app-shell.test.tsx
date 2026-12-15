import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app as the portal for its members — its tabs as the menu allows, the portal's links opened
// in the app, my notifications, « today », my requests, the search everywhere.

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
    expect(appPath("/admin/services")).toBeNull();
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
    expect(tabOf("/app")).toBe("home");
    expect(tabOf("/app/title/x")).toBe("media");
    expect(tabOf("/app/news/x")).toBe("community");
    expect(tabOf("/app/shop/owned")).toBe("play");
    expect(tabOf("/app/support/new")).toBe("me");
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
    expect(labels).toEqual(["Home", "Media", "Shop", "Me"]);
    fireEvent.click(within(dock).getByRole("button", { name: "Media" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/media");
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

describe("the search everywhere", () => {
  it("finds the portal's pages too, and opens them in the app", async () => {
    fake.entries = ["search.page"];
    serve({
      "POST /api/v1/search": {
        groups: [
          {
            kind: "wiki",
            label_key: "search.kind.wiki",
            state: "ok",
            next_cursor: null,
            facets: [],
            items: [
              {
                id: "w-1",
                kind: "wiki",
                title: "How to ask for a film",
                url_ref: "/wiki/ask-a-film",
                score: 1,
                matched_by: "exact",
                language: "en",
                facets: {},
                snippet: [],
              },
            ],
          },
        ],
        total: 1,
        took_ms: 3,
        request_id: "q",
        semantic: "off",
      },
    });
    mount(<SearchView scrolled={false} />, "/app/search?q=film&kind=everywhere");
    fireEvent.click(await screen.findByRole("button", { name: /How to ask for a film/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/wiki/ask-a-film");
  });
});
