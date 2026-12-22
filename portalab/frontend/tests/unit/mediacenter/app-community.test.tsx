import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app's community — the hub (what the menu holds), the leaderboards, the proposals — and
// the household (its access requests answered right there).

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  menu: [] as string[],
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
        groups: [{ key: "main", label_key: "x", entries: fake.menu.map((key) => ({ key, label_key: key })) }],
        sections: [],
        personal: [],
      },
    }),
  };
});

import {
  CommunityView,
  LeaderboardsView,
  ProposalsView,
} from "../../../src/features/mediacenter/app/community";
import { HouseholdView } from "../../../src/features/mediacenter/app/household";
import {
  ProfileScreen,
  ProfilesScreen,
  RequestsScreen,
} from "../../../src/features/mediacenter/app/householdScreens";
import { ScheduleEditor } from "../../../src/features/mediacenter/app/planner";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown | ((request: Request) => unknown)>;

function serve(routes: Answers) {
  const asked: URL[] = [];
  const bodies: Array<{ method: string; path: string; body: unknown }> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method !== "GET") {
      const text = await request.text();
      bodies.push({ method: request.method, path: url.pathname, body: text ? JSON.parse(text) : null });
      const answer = routes[`${request.method} ${url.pathname}`];
      return json(200, answer ?? {});
    }
    const answer = routes[url.pathname];
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, typeof answer === "function" ? (answer as (r: Request) => unknown)(request) : answer);
  };
  return { asked, bodies };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname}</output>;
}

function mount(children: ReactNode, at = "/app/community") {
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
  fake.menu = [];
});

const rank = (n: number, extra: Record<string, unknown> = {}) => ({
  rank: n,
  user_id: `u-${n}`,
  display_name: `Member ${n}`,
  score: 1000 - n * 100,
  me: false,
  new: false,
  anonymous: false,
  ...extra,
});

describe("the community hub", () => {
  it("shows only the parts the member's menu holds, each opening its screen", async () => {
    fake.menu = ["community.events", "community.leaderboards"];
    serve({});
    mount(<CommunityView scrolled={false} />);
    const tiles = await screen.findByRole("navigation", { name: "Community" });
    expect(within(tiles).getByRole("button", { name: "Events" })).toBeTruthy();
    expect(within(tiles).queryByRole("button", { name: "Proposals" })).toBeNull();
    fireEvent.click(within(tiles).getByRole("button", { name: "Events" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/community/events");
  });

  it("puts the leaderboard, then the news, then the buttons, then the members — no tile for those", async () => {
    fake.menu = ["news.page", "community.leaderboards", "community.members", "community.events"];
    serve({
      "/api/v1/news": {
        items: [{ id: "n-1", slug: "hello", title: "Hello", category_id: null, published_at: null }],
        next_cursor: null,
      },
      "/api/v1/community/leaderboards/xp": {
        metric: "xp",
        period: "week",
        state: "ok",
        entries: [rank(1)],
        me: null,
      },
    });
    mount(<CommunityView scrolled={false} />);
    const members = await screen.findByRole("region", { name: "Members" });
    await screen.findByRole("region", { name: "News" });
    const order = [
      screen.getByRole("region", { name: "Leaderboard" }),
      screen.getByRole("region", { name: "News" }),
      screen.getByRole("navigation", { name: "Community" }),
      members,
    ];
    for (let i = 1; i < order.length; i++) {
      const before = order[i - 1] as Node;
      expect(
        before.compareDocumentPosition(order[i] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
    const tiles = screen.getByRole("navigation", { name: "Community" });
    for (const name of ["News", "Leaderboards", "Members"]) {
      expect(within(tiles).queryByRole("button", { name })).toBeNull();
    }
    fireEvent.click(within(members).getByRole("button", { name: /See all/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/community/members");
  });
});

describe("the community hub's life", () => {
  it("shows the new faces and tells a member's repeated doings once", async () => {
    fake.menu = ["community.page"];
    const day = new Date().toISOString().slice(0, 10);
    const quest = (id: string) => ({
      id,
      actor_id: "u-t",
      actor_name: "Thibaut",
      anonymous: false,
      kind: "quest.completed",
      params: { quest: "daily_double_feature" },
      occurred_at: `${day}T08:00:00Z`,
    });
    serve({
      "/api/v1/community/discovery/new_members": {
        key: "new_members",
        state: "available",
        items: [{ id: "u-m", display_name: "Manon", look: null }],
      },
      "/api/v1/community/feed": {
        items: [
          quest("f-1"),
          quest("f-2"),
          quest("f-3"),
          { ...quest("f-4"), actor_id: "u-l", actor_name: "Léa" },
        ],
        next_cursor: null,
      },
      "/api/v1/me/quests": [{ key: "daily_double_feature", kind: "daily", label: "Double feature" }],
    });
    mount(<CommunityView scrolled={false} />);
    const faces = await screen.findByRole("region", { name: "Members" });
    fireEvent.click(within(faces).getByRole("button", { name: /Manon/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/community/members/u-m");
    expect(await screen.findByText("Thibaut completed 3 quests")).toBeTruthy();
    expect(await screen.findByText("Léa completed the quest “Double feature”")).toBeTruthy();
  });
});

describe("the leaderboards", () => {
  it("raises the first three on the podium, ranks the others and pins my own place", async () => {
    serve({
      "/api/v1/community/leaderboards": ["xp", "level"],
      "/api/v1/community/leaderboards/xp": {
        metric: "xp",
        period: "week",
        state: "ok",
        computed_at: null,
        entries: [rank(1), rank(2), rank(3), rank(4)],
        me: rank(9, { user_id: "u-me", display_name: "Noémie", me: true }),
      },
    });
    mount(<LeaderboardsView scrolled={false} />, "/app/community/leaderboards");
    const podium = await screen.findByRole("list", { name: "Podium" });
    const places = within(podium).getAllByRole("listitem");
    expect(places).toHaveLength(3);
    // the winner stands in the middle
    expect(places[1]?.textContent).toContain("Member 1");
    expect(screen.getByText("Member 4")).toBeTruthy();
    expect(screen.getByText("Noémie (you)")).toBeTruthy();
  });
});

const PROPOSAL = {
  id: "p-1",
  title: "A film club",
  kind: "project",
  status: "open",
  body_md: "",
  rendered_html: "<p>Let us watch together</p>",
  tags: [],
  votes: 3,
  my_vote: false,
  mine: false,
  proposer: { id: "u-2", display_name: "Léo" },
  help_wanted: false,
  help_note: null,
  created_at: new Date().toISOString(),
  lifecycle: {},
};

describe("the proposals", () => {
  it("supports a proposal at once, and sends the vote", async () => {
    const { bodies } = serve({ "/api/v1/community/proposals": [PROPOSAL] });
    mount(<ProposalsView scrolled={false} />, "/app/community/proposals");
    const vote = await screen.findByRole("button", { name: "Support — A film club" });
    fireEvent.click(vote);
    expect(vote.getAttribute("aria-pressed")).toBe("true");
    expect(vote.textContent).toContain("4 supporters");
    await vi.waitFor(() =>
      expect(
        bodies.some((b) => b.method === "POST" && b.path === "/api/v1/community/proposals/p-1/vote"),
      ).toBe(true),
    );
  });

  it("writes a new proposal from the floating button", async () => {
    const { bodies } = serve({
      "/api/v1/community/proposals": [],
      "POST /api/v1/community/proposals": { ...PROPOSAL, id: "p-2", status: "open" },
    });
    mount(<ProposalsView scrolled={false} />, "/app/community/proposals");
    fireEvent.click(await screen.findByRole("button", { name: "Propose" }));
    const sheet = await screen.findByRole("dialog", { name: "Propose a project or feature" });
    fireEvent.click(within(sheet).getByRole("button", { name: "Project" }));
    fireEvent.change(within(sheet).getByLabelText("Title"), { target: { value: "Game nights" } });
    fireEvent.change(within(sheet).getByLabelText("Description (Markdown)"), {
      target: { value: "Every Friday" },
    });
    fireEvent.click(within(sheet).getByRole("button", { name: "Submit the proposal" }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({
        method: "POST",
        path: "/api/v1/community/proposals",
        body: { title: "Game nights", body_md: "Every Friday", kind: "project" },
      }),
    );
    expect(await screen.findByText("Your proposal is published.")).toBeTruthy();
  });
});

describe("the household", () => {
  it("answers an access request right there", async () => {
    const { bodies } = serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": {
        can_manage: true,
        economy: "pot",
        enabled: true,
        max_profiles: 6,
        me: "u-1",
        owner_id: "u-1",
        palette: [],
        rating_countries: [],
        totals: null,
        members: [
          {
            id: "u-1",
            display_name: "Owner",
            color: "#3355ff",
            kind: "owner",
            has_avatar: false,
            has_pin: false,
          },
          {
            id: "u-2",
            display_name: "Lou",
            color: "#ff5533",
            kind: "child",
            has_avatar: false,
            has_pin: true,
          },
        ],
      },
      "/api/v1/household/requests": [
        {
          id: "r-1",
          kind: "media",
          status: "pending",
          profile_id: "u-2",
          profile_name: "Lou",
          subject_ref: "m-1",
          title: "Alien",
          rating: "16",
          note: null,
          created_at: new Date().toISOString(),
          decided_at: null,
          expires_at: null,
        },
      ],
      "/api/v1/me/media/screen-time": null,
      "/api/v1/me/media/household": { days: 7, members: [] },
    });
    mount(<HouseholdView scrolled={false} />, "/app/household");
    expect(await screen.findByText("Lou asks for “Alien”")).toBeTruthy();
    expect(screen.getByRole("button", { name: /Lou$/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allow — Alien" }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({
        method: "POST",
        path: "/api/v1/household/requests/r-1/decision",
        body: { approve: true },
      }),
    );
  });

  const household = {
    can_manage: true,
    economy: "pot",
    enabled: true,
    max_profiles: 6,
    me: "u-1",
    owner_id: "u-1",
    palette: [],
    rating_countries: [],
    totals: null,
    members: [
      {
        id: "u-1",
        display_name: "Owner",
        color: "#3355ff",
        kind: "owner",
        has_avatar: false,
        has_pin: false,
        progress: { xp: 900, coins: 80, contribution: 5, level: 6 },
      },
      {
        id: "u-2",
        display_name: "Lou",
        color: "#ff5533",
        kind: "child",
        has_avatar: false,
        has_pin: true,
        progress: { xp: 120, coins: 30, contribution: 0, level: 2 },
      },
    ],
  };

  it("opens each of its pages as the app's own screens (issue 633)", async () => {
    serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": household,
      "/api/v1/me/media/screen-time": null,
      "/api/v1/me/media/household": { days: 7, members: [] },
    });
    mount(<HouseholdView scrolled={false} />, "/app/household");
    fireEvent.click(await screen.findByRole("button", { name: /^Profiles/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/profiles");
    fireEvent.click(screen.getByRole("button", { name: /^Schedule/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/schedule");
    fireEvent.click(screen.getByRole("button", { name: /^Access requests/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/requests");
    fireEvent.click(screen.getByRole("button", { name: "Add a profile" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/profile/new");
    // my code, on the app's sheet
    fireEvent.click(screen.getByRole("button", { name: /^My PIN/ }));
    expect(await screen.findByRole("dialog", { name: "My PIN" })).toBeTruthy();
  });

  it("lists the profiles, each opening its own page", async () => {
    serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": household,
    });
    mount(<ProfilesScreen scrolled={false} />, "/app/household/profiles");
    fireEvent.click(await screen.findByRole("button", { name: /^Lou/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/profile/u-2");
  });

  it("shows a profile's page: its figures, its settings by subject, its activity", async () => {
    serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": household,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/household/profile/u-2"]}>
          <Routes>
            <Route path="/app/household/profile/:id" element={<ProfileScreen scrolled={false} />} />
          </Routes>
          <Where />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByText("120")).toBeTruthy();
    expect(screen.getByRole("button", { name: /^PIN/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Activity of Lou|Lou's activity/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Delete this profile/ }));
    expect(await screen.findByRole("dialog", { name: "Delete this profile" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Age and content/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/household/profile/u-2/edit/content");
  });

  it("answers a request for a day from the requests screen", async () => {
    const { bodies } = serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": household,
      "/api/v1/household/requests": [
        {
          id: "r-1",
          kind: "media",
          status: "pending",
          profile_id: "u-2",
          profile_name: "Lou",
          subject_ref: "m-1",
          title: "Alien",
          rating: "16",
          note: null,
          created_at: new Date().toISOString(),
          decided_at: null,
          expires_at: null,
        },
      ],
    });
    mount(<RequestsScreen scrolled={false} />, "/app/household/requests");
    fireEvent.click(await screen.findByRole("button", { name: /Allow for 1 day/ }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual({
        method: "POST",
        path: "/api/v1/household/requests/r-1/decision",
        body: { approve: true, days: 1 },
      }),
    );
  });
  it("plans a profile's week on the phone: a day on the sheet, its maximum, a new span, saved in one tap", async () => {
    const { bodies } = serve({
      "/api/v1/me": { id: "u-1", login: "owner", display_name: "Owner", has_avatar: false },
      "/api/v1/household": household,
    });
    const restrictions = {
      mode: "lock",
      screen_scope: "media",
      daily_minutes: null,
      week_minutes: null,
      slots: [{ day: 0, start: "17:00", end: "19:00", minutes: null }],
    };
    const member = { ...household.members[1], restrictions } as never;
    mount(<ScheduleEditor member={member} />, "/app/household/schedule");
    // one row a day; Monday tells its span
    const monday = await screen.findByRole("button", { name: /^Monday — 17 h–19 h/ });
    expect(
      screen.getAllByRole("button", { name: /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day — / }),
    ).toHaveLength(7);
    fireEvent.click(screen.getByRole("button", { name: /^Wednesday — / }));
    const sheet = await screen.findByRole("dialog", { name: "Wednesday" });
    fireEvent.click(within(sheet).getByRole("button", { name: "1 hr" }));
    fireEvent.click(within(sheet).getByRole("button", { name: /Add a span/ }));
    expect(within(sheet).getByRole("button", { name: /16:00 – 18:00/ })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: /^Done/ }));
    expect(monday).toBeTruthy();
    // the change waits for the save bar
    expect(screen.getByText("Not saved")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(bodies).toContainEqual(
        expect.objectContaining({
          method: "PATCH",
          path: "/api/v1/household/profiles/u-2",
          body: {
            restrictions: expect.objectContaining({
              slots: expect.arrayContaining([
                { day: 0, start: "17:00", end: "19:00", minutes: null },
                { day: 2, start: "16:00", end: "18:00", minutes: null },
              ]),
              week_minutes: [null, null, 60, null, null, null, null],
            }),
          },
        }),
      ),
    );
  });
});
