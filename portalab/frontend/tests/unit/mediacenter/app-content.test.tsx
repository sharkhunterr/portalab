import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app's contents (news, agenda) and help (tickets, a new ticket, feedback).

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

import {
  AgendaView,
  ArticleView,
  NewsView,
  WikiPageView,
  WikiView,
} from "../../../src/features/mediacenter/app/content";
import {
  FeedbackView,
  NewTicketView,
  SupportView,
  TicketView,
} from "../../../src/features/mediacenter/app/support";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown | ((request: Request) => unknown)>;

function serve(routes: Answers) {
  const asked: URL[] = [];
  const bodies: Array<{ path: string; body: unknown }> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    const answer = routes[`${request.method} ${url.pathname}`] ?? routes[url.pathname];
    if (request.method !== "GET") {
      bodies.push({ path: url.pathname, body: await request.json().catch(() => null) });
      if (answer !== undefined)
        return json(
          200,
          typeof answer === "function" ? (answer as (r: Request) => unknown)(request) : answer,
        );
      return json(200, {});
    }
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, typeof answer === "function" ? (answer as (r: Request) => unknown)(request) : answer);
  };
  return { asked, bodies };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function mount(routes: Array<[string, ReactNode]>, at: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          {routes.map(([path, element]) => (
            <Route key={path} path={path} element={element} />
          ))}
          <Route path="*" element={null} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  fake.entries = [];
});

const ME = {
  id: "u-1",
  login: "noemie",
  display_name: "Noémie",
  has_avatar: false,
  created_at: "2025-03-01T10:00:00Z",
};
const NOW = Date.now();

describe("the news", () => {
  it("lists the news, the first as a large cover, and reads one in place (marked read)", async () => {
    const { bodies } = serve({
      "/api/v1/news/categories": [
        { id: "c-1", key: "life", name: "Portal life", enabled: true, position: 0 },
      ],
      "/api/v1/news": {
        items: [
          {
            id: "n-1",
            slug: "new-server",
            title: "A new server",
            summary: "Faster than ever",
            status: "published",
            category_id: "c-1",
            published_at: new Date(NOW - 3600_000).toISOString(),
            unread: true,
          },
          {
            id: "n-2",
            slug: "old-news",
            title: "Older news",
            summary: "",
            status: "published",
            category_id: null,
            published_at: new Date(NOW - 86400_000 * 3).toISOString(),
            unread: false,
          },
        ],
        next_cursor: null,
      },
      "/api/v1/news/new-server": {
        id: "n-1",
        slug: "new-server",
        title: "A new server",
        summary: "Faster than ever",
        status: "published",
        category_id: "c-1",
        published_at: new Date(NOW - 3600_000).toISOString(),
        unread: true,
        html: "<p>The server is <strong>here</strong>.</p>",
        language: "en",
        source_language: "en",
        is_translation: false,
        translation_missing: false,
        archived: false,
      },
    });
    mount(
      [
        ["/app/news", <NewsView key="list" scrolled={false} />],
        ["/app/news/:slug", <ArticleView key="article" scrolled={false} />],
      ],
      "/app/news",
    );
    const first = await screen.findByRole("button", { name: /A new server/ });
    expect(first.dataset.hero).toBe("true");
    expect(within(first).getByRole("img", { name: "Unread" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Older news/ }).dataset.hero).toBeUndefined();
    fireEvent.click(first);
    expect(screen.getByTestId("where").textContent).toBe("/app/news/new-server");
    expect(await screen.findByRole("heading", { name: "A new server" })).toBeTruthy();
    expect(screen.getByText("here")).toBeTruthy();
    await vi.waitFor(() => expect(bodies.some((b) => b.path === "/api/v1/news/new-server/read")).toBe(true));
  });
});

describe("the agenda", () => {
  it("groups what comes day after day and sets a reminder with the first lead", async () => {
    const today = new Date();
    today.setHours(20, 0, 0, 0);
    const later = new Date(today);
    later.setDate(later.getDate() + 3);
    const { bodies } = serve({
      "/api/v1/calendar": {
        as_of: today.toISOString(),
        lead_options: [30, 60],
        sources: {},
        source_states: {},
        items: [
          {
            source_kind: "community_event",
            source_id: "e-1",
            title: "Movie night",
            type: "event",
            status: "scheduled",
            all_day: false,
            starts_at: new Date(Date.now() + 86400_000 * 3).toISOString(),
            ends_at: null,
            date: null,
            reference_tz: null,
            url_ref: "/community/events",
          },
          {
            source_kind: "media_release",
            source_id: "r-1",
            title: "Dune: Part Three",
            type: "publication",
            category: "movie",
            status: "scheduled",
            all_day: true,
            starts_at: null,
            ends_at: null,
            date: later.toISOString().slice(0, 10),
            reference_tz: null,
            url_ref: null,
          },
          {
            source_kind: "news",
            source_id: "n-1",
            title: "The letter",
            type: "publication",
            status: "published",
            all_day: false,
            starts_at: new Date(Date.now() + 86400_000 * 10).toISOString(),
            ends_at: null,
            date: null,
            reference_tz: null,
            url_ref: "/news/the-letter",
          },
        ],
      },
      "/api/v1/me/calendar/reminders": [],
    });
    mount([["/app/agenda", <AgendaView key="a" scrolled={false} />]], "/app/agenda");
    const night = await screen.findByText("Movie night");
    const day = night.closest("section") as HTMLElement;
    // the same day: the all-day release first, then the evening
    const titles = [...day.querySelectorAll(".mc-item__title")].map((n) => n.textContent);
    expect(titles).toEqual(["Dune: Part Three", "Movie night"]);
    expect(screen.getByText("The letter").closest("section")).not.toBe(day);
    fireEvent.click(within(day).getByRole("button", { name: /Remind me — Movie night/ }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({
        path: "/api/v1/me/calendar/reminders",
        body: { source_kind: "community_event", source_id: "e-1", lead_minutes: 30 },
      }),
    );
    // the news only
    fireEvent.click(screen.getByRole("button", { name: "News" }));
    expect(screen.queryByText("Movie night")).toBeNull();
    expect(screen.getByText("The letter")).toBeTruthy();
  });
});

describe("the agenda's month", () => {
  it("shows the news and incidents gone by, filters the incidents and steps to the month before", async () => {
    const day = 86400_000;
    const item = (over: Record<string, unknown>) => ({
      type: "publication",
      status: "published",
      all_day: false,
      ends_at: null,
      date: null,
      reference_tz: null,
      url_ref: null,
      ...over,
    });
    const { asked } = serve({
      "/api/v1/calendar": {
        as_of: new Date().toISOString(),
        lead_options: [60],
        sources: {},
        source_states: {},
        items: [
          item({
            source_kind: "news",
            source_id: "n-1",
            title: "Releases of the week",
            starts_at: new Date(Date.now() - 2 * day).toISOString(),
            url_ref: "/news/releases",
          }),
          item({
            source_kind: "incident",
            source_id: "i-1",
            category: "major",
            type: "incident",
            status: "resolved",
            title: "INC-0020 · RomM is not responding",
            starts_at: new Date(Date.now() - 3 * day).toISOString(),
            ends_at: new Date(Date.now() - 2 * day + 3600_000).toISOString(),
            url_ref: "/incidents/i-1",
          }),
        ],
      },
      "/api/v1/me/calendar/reminders": [],
    });
    mount([["/app/agenda", <AgendaView key="a" scrolled={false} />]], "/app/agenda");
    expect(await screen.findByText("Releases of the week")).toBeTruthy();
    // an incident over and done: on its day, never « ongoing »
    expect(screen.getByText("INC-0020 · RomM is not responding")).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Happening now" })).toBeNull();
    // the whole month asked, from its first day
    const first = new Date();
    first.setDate(1);
    first.setHours(0, 0, 0, 0);
    const calendarAsks = () => asked.filter((u) => u.pathname === "/api/v1/calendar");
    expect(calendarAsks().some((u) => u.searchParams.get("from") === first.toISOString())).toBe(true);

    // « Today » is always at hand: on this month, it brings today back into view
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    expect(scrolled).toHaveBeenCalledWith({ block: "start", behavior: "smooth" });

    fireEvent.click(screen.getByRole("button", { name: "Incidents" }));
    expect(screen.queryByText("Releases of the week")).toBeNull();
    expect(screen.getByText("INC-0020 · RomM is not responding")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Previous" }));
    const before = new Date(first.getFullYear(), first.getMonth() - 1, 1);
    await vi.waitFor(() =>
      expect(calendarAsks().some((u) => u.searchParams.get("from") === before.toISOString())).toBe(true),
    );
    // from another month, back to this one
    const asksSoFar = calendarAsks().length;
    fireEvent.click(screen.getByRole("button", { name: "Today" }));
    await vi.waitFor(() =>
      expect(
        calendarAsks()
          .slice(asksSoFar)
          .some((u) => u.searchParams.get("from") === first.toISOString()),
      ).toBe(true),
    );
  });
});

describe("the agenda's seasons and releases", () => {
  it("tells a begun campaign « ongoing » on top, and a release with its poster, episode and genres", async () => {
    const day = 86400_000;
    const soon = new Date(Date.now() + 2 * day).toISOString().slice(0, 10);
    serve({
      "/api/v1/calendar": {
        as_of: new Date().toISOString(),
        lead_options: [60],
        sources: {},
        source_states: {},
        items: [
          {
            source_kind: "campaign",
            source_id: "c-1",
            title: "Christmas",
            type: "campaign",
            status: "scheduled",
            all_day: false,
            starts_at: new Date(Date.now() - 5 * day).toISOString(),
            ends_at: new Date(Date.now() + 25 * day).toISOString(),
            date: null,
            reference_tz: null,
            url_ref: "/campaigns/christmas",
          },
          {
            source_kind: "incident",
            source_id: "i-2",
            title: "INC-0022 · Plex is not responding",
            type: "incident",
            category: "major",
            status: "identified",
            all_day: false,
            starts_at: new Date(Date.now() - 2 * 3600_000).toISOString(),
            ends_at: new Date().toISOString(),
            date: null,
            reference_tz: null,
            url_ref: "/incidents/i-2",
          },
          {
            source_kind: "maintenance",
            source_id: "m-1",
            title: "NAS disks swap",
            type: "maintenance",
            status: "active",
            all_day: false,
            starts_at: new Date(Date.now() - 3600_000).toISOString(),
            ends_at: new Date(Date.now() + 2 * 3600_000).toISOString(),
            date: null,
            reference_tz: null,
            url_ref: "/services",
          },
          {
            source_kind: "media_release",
            source_id: "r-2",
            title: "The Institute S02E05",
            type: "publication",
            category: "series",
            status: "scheduled",
            all_day: true,
            starts_at: null,
            ends_at: null,
            date: soon,
            reference_tz: null,
            url_ref: null,
            image: "/api/v1/media/images/p-1",
            episode: "S02E05",
            genres: ["Drama", "Mystery", "Sci-Fi"],
          },
        ],
      },
      "/api/v1/me/calendar/reminders": [],
    });
    mount([["/app/agenda", <AgendaView key="a" scrolled={false} />]], "/app/agenda");
    const now = await screen.findByRole("region", { name: "Happening now" });
    expect(within(now).getByText("Christmas")).toBeTruthy();
    expect(within(now).getByText("Ongoing")).toBeTruthy();
    // pinned in the sticky top, with the incident still open and the maintenance going on
    expect(now.closest("header")).toBeTruthy();
    expect(within(now).getByText("INC-0022 · Plex is not responding")).toBeTruthy();
    expect(within(now).getByText("Identified")).toBeTruthy();
    expect(within(now).getByText("NAS disks swap")).toBeTruthy();
    expect(screen.getAllByText("INC-0022 · Plex is not responding")).toHaveLength(1); // not on its day too
    const show = await screen.findByText("The Institute");
    const row = show.closest("li") as HTMLElement;
    expect(within(row).getByText("S02E05")).toBeTruthy();
    expect(within(row).getByText("Drama")).toBeTruthy();
    expect(within(row).queryByText("Sci-Fi")).toBeNull(); // two genres at most
    expect(row.querySelector("img")?.getAttribute("src")).toBe("/api/v1/media/images/p-1");
  });
});

const TICKET = {
  id: "t-1",
  reference: "SUP-12",
  number: 12,
  title: "Subtitles out of sync",
  state: "waiting_user",
  state_label: "Waiting for you",
  priority: "normal",
  type_key: "help",
  created_at: new Date(NOW - 7200_000).toISOString(),
  updated_at: new Date(NOW - 600_000).toISOString(),
  assignee_id: null,
  requester_id: "u-1",
  service_id: null,
  incident_id: null,
  description: "The subtitles come two seconds late.",
  source: "portal",
  staff: false,
  version: 3,
  tags: [],
  fields: {},
  field_defs: [],
  comments: [
    {
      id: "c-1",
      author_id: "s-1",
      body: "Which episode?",
      created_at: new Date(NOW - 3600_000).toISOString(),
      internal: false,
    },
    {
      id: "c-2",
      author_id: "s-1",
      body: "secret note",
      created_at: new Date(NOW - 3000_000).toISOString(),
      internal: true,
    },
  ],
  attachments: [],
  history: [],
  transitions: [],
  incident_reference: null,
  people: { "s-1": "Sam (support)" },
};

describe("my tickets", () => {
  it("lists mine, the one waiting for me first in sight, and opens its conversation", async () => {
    fake.entries = ["support.tickets", "support.feedback"];
    serve({
      "/api/v1/me": ME,
      "/api/v1/me/tickets": [
        TICKET,
        {
          ...TICKET,
          id: "t-2",
          reference: "SUP-3",
          title: "Old one",
          state: "closed",
          updated_at: new Date(NOW - 86400_000 * 9).toISOString(),
        },
      ],
    });
    mount(
      [
        ["/app/support", <SupportView key="s" scrolled={false} />],
        ["/app/support/:id", <TicketView key="t" scrolled={false} />],
      ],
      "/app/support",
    );
    const row = await screen.findByRole("button", { name: /Subtitles out of sync/ });
    expect(row.textContent).toContain("Waiting for you");
    expect(screen.queryByText("Old one")).toBeNull(); // done ones under « Done »
    expect(screen.getByRole("button", { name: /Send feedback/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(await screen.findByText("Old one")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open a ticket/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/support/new");
  });

  it("shows the conversation as messages (no internal note) and sends a reply", async () => {
    const { bodies } = serve({ "/api/v1/me": ME, "/api/v1/tickets/t-1": TICKET });
    mount([["/app/support/:id", <TicketView key="t" scrolled={false} />]], "/app/support/t-1");
    const thread = await screen.findByRole("list", { name: "Conversation" });
    const bubbles = within(thread).getAllByRole("listitem");
    expect(bubbles[0]?.dataset.mine).toBe("true");
    expect(bubbles[0]?.textContent).toContain("two seconds late");
    expect(bubbles[1]?.dataset.mine).toBeUndefined();
    expect(bubbles[1]?.textContent).toContain("Sam (support)");
    expect(screen.queryByText("secret note")).toBeNull();
    fireEvent.change(screen.getByLabelText("Your message"), { target: { value: "Episode 3" } });
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({ path: "/api/v1/tickets/t-1/comments", body: { body: "Episode 3" } }),
    );
  });

  it("tells who has it, what it is about and what happened, and offers the member's own actions", async () => {
    const { bodies } = serve({
      "/api/v1/me": ME,
      "/api/v1/tickets/types": [{ key: "help", label: "Help", media: false }],
      "/api/v1/tickets/t-1": {
        ...TICKET,
        assignee_id: "s-1",
        assignee_name: "Sam",
        tags: ["subtitles"],
        field_defs: [{ key: "episode", label: "Episode" }],
        fields: { episode: "S01E02" },
        history: [
          {
            seq: 2,
            kind: "assignment",
            data: { to: "s-1" },
            actor_id: null,
            created_at: new Date(NOW - 5000_000).toISOString(),
          },
        ],
        people: { "s-1": "Sam" },
        transitions: [{ key: "close", label: "Close my ticket", comment_required: false }],
      },
    });
    mount([["/app/support/:id", <TicketView key="t" scrolled={false} />]], "/app/support/t-1");
    const details = await screen.findByRole("region", { name: "Details" });
    expect(within(details).getByText("Sam")).toBeTruthy();
    expect(within(details).getByText("S01E02")).toBeTruthy();
    expect(within(details).getByText("subtitles")).toBeTruthy();
    expect(await screen.findByText("Help")).toBeTruthy(); // its kind
    expect(screen.getByText("Assigned to Sam")).toBeTruthy(); // what happened, in the conversation
    expect(screen.queryByText(/No message yet/i)).toBeNull(); // its first words are there
    fireEvent.click(screen.getByRole("button", { name: /Close my ticket/ }));
    await vi.waitFor(() =>
      expect(bodies.some((b) => b.path === "/api/v1/tickets/t-1/transition")).toBe(true),
    );
  });

  it("lets the team read and write internal notes, take the ticket and move it (the administration's view)", async () => {
    const { bodies } = serve({
      "/api/v1/me": { ...ME, id: "s-1", login: "sam", display_name: "Sam" },
      "/api/v1/tickets/t-1": {
        ...TICKET,
        staff: true,
        requester_name: "Noémie",
        people: { "u-1": "Noémie", "s-1": "Sam" },
        transitions: [{ key: "resolve", label: "Resolve", comment_required: false }],
      },
    });
    // the administration's screen names the ticket itself: its address holds it under another name
    mount(
      [["/app/admin/*", <TicketView key="t" scrolled={false} team ticketId="t-1" />]],
      "/app/admin/support/queue/t-1",
    );
    expect(await screen.findByText("secret note")).toBeTruthy(); // the team reads its notes
    const details = screen.getByRole("region", { name: "Details" });
    expect(within(details).getByText("Noémie")).toBeTruthy(); // who asked
    fireEvent.click(screen.getByRole("button", { name: /Assign to me/ }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({ path: "/api/v1/tickets/t-1/assign", body: { assignee_id: "s-1" } }),
    );
    expect(screen.getByRole("button", { name: /Resolve/ })).toBeTruthy();
    const note = screen.getByRole("button", { name: "Internal note" });
    expect(note.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(note);
    expect(note.getAttribute("aria-pressed")).toBe("true");
    fireEvent.change(screen.getByLabelText("Your message"), { target: { value: "Checked the file" } });
    fireEvent.click(screen.getByRole("button", { name: "Add the note" }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({
        path: "/api/v1/tickets/t-1/internal-notes",
        body: { body: "Checked the file" },
      }),
    );
  });

  it("keeps a member's view free of the team's tools, even on a team ticket page", async () => {
    serve({ "/api/v1/me": ME, "/api/v1/tickets/t-1": TICKET });
    mount([["/app/support/:id", <TicketView key="t" scrolled={false} team />]], "/app/support/t-1");
    expect(await screen.findByText("Which episode?")).toBeTruthy();
    expect(screen.queryByText("secret note")).toBeNull();
    expect(screen.queryByRole("button", { name: "Internal note" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Assign to me/ })).toBeNull();
  });

  it("opens a ticket: its kind, a few words, then its page", async () => {
    const { bodies } = serve({
      "/api/v1/tickets/types": [
        { key: "help", label: "I need help", media: false, public: true, fields: [] },
        { key: "media", label: "A media problem", media: true, public: true, fields: [] },
        {
          key: "access",
          label: "Access",
          media: false,
          public: true,
          fields: [{ key: "service", label: "Which service", type: "text", required: false }],
        },
      ],
      "POST /api/v1/tickets": { ...TICKET, id: "t-9" },
    });
    mount(
      [
        ["/app/support/new", <NewTicketView key="n" scrolled={false} />],
        ["/app/support/:id", <output key="t">ticket page</output>],
      ],
      "/app/support/new",
    );
    // the media kind is asked from a title's page, not here
    expect(await screen.findByRole("button", { name: "I need help" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "A media problem" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Access" }));
    fireEvent.change(screen.getByLabelText("Title"), { target: { value: "Cannot sign in to Plex" } });
    fireEvent.change(screen.getByLabelText("Describe the problem"), {
      target: { value: "It says no access." },
    });
    fireEvent.change(screen.getByLabelText("Which service"), { target: { value: "Plex" } });
    fireEvent.click(screen.getByRole("button", { name: "High" }));
    fireEvent.click(screen.getByRole("button", { name: /Open the ticket/ }));
    await vi.waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/app/support/t-9"));
    expect(bodies).toContainEqual({
      path: "/api/v1/tickets",
      body: {
        type_key: "access",
        title: "Cannot sign in to Plex",
        description: "It says no access.",
        priority: "high",
        fields: { service: "Plex" },
      },
    });
  });
});

describe("my feedback", () => {
  it("offers the form I am asked first, sends my answer and thanks", async () => {
    const SURVEY = {
      key: "survey-2026",
      label: "How was the year?",
      description: "",
      kind: "survey",
      fields: [{ key: "mood", label: "Your mood", type: "text", required: true }],
      version: 1,
      requested: true,
    };
    const { bodies } = serve({
      "/api/v1/feedback/forms": [
        SURVEY,
        {
          key: "idea",
          label: "An idea",
          description: "",
          kind: "feature_request",
          fields: [],
          version: 1,
          requested: false,
        },
      ],
      "/api/v1/me/feedback/requests": [{ answered: false, form: SURVEY }],
      "/api/v1/me/feedback": [
        {
          id: "f-1",
          form_key: "idea",
          form_label: "An idea",
          form_version: 1,
          kind: "feature_request",
          status: "reviewed",
          payload: {},
          reply: "Good one, we will do it",
          created_at: new Date(NOW - 86400_000).toISOString(),
          submitter_id: "u-1",
        },
      ],
      "POST /api/v1/feedback": { id: "f-2" },
    });
    mount([["/app/feedback", <FeedbackView key="f" scrolled={false} />]], "/app/feedback");
    const asked = await screen.findByRole("region", { name: /Your opinion is asked/ });
    expect(within(asked).getByText("How was the year?")).toBeTruthy();
    expect(screen.getByText(/Good one, we will do it/)).toBeTruthy();
    fireEvent.click(within(asked).getByRole("button", { name: /How was the year/ }));
    const sheet = await screen.findByRole("dialog", { name: "How was the year?" });
    fireEvent.change(within(sheet).getByLabelText(/Your mood/), { target: { value: "Great" } });
    fireEvent.click(within(sheet).getByRole("button", { name: /Send/ }));
    expect(await screen.findByText("Thank you — the team will read it.")).toBeTruthy();
    expect(bodies).toContainEqual({
      path: "/api/v1/feedback",
      body: { form_key: "survey-2026", values: { mood: "Great" } },
    });
  });
});

describe("the wiki", () => {
  it("asks the pages and their titles in the member's language (the guide is translated)", async () => {
    const { asked } = serve({
      "/api/v1/wiki/tree": [
        {
          id: "p-1",
          slug: "guide-membre",
          title: "Portalab member guide",
          status: "published",
          children: [],
        },
      ],
    });
    mount([["/app/wiki", <WikiView key="w" scrolled={false} />]], "/app/wiki");
    await screen.findByText("Portalab member guide");
    const tree = asked.find((url) => url.pathname === "/api/v1/wiki/tree");
    expect(tree?.searchParams.get("lang")).toBe("en");
  });

  it("reads a page in the member's language", async () => {
    const { asked } = serve({
      "/api/v1/wiki/pages/guide-membre": {
        id: "p-1",
        slug: "guide-membre",
        title: "Portalab member guide",
        html: "<p>Hello</p>",
        updated_at: "2026-12-01T10:00:00Z",
        breadcrumbs: [],
      },
      "/api/v1/wiki/tree": [],
    });
    mount([["/app/wiki/:slug", <WikiPageView key="p" scrolled={false} />]], "/app/wiki/guide-membre");
    await screen.findByText("Hello");
    const page = asked.find((url) => url.pathname === "/api/v1/wiki/pages/guide-membre");
    expect(page?.searchParams.get("lang")).toBe("en");
  });
});
