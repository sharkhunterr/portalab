import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: the phone app's heart (the portal's state), « me » (profile and settings) and my statistics.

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

import { AppTop } from "../../../src/features/mediacenter/app/home";
import { ProfileView } from "../../../src/features/mediacenter/app/ProfileView";
import { StatsView } from "../../../src/features/mediacenter/app/StatsView";
import { StatusPulse } from "../../../src/features/mediacenter/app/StatusPulse";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown | ((request: Request) => unknown)>;

function serve(routes: Answers) {
  const asked: URL[] = [];
  const bodies: Array<{ path: string; body: unknown }> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    if (request.method !== "GET") {
      bodies.push({ path: url.pathname, body: await request.json().catch(() => null) });
      return json(200, {});
    }
    const answer = routes[url.pathname];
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

const NOW = Date.now();
const INCIDENT = {
  id: "i-1",
  title: "Streaming is slow",
  severity: "critical",
  state: "identified",
  summary: "Playback buffers",
  created_at: new Date(NOW - 3600_000).toISOString(),
  updates: [{ seq: 1, message: "The cause is found, a fix is on its way", at: new Date(NOW).toISOString() }],
  services: [{ id: "s-1", name: "Plex" }],
};
const MAINTENANCE = {
  id: "m-1",
  title: "Disk swap",
  starts_at: new Date(NOW - 1800_000).toISOString(),
  ends_at: new Date(NOW + 1800_000).toISOString(),
  status: "scheduled",
};

describe("the app's heart", () => {
  it("beats while all is well and says so", async () => {
    serve({ "/api/v1/maintenance": { items: [] } });
    mount(<StatusPulse />);
    const button = await screen.findByRole("button", { name: /Service status — Everything is working/ });
    expect(button.dataset.state).toBe("ok");
    fireEvent.click(button);
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    expect(within(sheet).getByRole("heading", { name: "Everything is working" })).toBeTruthy();
  });

  it("turns into the incident, and its sheet tells where it stands, the maintenance and the services", async () => {
    fake.services = true;
    serve({
      "/api/v1/incidents": [INCIDENT],
      "/api/v1/maintenance": { items: [MAINTENANCE] },
      "/api/v1/services/health": {
        items: [
          { id: "s-1", name: "Plex", state: "unavailable", degrades_portal: true },
          { id: "s-2", name: "Sonarr", state: "operational", availability: 0.99 },
          { id: "s-3", name: "Radarr", state: "operational", availability: 1 },
        ],
      },
      // issue 622: my tickets and the others' I may see, counted on the sheet's « Tickets »
      "/api/v1/me/permissions": { permissions: ["tickets.create"], roles: [] },
      "/api/v1/me/tickets": [
        { id: "t-1", state: "open", title: "Sound", updated_at: new Date(NOW).toISOString() },
        { id: "t-2", state: "closed", title: "Old", updated_at: new Date(NOW).toISOString() },
      ],
      "/api/v1/tickets/shared": {
        others: true,
        staff: false,
        items: [{ id: "t-3", state: "open", title: "Subtitles", media_id: "m-1" }],
      },
    });
    mount(<StatusPulse />);
    const button = await screen.findByRole("button", { name: /1 incident in progress/ });
    expect(button.dataset.state).toBe("incident");
    expect(button.getAttribute("aria-label")).toMatch(/1 service in trouble/);
    fireEvent.click(button);
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    expect(within(sheet).getByRole("heading", { name: "1 incident in progress" })).toBeTruthy();
    const incident = within(sheet).getByRole("button", { name: /Streaming is slow/ });
    expect(incident.textContent).toContain("The cause is found");
    const steps = within(incident).getByRole("list", { name: "Identified" });
    expect(steps.querySelector("[data-current]")?.textContent).toBe("Identified");
    expect(within(sheet).getByText("Disk swap")).toBeTruthy();
    expect(within(sheet).getByRole("progressbar")).toBeTruthy();
    expect(within(sheet).getByText("2 of 3 operational")).toBeTruthy();
    // the service in trouble comes first
    const names = [...sheet.querySelectorAll(".mc-status__service-name")].map((n) => n.textContent);
    expect(names[0]).toBe("Plex");
    // issue 622: the services, the tickets, the incidents — how many need attention on each
    expect(await within(sheet).findByRole("button", { name: "Tickets, 2 open" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Services, 1 not operational" })).toBeTruthy();
    expect(within(sheet).getByRole("button", { name: "Incidents, 1 incident in progress" })).toBeTruthy();
    fireEvent.click(incident);
    // issue 620: the incident opens in the app, not on the portal
    expect(screen.getByTestId("where").textContent).toBe("/app/incidents/i-1");
  });
});

describe("the status sheet's servers and announcements", () => {
  it("shows each watched server: processor and memory over the hour, the storage — none when none", async () => {
    fake.services = true;
    serve({
      "/api/v1/maintenance": { items: [] },
      "/api/v1/infrastructure/pulse": {
        items: [
          {
            service_id: "g-1",
            name: "Tower",
            cpu: 31,
            ram: 64.5,
            storage: 92,
            cpu_trend: [10, 20, 45],
            ram_trend: [60, 62, 63],
          },
        ],
      },
    });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    const servers = await within(sheet).findByRole("region", { name: "Servers" });
    const cpu = within(servers).getByRole("img", { name: /^Processor, last hour/ });
    expect(cpu.getAttribute("aria-label")).toContain("now 31%");
    expect(cpu.getAttribute("aria-label")).toContain("lowest 10%");
    expect(within(servers).getByRole("img", { name: /^Memory, last hour/ })).toBeTruthy();
    const disk = within(servers).getByRole("meter", { name: "Storage" });
    expect(disk.getAttribute("value")).toBe("92");
    expect(disk.closest("[data-full]")).toBeTruthy();
  });

  it("leaves the servers out when no server is watched", async () => {
    fake.services = true;
    serve({ "/api/v1/maintenance": { items: [] }, "/api/v1/infrastructure/pulse": { items: [] } });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    expect(within(sheet).queryByRole("region", { name: "Servers" })).toBeNull();
  });

  it("lets an administrator choose the servers shown, all of them off included", async () => {
    fake.services = true;
    const { bodies } = serve({
      "/api/v1/maintenance": { items: [] },
      "/api/v1/infrastructure/pulse": {
        items: [
          { service_id: "g-1", name: "Tower", cpu: 5, ram: 50, storage: 40, cpu_trend: [], ram_trend: [] },
        ],
        servers: [
          { service_id: "g-1", name: "Tower", shown: true },
          { service_id: "u-1", name: "Unraid", shown: false },
        ],
      },
    });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    const servers = await within(sheet).findByRole("region", { name: "Servers" });
    fireEvent.click(within(servers).getByRole("button", { name: "Servers shown" }));
    const chooser = await screen.findByRole("dialog", { name: "Servers shown" });
    const tower = within(chooser).getByRole("checkbox", { name: "Tower" }) as HTMLInputElement;
    expect(tower.checked).toBe(true);
    expect((within(chooser).getByRole("checkbox", { name: "Unraid" }) as HTMLInputElement).checked).toBe(
      false,
    );
    fireEvent.click(tower);
    await vi.waitFor(() =>
      expect(bodies.find((b) => b.path === "/api/v1/infrastructure/pulse/hidden")?.body).toEqual({
        hidden: ["g-1", "u-1"],
      }),
    );
  });

  it("keeps the choice button for an administrator when every server is hidden", async () => {
    fake.services = true;
    serve({
      "/api/v1/maintenance": { items: [] },
      "/api/v1/infrastructure/pulse": {
        items: [],
        servers: [{ service_id: "g-1", name: "Tower", shown: false }],
      },
    });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    const servers = await within(sheet).findByRole("region", { name: "Servers" });
    expect(within(servers).getByText("No server is shown to members.")).toBeTruthy();
    expect(within(servers).getByRole("button", { name: "Servers shown" })).toBeTruthy();
  });

  it("lets a broadcaster correct an announcement, and only a broadcaster", async () => {
    const BANNER = {
      id: "a-1",
      title: "Portal movng",
      body: "Soon",
      link: null,
      tone: "info",
      banner_until: null,
      dismissible: true,
      created_at: new Date(NOW).toISOString(),
    };
    const { bodies } = serve({
      "/api/v1/maintenance": { items: [] },
      "/api/v1/announcements/banners": [BANNER],
      "/api/v1/me/permissions": { permissions: ["notifications.broadcast"], roles: [] },
    });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    fireEvent.click(
      await within(sheet).findByRole("button", { name: "Edit the announcement — Portal movng" }),
    );
    const editor = await screen.findByRole("dialog", { name: "Edit the announcement" });
    fireEvent.change(within(editor).getByLabelText("Title"), { target: { value: "Portal moving" } });
    fireEvent.click(within(editor).getByRole("button", { name: "Warning" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Save" }));
    await vi.waitFor(() =>
      expect(bodies.some((b) => b.path === "/api/v1/admin/announcements/a-1")).toBe(true),
    );
    const sent = bodies.find((b) => b.path === "/api/v1/admin/announcements/a-1")?.body as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({
      title: "Portal moving",
      tone: "warning",
      body: "Soon",
      link: null,
      dismissible: true,
    });
  });

  it("offers no correction to a member", async () => {
    serve({
      "/api/v1/maintenance": { items: [] },
      "/api/v1/announcements/banners": [
        {
          id: "a-1",
          title: "Hello",
          body: "",
          link: null,
          tone: "info",
          banner_until: null,
          dismissible: true,
        },
      ],
      "/api/v1/me/permissions": { permissions: [], roles: [] },
    });
    mount(<StatusPulse />);
    fireEvent.click(await screen.findByRole("button", { name: /Service status/ }));
    const sheet = await screen.findByRole("dialog", { name: "Service status" });
    expect(await within(sheet).findByText("Hello")).toBeTruthy();
    expect(within(sheet).queryByRole("button", { name: /Edit the announcement/ })).toBeNull();
  });
});

const REQUESTS = {
  period: { key: "30d", start: null },
  summary: { total: 3, pending: 1, approved: 1, available: 1, declined: 0 },
  previous_total: 1,
  by_kind: { movie: 3, series: 0 },
  timeline: { unit: "day", points: [] },
  watched: { requested: 3, watched: 1, rate: 0.33 },
  ranking: { position: 1, total: 2, count: 3, delta: null },
  top_watched: [],
  genres: { requested: [], watched: [] },
  quota: {},
  locked: [],
};
const INSIGHTS = {
  period: { key: "30d", start: null, end: new Date(NOW).toISOString() },
  scope: "me",
  category: "all",
  manager: false,
  totals: { plays: 12, completed: 7, seconds: 36_000, active_days: 9, works: 8, members: null },
  previous: { plays: 6, seconds: 18_000 },
  by_kind: [
    { kind: "movie", plays: 5, seconds: 24_000 },
    { kind: "episode", plays: 7, seconds: 12_000 },
  ],
  timeline: {
    unit: "day",
    points: [
      { date: "2026-11-01", seconds: { movie: 3600 }, plays: 1 },
      { date: "2026-11-02", seconds: { movie: 7200, episode: 1800 }, plays: 3 },
      { date: "2026-11-03", seconds: {}, plays: 0 },
    ],
  },
  heatmap: [
    { weekday: 6, hour: 21, plays: 4, seconds: 14_400 },
    { weekday: 2, hour: 20, plays: 1, seconds: 3600 },
  ],
  top_works: [
    {
      id: "w-1",
      title: "Alien",
      kind: "movie",
      year: 1979,
      plays: 2,
      seconds: 7000,
      members: null,
      last_at: null,
      image_id: null,
    },
  ],
  genres: [{ name: "Science Fiction", plays: 4, seconds: 20_000 }],
  people: [{ name: "Sigourney Weaver", plays: 2, seconds: 7000, image: null }],
  decades: [],
  records: {
    longest: { title: "Aliens", parent_title: null, seconds: 8000, at: "2026-11-02T20:00:00Z" },
    busiest_day: { date: "2026-11-02", seconds: 9000, plays: 3 },
    best_streak: 4,
    completed: 7,
    first_at: null,
  },
  box_office: null,
  platforms: null,
  recent: null,
  members: null,
  requests: null,
  unattributed: null,
};

describe("my statistics", () => {
  it("tells the time spent and how it moves, what it went to, when, and the records", async () => {
    const { asked } = serve({
      "/api/v1/media/insights": INSIGHTS,
      "/api/v1/media/insights/categories": { categories: ["all", "movies", "series"] },
      "/api/v1/me/media/insights/locked": { locked: [] },
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats");
    expect(await screen.findByText("10 hr")).toBeTruthy(); // 36 000 s
    expect(screen.getByText(/100% against the previous period/)).toBeTruthy();
    const legend = screen.getByRole("region", { name: "Where your time goes" });
    expect(within(legend).getByText("Films")).toBeTruthy();
    expect(within(legend).getByText("Series")).toBeTruthy();
    expect(screen.getByText(/Your best: .*2 hr 30 min/)).toBeTruthy();
    expect(screen.getByText(/Mostly on Saturday around 21:00/)).toBeTruthy();
    expect(screen.getByText("Alien")).toBeTruthy();
    expect(screen.getByText("Best streak")).toBeTruthy();
    // the course has its table for those who do not see the columns
    expect(screen.getByRole("table", { name: "Day by day" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "7 days" }));
    await vi.waitFor(() =>
      expect(
        asked.some((u) => u.pathname === "/api/v1/media/insights" && u.searchParams.get("period") === "7d"),
      ).toBe(true),
    );
    expect(screen.getByTestId("where").textContent).toContain("period=7d");
  });

  it("tells the libraries themselves under « Server », the community's figures renamed (issue 652)", async () => {
    const { asked } = serve({
      "/api/v1/media/insights": INSIGHTS,
      "/api/v1/media/insights/categories": { categories: ["all", "movies", "live", "requests"] },
      "/api/v1/me/media/insights/locked": { locked: [] },
      "/api/v1/media/insights/library": {
        period: { key: "30d", start: "2026-10-04T00:00:00Z", end: "2026-11-03T00:00:00Z" },
        category: "all",
        totals: { titles: 40, added: 6, added_before: 4, genres: 7, played: 10 },
        by_kind: [
          { kind: "movie", titles: 30, added: 5 },
          { kind: "series", titles: 10, added: 1 },
        ],
        genres: [{ name: "Drame", titles: 12, added: 2 }],
        platforms: [
          { name: "Super Nintendo", titles: 8 },
          { name: "Game Boy", titles: 3 },
        ],
        added: {
          unit: "day",
          points: [
            { date: "2026-11-01", titles: 0, by_kind: {} },
            { date: "2026-11-02", titles: 6, by_kind: { movie: 5, series: 1 } },
          ],
        },
        years: [
          { year: 1994, titles: 3 },
          { year: 2021, titles: 9 },
        ],
        coverage: [
          { kind: "movie", titles: 30, me: 3, household: null, community: 9 },
          { kind: "series", titles: 10, me: 0, household: null, community: 1 },
        ],
        recent: [{ id: "w-1", title: "Dune", kind: "movie", year: 2021, at: "2026-11-02T10:00:00Z" }],
      },
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats");
    expect(await screen.findByRole("button", { name: "Community" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Server" }));
    expect(await screen.findByText("40 titles")).toBeTruthy();
    expect(screen.getByText(/Additions: 50% compared with the previous period/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "What it holds" })).getByText("Series")).toBeTruthy();
    expect(screen.getByText("Already discovered")).toBeTruthy();
    expect(screen.getByText("3 out of 30")).toBeTruthy(); // the meters' figures, in words
    expect(screen.getByText("Drame")).toBeTruthy();
    expect(screen.getByText("+2 new")).toBeTruthy();
    expect(screen.getByText("Super Nintendo")).toBeTruthy();
    expect(screen.getByText(/Busiest year: 2021/)).toBeTruthy();
    expect(screen.getByText("Dune")).toBeTruthy();
    // neither live TV, requests nor the portal's deeper tabs: a library holds none
    expect(screen.queryByRole("button", { name: "Live TV" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Requests" })).toBeNull();
    expect(screen.getByTestId("where").textContent).toContain("scope=library");
    expect(asked.some((u) => u.pathname === "/api/v1/media/insights/library")).toBe(true);
  });

  it("cuts each day by kind, and tells the recent plays and the portal's deeper tabs", async () => {
    const { asked } = serve({
      "/api/v1/media/insights": {
        ...INSIGHTS,
        recent: [
          {
            title: "Episode 3",
            parent_title: "Severance",
            kind: "episode",
            work_id: "s-1",
            at: "2026-11-02T21:00:00Z",
            seconds: 3000,
            progress: null,
            platform: null,
          },
        ],
        requests: { total: 3, states: { available: 2, pending: 1 }, kinds: {}, available_rate: 0.66 },
      },
      "/api/v1/media/insights/casting": { directors: [], actors: [] },
      "/api/v1/media/insights/categories": { categories: ["all", "movies", "series"] },
      "/api/v1/me/media/insights/locked": { locked: [] },
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats");
    const day = await screen.findByRole("table", { name: "Day by day" });
    expect(within(day).getByText(/2 hr 30 min \(Films 2 hr · Series 30 min\)/)).toBeTruthy();
    expect(screen.getByText("Severance")).toBeTruthy();
    expect(screen.getByRole("region", { name: "Requests" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Series" }));
    fireEvent.click(await screen.findByRole("button", { name: "Casting" }));
    await vi.waitFor(() =>
      expect(asked.some((u) => u.pathname.startsWith("/api/v1/media/insights/casting"))).toBe(true),
    );
  });

  it("tells the household's or the server's requests, not only mine", async () => {
    const { asked } = serve({
      "/api/v1/media/insights": INSIGHTS,
      "/api/v1/media/insights/categories": { categories: ["all", "movies", "requests"] },
      "/api/v1/me/media/insights/locked": { locked: [] },
      "/api/v1/me/media/requests/insights": (request: Request) => {
        const scope = new URL(request.url).searchParams.get("scope");
        return { ...REQUESTS, scope, summary: { ...REQUESTS.summary, total: scope === "all" ? 9 : 3 } };
      },
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats?category=requests");
    expect(await screen.findByText("My requests' status")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Community" }));
    expect(await screen.findByText("The server's requests")).toBeTruthy();
    expect(
      asked.some(
        (u) => u.pathname === "/api/v1/me/media/requests/insights" && u.searchParams.get("scope") === "all",
      ),
    ).toBe(true);
  });

  it("tells my activity on the portal, mine alone, each figure with its days", async () => {
    const day = (n: number) => new Date(NOW - n * 86_400_000).toISOString().slice(0, 10);
    const stat = (key: string, value: number) => ({
      key,
      state: "available",
      value,
      series: [
        { day: day(3), value: value / 2 },
        { day: day(1), value: value / 2 },
      ],
      previous_series: [{ day: day(40), value: value / 4 }],
      breakdown: [],
    });
    const entry = (key: string, title_key: string) => ({ key, title_key, scope: "personal", viz: "bar" });
    serve({
      "/api/v1/media/insights": INSIGHTS,
      "/api/v1/media/insights/categories": { categories: ["all", "movies"] },
      "/api/v1/me/media/insights/locked": { locked: [] },
      "/api/v1/statistics/catalog": [
        entry("activity.my_visits", "statistics:stat.activity_my_visits.title"),
        entry("activity.my_actions", "statistics:stat.activity_my_actions.title"),
        { ...entry("activity.member_actions", "statistics:x"), scope: "community" },
      ],
      "/api/v1/statistics/activity.my_actions": stat("activity.my_actions", 88),
      "/api/v1/statistics/activity.my_visits": stat("activity.my_visits", 12),
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats");
    fireEvent.click(await screen.findByRole("button", { name: "Activity" }));
    const hero = await screen.findByRole("region", { name: "My activity" });
    expect(await within(hero).findByText("88")).toBeTruthy();
    expect(within(hero).getByText(/300% against the previous period/)).toBeTruthy();
    const visits = screen.getByRole("region", { name: "Days I came by" });
    expect(await within(visits).findByText("12")).toBeTruthy();
    // in words for those who do not see the bars
    expect(within(visits).getByText(/2 active days/)).toBeTruthy();
    // mine alone: no « whose » choice
    expect(screen.queryByRole("button", { name: "Community" })).toBeNull();
    expect(screen.getByTestId("where").textContent).toContain("category=activity");
  });

  it("leaves out the long periods while the full history is not unlocked", async () => {
    serve({
      "/api/v1/media/insights": { ...INSIGHTS, totals: { ...INSIGHTS.totals, plays: 0 } },
      "/api/v1/me/media/insights/locked": { locked: ["media.insights.history"] },
    });
    mount(<StatsView scrolled={false} />, "/app/me/stats");
    expect(await screen.findByText(/Nothing watched over this period yet/)).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "All time" })).toBeNull());
    expect(screen.getByRole("button", { name: "30 days" })).toBeTruthy();
  });
});

describe("me", () => {
  const ME = {
    id: "u-1",
    login: "noemie",
    display_name: "Noémie",
    email: null,
    has_avatar: false,
    has_password: true,
    household_profiles: 0,
    onboarding: [],
    state: "active",
    verified_at: null,
    created_at: "2025-03-01T10:00:00Z",
  };

  it("shows who I am, my level and my month, and one way to all my settings (issue 633)", async () => {
    serve({
      "/api/v1/me": ME,
      "/api/v1/me/progression": { level: 7, xp: 1500, level_floor: 1000, next_level_at: 2000, coins: 320 },
      "/api/v1/me/streak": { enabled: true, days: 5, best: 9 },
      "/api/v1/media/insights": INSIGHTS,
      "/api/v1/i18n/languages": {
        default: "en",
        items: [
          { code: "en", name_native: "English", direction: "ltr" },
          { code: "fr", name_native: "Français", direction: "ltr" },
        ],
      },
      "/api/v1/me/preferences": { preferences: [{ key: "i18n.language", user_value: null }] },
    });
    mount(<ProfileView scrolled={false} />, "/app/me");
    expect(await screen.findByRole("heading", { name: "Noémie" })).toBeTruthy();
    expect(await screen.findByText("Level 7")).toBeTruthy();
    expect(screen.getByText("500 XP to the next level")).toBeTruthy();
    expect(screen.getByText("5 days in a row")).toBeTruthy();
    expect(await screen.findByText("10 hr")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /My last 30 days/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/me/stats");

    // nothing twice: no language or display rows here — one row to the settings screen
    expect(screen.queryByRole("button", { name: /^Language/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Display/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Settings/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/me/settings");
  });

  it("rings my face with my level in the top bar, my coins beside (issue 620)", async () => {
    serve({
      "/api/v1/me": ME,
      "/api/v1/me/progression": { level: 7, xp: 1500, level_floor: 1000, next_level_at: 2000, coins: 3905 },
    });
    mount(<AppTop scrolled={false} />);
    const hello = await screen.findByRole("button", { name: "My profile — Level 7, 3,905 coins" });
    expect(hello.querySelector(".mc-hello__ring-fill")).toBeTruthy();
    // the coins counted up to their figure, the ring filled
    expect(await within(hello).findByText("3,905", {}, { timeout: 3000 })).toBeTruthy();
    fireEvent.click(hello);
    expect(screen.getByTestId("where").textContent).toBe("/app/me");
  });

  it("keeps the top bar plain for a member who does not play", async () => {
    serve({ "/api/v1/me": ME, "/api/v1/me/progression": {} });
    mount(<AppTop scrolled={false} />);
    const hello = await screen.findByRole("button", { name: "My profile" });
    expect(hello.querySelector(".mc-hello__ring")).toBeNull();
  });

  it("follows my requests, feed, reserve and tickets, each counted — my lists left to the media tab", async () => {
    fake.entries = [
      "media.requests",
      "media.feed",
      "marketplace.reserve",
      "marketplace.owned",
      "support.tickets",
      "support.incidents",
    ];
    serve({
      "/api/v1/me": ME,
      "/api/v1/me/attention": { items: { "media.feed": 3 } },
      "/api/v1/me/media/requests/list": {
        items: [
          { request_id: "r1", title: "Dune", state: "pending", requested_at: "2026-11-01T10:00:00Z" },
          { request_id: "r2", title: "Heat", state: "processing", requested_at: "2026-11-01T10:00:00Z" },
          { request_id: "r3", title: "Alien", state: "available", requested_at: "2026-11-01T10:00:00Z" },
        ],
      },
      "/api/v1/me/tickets": [
        { id: "t1", state: "open" },
        { id: "t2", state: "closed" },
      ],
      "/api/v1/me/media/taste/lists/later": { items: [{ id: "c1", title: "Arrival", kind: "movie" }] },
      // my reserve: a booster twice to open, a purchase to complete — what waits for a level does not count
      "/api/v1/marketplace/reserve": [
        { product: { key: "b", name: "Booster" }, quantity: 2, needs_configuration: false, booster: true },
      ],
      "/api/v1/me/marketplace/purchases": [
        { id: "p1", product_key: "x", product_name: "X", state: "needs_configuration" },
        { id: "p2", product_key: "y", product_name: "Y", state: "locked" },
      ],
      "/api/v1/incidents": [{ id: "i1", title: "Plex down", status: "investigating" }],
    });
    mount(<ProfileView scrolled={false} />, "/app/me");
    const following = await screen.findByRole("region", { name: "What I follow" });
    expect(await within(following).findByRole("button", { name: "My requests, 2 under way" })).toBeTruthy();
    expect(await within(following).findByRole("button", { name: "My feed, 3 under way" })).toBeTruthy();
    expect(await within(following).findByRole("button", { name: "My reserve, 3 under way" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Incidents, 1 under way" })).toBeTruthy();
    expect(within(following).getByRole("button", { name: "My purchases" })).toBeTruthy();
    expect(await screen.findByRole("button", { name: "My tickets, 1 under way" })).toBeTruthy();
    // the carousels are gone: the lists live on the media tab, the requests on their screen
    expect(screen.queryByRole("region", { name: "My “later” list" })).toBeNull();
    expect(screen.queryByText("Arrival")).toBeNull();
    fireEvent.click(within(following).getByRole("button", { name: "My requests, 2 under way" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/requests?group=approved");
  });

  it("opens my profile and my progression from two doors under my face (issue 648)", async () => {
    fake.entries = ["community.members", "community.achievements", "gamification.progression"];
    serve({
      "/api/v1/me": ME,
      "/api/v1/me/progression": { level: 7, xp: 1500, level_floor: 1000, next_level_at: 2000, coins: 320 },
      "/api/v1/me/achievements": [
        { key: "a", state: "unlocked" },
        { key: "b", state: "unlocked" },
        { key: "c", state: "locked" },
      ],
    });
    mount(<ProfileView scrolled={false} />, "/app/me");
    const doors = await screen.findByRole("navigation", { name: "My profile and my progression" });
    expect(await within(doors).findByText("2 achievements")).toBeTruthy();
    expect(within(doors).getByText("Level 7 · 50%")).toBeTruthy();
    fireEvent.click(within(doors).getByRole("button", { name: /^My progression/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/play/progression");
  });

  it("opens my own page in the community, and shows no doors I may not open", async () => {
    fake.entries = ["community.members"];
    serve({ "/api/v1/me": ME, "/api/v1/me/progression": { level: 7, xp: 1500, level_floor: 1000 } });
    mount(<ProfileView scrolled={false} />, "/app/me");
    const doors = await screen.findByRole("navigation", { name: "My profile and my progression" });
    expect(within(doors).queryByRole("button", { name: /^My progression/ })).toBeNull();
    expect(within(doors).getByText("My page in the community")).toBeTruthy();
    fireEvent.click(within(doors).getByRole("button", { name: /^My profile/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/community/members/u-1");
  });

  it("opens the portal's state from the settings", async () => {
    serve({ "/api/v1/me": ME, "/api/v1/maintenance": { items: [] } });
    mount(<ProfileView scrolled={false} />, "/app/me");
    await screen.findByRole("heading", { name: "Noémie" });
    const row = await screen.findByRole("button", { name: /^Service status\s?Everything is working$/ });
    expect(row.classList.contains("mc-setting")).toBe(true);
    fireEvent.click(row);
    expect(await screen.findByRole("dialog", { name: "Service status" })).toBeTruthy();
  });
});
