import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { type ReactNode, useRef } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 640: the administration inside the phone app — its hubs as the app's list, each page in an app screen,
// the portal's addresses (links and the pages' own redirects) kept inside the app.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
const HUBS = [
  {
    key: "members",
    label_key: "nav.hub.members",
    icon: "users",
    route: "/admin/members",
    entries: [
      { key: "identity.members", label_key: "nav.admin.members", icon: "users", route: "/admin/members" },
      { key: "authz.roles", label_key: "nav.admin.roles", icon: "key", route: "/admin/roles" },
    ],
  },
  {
    key: "support",
    label_key: "nav.hub.support",
    icon: "lifebuoy",
    route: "/support/queue",
    entries: [
      { key: "support.queue", label_key: "nav.support_queue", icon: "inbox", route: "/support/queue" },
    ],
  },
];
vi.mock("../../../src/shell/nav/NavigationProvider", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useNavigationView: () => ({
      view: {
        groups: [],
        sections: [
          { key: "media", label_key: "nav.section.media", audience: "everyone", entries: [], topics: [] },
          {
            key: "admin",
            label_key: "nav.section.admin",
            audience: "administration",
            entries: [],
            topics: HUBS,
          },
        ],
      },
    }),
  };
});
// the pages themselves are the portal's (tested on their own): here, a word each
vi.mock("../../../src/shell/router/adminRoutes", () => ({
  ADMIN_PAGES: [
    { index: true, element: <p>the control center</p> },
    { path: "members", element: <p>the members page</p> },
    { path: "roles", element: <p>the roles page</p> },
  ],
  ADMIN_REDIRECTS: { "old-members": "/admin/members" },
}));

import { AdminScreen, adminScreen, portalOf } from "../../../src/features/mediacenter/app/admin";
import { useAppTables } from "../../../src/features/mediacenter/app/adminTables";
import { appPath, useInApp } from "../../../src/features/mediacenter/app/links";
import { moveLabel } from "../../../src/features/support/tickets/TicketBadges";
import { json } from "../../support/fake-api";

const asked: URL[] = [];
function serve(routes: Record<string, unknown>) {
  asked.length = 0;
  fake.handler = async (request) => {
    const url = new URL(request.url);
    asked.push(url);
    const answer = routes[url.pathname];
    return answer === undefined ? json(404, { title: "Not found" }) : json(200, answer);
  };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(children: ReactNode, at: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path="/app/admin/*" element={children} />
          <Route path="*" element={children} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the administration's addresses in the app", () => {
  it("opens every administration page, and the support team's, inside the app", () => {
    expect(appPath("/admin")).toBe("/app/admin");
    expect(appPath("/admin/members/u-1?tab=economy")).toBe("/app/admin/members/u-1?tab=economy");
    expect(appPath("/admin/observability/logs/")).toBe("/app/admin/observability/logs");
    expect(appPath("/support/queue")).toBe("/app/admin/support/queue");
    expect(appPath("/support/queue/t-9")).toBe("/app/admin/support/queue/t-9");
    expect(appPath("/support/feedback")).toBe("/app/admin/support/feedback");
    // a member's own support stays theirs
    expect(appPath("/support")).toBe("/app/support");
    expect(appPath("/wiki/admin")).toBeNull();
  });

  it("gives the control center its own screen, the hubs' list being /app/admin, and finds the way back", () => {
    expect(adminScreen("/admin")).toBe("/app/admin/center");
    expect(adminScreen("/admin?x=1")).toBe("/app/admin/center?x=1");
    expect(adminScreen("/admin/roles")).toBe("/app/admin/roles");
    expect(portalOf("/app/admin/center")).toBe("/admin");
    expect(portalOf("/app/admin/members/u-1/")).toBe("/admin/members/u-1");
    expect(portalOf("/app/admin/support/queue/t-9")).toBe("/support/queue/t-9");
    expect(portalOf("/app/admin/support")).toBe("/admin/support");
  });

  it("keeps a page's own redirect inside the app, and the portal's outside it", () => {
    function Probe() {
      const inApp = useInApp();
      return <span>{inApp("/admin/automations/a-1")}</span>;
    }
    mount(<Probe />, "/app/admin/automations/new");
    expect(screen.getByText("/app/admin/automations/a-1")).toBeTruthy();
  });

  it("leaves the portal's pages at the portal's addresses", () => {
    function Probe() {
      const inApp = useInApp();
      return <span>{inApp("/admin/automations/a-1")}</span>;
    }
    mount(<Probe />, "/admin/automations/new");
    expect(screen.getByText("/admin/automations/a-1")).toBeTruthy();
  });
});

describe("the hubs' list", () => {
  it("shows the portal at a glance, what waits (each page its count) and one row per hub", async () => {
    serve({
      "/api/v1/me/attention": { items: { "support.queue": 3 } },
      "/api/v1/admin/overview": {
        panels: [
          { panel: "observability", state: "available", data: { status: "degraded" } },
          { panel: "services", state: "available", data: { total: 5, troubled: 2 } },
        ],
        required_actions: [{ id: "a" }],
      },
    });
    mount(<AdminScreen scrolled={false} />, "/app/admin");
    const glance = await screen.findByRole("button", { name: /The portal at a glance/ });
    expect(within(glance).getByText("Degraded")).toBeTruthy();
    expect(within(glance).getByText("4")).toBeTruthy(); // one required action + three tickets
    const waiting = await screen.findByRole("region", { name: "Waiting for you" });
    expect(within(waiting).getByText("3")).toBeTruthy();
    const hubs = screen.getByRole("region", { name: "Areas" });
    expect(within(hubs).getAllByRole("button")).toHaveLength(2);
    fireEvent.click(within(hubs).getAllByRole("button")[0] as HTMLElement);
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/members");
  });

  it("searches every page by its name or its hub's", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "role" } });
    const found = await screen.findByRole("region", { name: /1 result/ });
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "nothing like it" } });
    expect(screen.getByText("No administration page matches.")).toBeTruthy();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "role" } });
    fireEvent.click(within(await screen.findByRole("region", { name: /1 result/ })).getByRole("button"));
    expect(found).toBeTruthy();
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/roles");
  });

  it("says nothing of the overview to a member who may not read it", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin");
    await screen.findByRole("region", { name: "Areas" });
    expect(screen.queryByRole("button", { name: /The portal at a glance/ })).toBeNull();
  });
});

describe("a page of the administration", () => {
  it("is an app screen: its title, the hub's pages as chips, the page itself", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin/members");
    expect(await screen.findByText("the members page")).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Members");
    const chips = screen.getByRole("group", { name: "Members & access" });
    expect(within(chips).getByRole("button", { name: "Members" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(chips).getByRole("button", { name: "Roles & permissions" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/roles");
    expect(await screen.findByText("the roles page")).toBeTruthy();
  });

  it("shows the control center at its own address and follows a folded page's redirect inside the app", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin/center");
    expect(await screen.findByText("the control center")).toBeTruthy();
  });

  it("leads an old address to the page it was folded into, inside the app", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin/old-members");
    expect(await screen.findByText("the members page")).toBeTruthy();
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/members");
  });

  it("brings an unknown address back to the hubs", async () => {
    serve({ "/api/v1/me/attention": { items: {} } });
    mount(<AdminScreen scrolled={false} />, "/app/admin/nowhere/at-all");
    await screen.findByRole("region", { name: "Areas" });
    expect(screen.getByTestId("where").textContent).toBe("/app/admin");
  });
});

describe("the support team's queue, the app's way", () => {
  const CARD = {
    id: "t-1",
    reference: "SUP-12",
    number: 12,
    title: "Subtitles out of sync",
    state: "open",
    priority: "normal",
    type_key: "help",
    requester_id: "u-1",
    requester_name: "Noémie",
    assignee_id: null,
    created_at: "2026-12-01T10:00:00Z",
    updated_at: "2026-12-01T10:00:00Z",
  };

  it("shows the states as chips with their counts, the tickets as rows, and opens one in the app", async () => {
    serve({
      "/api/v1/me/attention": { items: {} },
      "/api/v1/me": { id: "s-1", login: "sam" },
      "/api/v1/support/tickets": { items: [CARD], next_cursor: null },
      "/api/v1/support/tickets/counts": { states: { open: 3, in_progress: 1 } },
    });
    mount(<AdminScreen scrolled={false} />, "/app/admin/support/queue");
    const row = await screen.findByRole("button", { name: /Subtitles out of sync/ });
    expect(row.textContent).toContain("Noémie");
    const open = await screen.findByRole("button", { name: "Open · 3" });
    expect(open.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: /Unassigned only/ }));
    await vi.waitFor(() =>
      expect(
        asked.some((u) => u.pathname === "/api/v1/support/tickets" && u.searchParams.get("unassigned")),
      ).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: /Subtitles out of sync/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/admin/support/queue/t-1");
  });
});

describe("the portal's tables in the app", () => {
  function Page({ children }: { children: ReactNode }) {
    const ref = useRef<HTMLDivElement>(null);
    useAppTables(ref);
    return <div ref={ref}>{children}</div>;
  }

  it("names each cell after its column and lets a long one take the whole line", async () => {
    render(
      <Page>
        <table aria-label="ledger">
          <thead>
            <tr>
              <th>Date</th>
              <th>Amount</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>17/12</td>
              <td>+9 XP</td>
              <td>Minutes watched, listened to or read (to the end)</td>
            </tr>
          </tbody>
        </table>
      </Page>,
    );
    const table = screen.getByRole("table", { name: "ledger" });
    await vi.waitFor(() => expect(table.classList.contains("mc-table")).toBe(true));
    const cells = within(table).getAllByRole("cell");
    expect(cells.map((c) => c.getAttribute("data-label"))).toEqual(["Date", "Amount", "Detail"]);
    expect(cells.map((c) => c.hasAttribute("data-wide"))).toEqual([false, false, true]);
  });

  it("leaves the kit's own tables alone (they label their cells themselves)", async () => {
    render(
      <Page>
        <table aria-label="kit" className="admin-table">
          <tbody>
            <tr>
              <td>a</td>
            </tr>
          </tbody>
        </table>
      </Page>,
    );
    const table = screen.getByRole("table", { name: "kit" });
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(table.classList.contains("mc-table")).toBe(false);
  });
});

describe("a ticket's moves", () => {
  const t = ((key: string) => (key === "support:tmove.resolve" ? "Résoudre" : key.split(":")[1])) as never;
  it("translates the default workflow's moves and keeps a workflow's own words", () => {
    expect(moveLabel(t, "resolve", "Resolve")).toBe("Résoudre");
    expect(moveLabel(t, "resolve", "Mark as fixed")).toBe("Mark as fixed"); // renamed by its workflow
    expect(moveLabel(t, "escalate", "Escalate")).toBe("Escalate"); // a workflow's own move
  });
});
