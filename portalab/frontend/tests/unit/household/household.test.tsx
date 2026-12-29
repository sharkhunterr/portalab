import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Spec 032 — households: « Who's there? » after signing in (the master first, then its profiles), the PIN
// pad for a protected profile (a wrong PIN said, the field emptied), the whole portal reloading as the
// chosen profile; « My household » (the shared wallet, every member's figures, the master's tools and the
// access requests it answers); a title above a profile's age rating, locked, with « Ask for access ».

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { chooseProfile } from "../../../src/features/household/api";
import HouseholdPage from "../../../src/features/household/HouseholdPage";
import { KeptNotice, LockedTitle } from "../../../src/features/household/LockedTitle";
import { ProfileGate } from "../../../src/features/household/ProfilePicker";
import { ScreenGuard, spent } from "../../../src/features/household/ScreenGuard";
import { ApiError } from "../../../src/state/regions";
import { json } from "../../support/fake-api";

const OWNER = "0190f0a0-0000-7000-8000-000000000001";
const LEA = "0190f0a0-0000-7000-8000-000000000002";
const TOM = "0190f0a0-0000-7000-8000-000000000003";
const tile = (id: string, name: string, kind: string, extra: Record<string, unknown> = {}) => ({
  id,
  display_name: name,
  kind,
  color: "#6366f1",
  has_avatar: false,
  has_pin: false,
  needs_pin: false,
  ...extra,
});
const SESSION = {
  enabled: true,
  owner_id: OWNER,
  active_id: TOM,
  must_choose: true,
  members: [
    tile(OWNER, "Alice", "owner"),
    tile(LEA, "Léa", "child", { has_pin: true, needs_pin: true }),
    tile(TOM, "Tom", "standard"),
  ],
};
const figures = (coins: number) => ({ xp: coins * 10, level: 3, coins, contribution: 2 });
const HOUSEHOLD = {
  enabled: true,
  owner_id: OWNER,
  me: OWNER,
  can_manage: true,
  max_profiles: 8,
  palette: ["#6366f1", "#ec4899"],
  totals: figures(120),
  members: [
    { ...tile(OWNER, "Alice", "owner"), progress: figures(120), community_visible: true },
    {
      ...tile(LEA, "Léa", "child", { has_pin: true }),
      progress: figures(15),
      community_visible: false,
      effective_age: 12,
      restrictions: { max_age: 12, allow_unrated: false, blocked: ["shop"], mode: "hide", requests: true },
    },
  ],
};
const REQUEST = {
  id: "0190f0a0-0000-7000-8000-0000000000aa",
  profile_id: LEA,
  profile_name: "Léa",
  kind: "media",
  subject_ref: "0190f0a0-0000-7000-8000-0000000000bb",
  title: "Alien",
  rating: "16",
  note: null,
  status: "pending",
  created_at: "2026-11-14T10:00:00Z",
  decided_at: null,
  expires_at: null,
};

const assign = vi.fn();
beforeEach(() => {
  assign.mockReset();
  vi.stubGlobal("location", { assign, search: "", href: "http://portal.test/" });
});
afterEach(() => vi.unstubAllGlobals());

function show(node: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("who's there", () => {
  it("asks who is there, then reloads the portal as the chosen profile", async () => {
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household/session") return json(200, SESSION);
      if (path === "/api/v1/household/switch") {
        sent.push(await request.json());
        return json(200, { active_id: OWNER });
      }
      return json(404, {});
    };
    show(
      <ProfileGate>
        <p>The portal</p>
      </ProfileGate>,
    );
    expect(await screen.findByRole("heading", { name: "Who's there?" })).toBeTruthy();
    expect(screen.queryByText("The portal")).toBeNull();
    const names = Array.from(document.querySelectorAll(".household-tile__name")).map((n) => n.textContent);
    expect(names).toEqual(["Alice", "Léa", "Tom"]); // the master first, then its profiles in order
    fireEvent.click(screen.getByRole("button", { name: /Alice/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(sent).toEqual([{ user_id: OWNER }]);
  });

  it("in the TV app, puts the remote on a face and comes back to the TV (issue 672)", async () => {
    vi.stubGlobal("location", { assign, search: "", pathname: "/tv", href: "http://portal.test/tv" });
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household/session") return json(200, SESSION);
      if (path === "/api/v1/household/switch") {
        sent.push(await request.json());
        return json(200, { active_id: OWNER });
      }
      return json(404, {});
    };
    show(
      <ProfileGate>
        <p>The portal</p>
      </ProfileGate>,
    );
    expect(await screen.findByRole("heading", { name: "Who's there?" })).toBeTruthy();
    expect(document.activeElement?.className).toBe("household-tile");
    fireEvent.click(screen.getByRole("button", { name: /Alice/ }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/tv"));
    expect(sent).toEqual([{ user_id: OWNER }]);
  });

  it("asks a protected profile's PIN and says a wrong one", async () => {
    let tries = 0;
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household/session") return json(200, SESSION);
      if (path === "/api/v1/household/switch") {
        tries += 1;
        const body = (await request.json()) as { pin?: string };
        return body.pin === "1234"
          ? json(200, { active_id: LEA })
          : json(403, { code: "household.wrong_pin", title: "Wrong PIN" });
      }
      return json(404, {});
    };
    show(
      <ProfileGate>
        <p>The portal</p>
      </ProfileGate>,
    );
    fireEvent.click(await screen.findByRole("button", { name: /Léa/ }));
    const pad = await screen.findByRole("dialog", { name: "Léa's PIN" });
    for (const digit of "0000") fireEvent.click(within(pad).getByRole("button", { name: `Digit ${digit}` }));
    fireEvent.click(within(pad).getAllByRole("button", { name: "Open" })[0] as HTMLElement);
    expect(await within(pad).findByText("Wrong PIN, try again.")).toBeTruthy();
    const field = within(pad).getByLabelText("PIN") as HTMLInputElement;
    await waitFor(() => expect(field.value).toBe(""));
    fireEvent.change(field, { target: { value: "12a34" } });
    expect(field.value).toBe("1234");
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    await waitFor(() => expect(assign).toHaveBeenCalledWith("/"));
    expect(tries).toBe(2);
  });

  it("opens a protected member's PIN pad straight from the avatar menu", async () => {
    fake.handler = () => json(200, { ...SESSION, must_choose: false });
    show(
      <ProfileGate>
        <p>The portal</p>
      </ProfileGate>,
    );
    expect(await screen.findByText("The portal")).toBeTruthy();
    act(() => chooseProfile(LEA));
    expect(await screen.findByRole("dialog", { name: "Léa's PIN" })).toBeTruthy();
  });

  it("shows the portal at once without profiles", async () => {
    fake.handler = () =>
      json(200, { ...SESSION, must_choose: false, members: [tile(OWNER, "Alice", "owner")] });
    show(
      <ProfileGate>
        <p>The portal</p>
      </ProfileGate>,
    );
    expect(await screen.findByText("The portal")).toBeTruthy();
  });
});

describe("my household", () => {
  it("shows no common wallet to separate profiles (issue 456)", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, { ...HOUSEHOLD, economy: "dispatch" });
      if (path === "/api/v1/household/requests") return json(200, []);
      if (path === "/api/v1/me/media/household") return json(200, { days: 7, members: [] });
      return json(404, {});
    };
    show(<HouseholdPage />);
    expect(await screen.findByRole("heading", { name: "Family dashboard" })).toBeTruthy();
    expect(screen.getByText("What each member of the family watched, read and played lately.")).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Household wallet" })).toBeNull();
  });

  it("shows the family's dashboard: the wallet, each member's watching, the requests waiting", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      // issue 504: Léa's play streak as « My progress » tells it (2), not her days with a minute of anything
      if (path === "/api/v1/household")
        return json(200, {
          ...HOUSEHOLD,
          members: HOUSEHOLD.members.map((m) =>
            m.id === LEA ? { ...m, progress: { ...m.progress, streak: 2 } } : m,
          ),
        });
      if (path === "/api/v1/household/requests") return json(200, [REQUEST]);
      if (path === "/api/v1/me/media/household")
        return json(200, {
          days: 7,
          members: [
            {
              user_id: OWNER,
              minutes: 0,
              plays: 0,
              finished: 0,
              kinds: {},
              series: [0, 0, 0, 0, 0, 0, 0],
              streak: 0,
            },
            {
              user_id: LEA,
              minutes: 95,
              plays: 4,
              finished: 1,
              kinds: { movie: 60, book: 35 },
              series: [0, 0, 10, 20, 0, 30, 35],
              streak: 4,
              last: {
                title: "Coco",
                kind: "movie",
                object_id: REQUEST.subject_ref,
                at: "2026-11-14T18:00:00Z",
              },
              screen: { used: 35, allowed: 60, open: true, slots: [] },
            },
          ],
        });
      return json(404, {});
    };
    show(<HouseholdPage />);
    expect(await screen.findByRole("heading", { name: "Family dashboard" })).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Household wallet" })).toBeTruthy();
    expect(await screen.findByText(/1 access request waits/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Answer" }).getAttribute("href")).toBe("/household/requests");
    const lea = (await screen.findByRole("heading", { name: "Léa" })).closest("li") as HTMLElement;
    expect(within(lea).getByRole("link", { name: "Coco" })).toBeTruthy();
    expect(within(lea).getByText("Screen time today: 35 / 60 min")).toBeTruthy();
    expect(within(lea).getAllByText(/2 days in a row, as in « My progress »/).length).toBeGreaterThan(0);
    expect(lea.querySelector(".family-card__streak")?.textContent?.startsWith("2")).toBe(true);
    expect(screen.getByText(/2 days · Léa/)).toBeTruthy(); // the longest streak
    fireEvent.click(screen.getByRole("button", { name: "30 days" }));
    expect(screen.getByRole("button", { name: "30 days" }).getAttribute("aria-pressed")).toBe("true");
  });

  it("lists the profiles and the master's tools; the master answers a request", async () => {
    const decisions: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, HOUSEHOLD);
      if (path === "/api/v1/household/requests") return json(200, [REQUEST]);
      if (path.endsWith("/decision")) {
        decisions.push(await request.json());
        return json(204, null);
      }
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    expect(await screen.findByText("Up to 12+")).toBeTruthy();
    expect(screen.getByText("Private (common pot)")).toBeTruthy(); // issue 443: a common pot by default
    expect(screen.getByRole("button", { name: "Edit Léa" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a profile" })).toBeTruthy();
    cleanup();
    show(<HouseholdPage view="requests" />);
    expect(await screen.findByText("Léa asks for “Alien”")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Allow for 1 day" }));
    await waitFor(() => expect(decisions).toEqual([{ approve: true, days: 1 }]));
  });

  it("asks a master without a household to make one (issue 445)", async () => {
    const opened: unknown[] = [];
    const listen = (event: Event) => opened.push((event as CustomEvent).detail);
    window.addEventListener("portalab:welcome", listen);
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household")
        return json(200, { ...HOUSEHOLD, members: HOUSEHOLD.members.slice(0, 1) });
      if (path === "/api/v1/household/session") return json(200, { ...SESSION, made: false });
      if (path === "/api/v1/household/requests") return json(200, []);
      return json(404, {});
    };
    show(<HouseholdPage view="overview" />);
    fireEvent.click(await screen.findByRole("button", { name: "Make a household" }));
    expect(opened).toEqual(["household"]); // the welcome's household part
    window.removeEventListener("portalab:welcome", listen);
  });

  it("lets the master choose a common pot or separate profiles (issue 443)", async () => {
    const sent: unknown[] = [];
    let economy = "pot";
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, { ...HOUSEHOLD, economy });
      if (path === "/api/v1/household/requests") return json(200, []);
      if (request.method === "PUT" && path === "/api/v1/household/economy") {
        const body = (await request.json()) as { economy: string };
        sent.push(body);
        economy = body.economy;
        return new Response(null, { status: 204 });
      }
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    const pot = await screen.findByRole("radio", { name: /Common pot/ });
    expect((pot as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByRole("radio", { name: /Separate profiles/ }));
    await waitFor(() => expect(sent).toEqual([{ economy: "dispatch" }]));
    expect(await screen.findByText("Anonymous in the community")).toBeTruthy(); // Léa: not public
    fireEvent.click(screen.getByRole("button", { name: "Edit Léa" }));
    expect(await screen.findByRole("checkbox", { name: "Public in the community" })).toBeTruthy();
  });

  it("opens the editor with the profile's restrictions", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, HOUSEHOLD);
      if (path === "/api/v1/household/requests") return json(200, []);
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const editor = await screen.findByRole("dialog", { name: "Edit Léa" });
    expect((within(editor).getByLabelText("Maximum age rating") as HTMLSelectElement).value).toBe("12");
    // 032: switches — a feature or a kind of content on is allowed, a genre on is kept out
    expect((within(editor).getByLabelText("Shop") as HTMLInputElement).checked).toBe(false);
    expect((within(editor).getByLabelText("AI assistant") as HTMLInputElement).checked).toBe(true);
    expect((within(editor).getByLabelText("Books") as HTMLInputElement).checked).toBe(true);
    expect((within(editor).getByLabelText("Horror") as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(editor).getByLabelText("Horror"));
    expect((within(editor).getByLabelText("Horror") as HTMLInputElement).checked).toBe(true);
    expect(within(editor).getByRole("button", { name: /^Most screen time on Monday/ })).toBeTruthy(); // 436: calendar
    expect((within(editor).getByRole("radio", { name: /Child/ }) as HTMLInputElement).checked).toBe(true);
    // 032: a birth date sets the age — issue 478: one way at a time, the fixed age no longer beside it
    expect(within(editor).getByRole("radio", { name: /Fixed age/ })).toBeChecked();
    fireEvent.click(within(editor).getByRole("radio", { name: /By birth date/ }));
    expect(within(editor).queryByLabelText("Maximum age rating")).toBeNull();
    fireEvent.change(within(editor).getByLabelText("Birth date"), { target: { value: "2016-03-10" } });
    expect(within(editor).getByText(/years old today/)).toBeTruthy();
    fireEvent.click(within(editor).getByRole("radio", { name: /No limit/ }));
    expect(within(editor).queryByLabelText("Birth date")).toBeNull();
    expect(within(editor).queryByLabelText("Maximum age rating")).toBeNull();
    fireEvent.click(within(editor).getByRole("radio", { name: /Shown locked/ }));
    expect((within(editor).getByRole("radio", { name: /Shown locked/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((within(editor).getByLabelText("May ask for access") as HTMLInputElement).checked).toBe(true);
  });

  it("gives time in a few taps: minutes more today, no limits for a while, the limits back", async () => {
    const posted: Array<[string, unknown]> = [];
    let household: unknown = {
      ...HOUSEHOLD,
      members: HOUSEHOLD.members.map((m) =>
        m.id === LEA
          ? {
              ...m,
              restrictions: { ...("restrictions" in m ? m.restrictions : {}), daily_minutes: 60 },
              bonus_minutes: 15,
            }
          : m,
      ),
    };
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, household);
      if (path === "/api/v1/household/requests") return json(200, []);
      if (request.method === "POST" && /\/profiles\/.+\/(minutes|free)$/.test(path)) {
        posted.push([path.split("/").at(-1) ?? "", await request.json()]);
        return json(204, null);
      }
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    const tools = await screen.findByRole("region", { name: "Screen time" });
    expect(within(tools).getByText(/\+15 min today/)).toBeTruthy();
    fireEvent.click(within(tools).getByRole("button", { name: "+30 min" }));
    await waitFor(() => expect(posted).toEqual([["minutes", { minutes: 30 }]]));
    fireEvent.click(within(tools).getByRole("button", { name: "1 hour" }));
    await waitFor(() => expect(posted.at(-1)).toEqual(["free", { minutes: 60 }]));

    household = {
      ...HOUSEHOLD,
      members: HOUSEHOLD.members.map((m) =>
        m.id === LEA ? { ...m, free_until: new Date(Date.now() + 3_600_000).toISOString() } : m,
      ),
    };
    cleanup();
    show(<HouseholdPage view="profiles" />);
    const freed = await screen.findByRole("region", { name: "Screen time" });
    expect(within(freed).getByText(/No limits until/)).toBeTruthy();
    fireEvent.click(within(freed).getByRole("button", { name: "Limits back" }));
    await waitFor(() => expect(posted.at(-1)).toEqual(["free", { minutes: null }]));
  });

  it("keeps out any genre, plans spans of the week and shows titles above its age", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, HOUSEHOLD);
      if (path === "/api/v1/household/requests") return json(200, []);
      if (path === "/api/v1/media/facets")
        return json(200, { years: {}, genres: ["Science-Fiction", "Animation"] });
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const editor = await screen.findByRole("dialog", { name: "Edit Léa" });
    fireEvent.change(within(editor).getByLabelText(/Add a genre/), { target: { value: "Science-Fiction" } });
    const kept = within(editor).getByRole("group", { name: "Genres kept out" });
    fireEvent.click(within(kept).getByRole("button", { name: "Add" }));
    expect(within(editor).getByRole("button", { name: "Remove science fiction" })).toBeTruthy();
    fireEvent.click(within(editor).getByRole("button", { name: "Remove science fiction" }));
    expect(within(editor).queryByRole("button", { name: "Remove science fiction" })).toBeNull();

    fireEvent.click(within(editor).getByRole("button", { name: "Add a span" }));
    expect(await screen.findByRole("dialog", { name: "Span on Monday" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    fireEvent.click(within(editor).getByRole("radio", { name: /^Shown(?! locked)/ }));
    expect(
      (within(editor).getByRole("radio", { name: /^Shown(?! locked)/ }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("hides the master's tools from a profile", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, { ...HOUSEHOLD, me: LEA, can_manage: false });
      if (path === "/api/v1/household/requests") return json(200, []);
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    expect(await screen.findByRole("button", { name: "My PIN" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit Léa" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add a profile" })).toBeNull();
    expect(screen.getByRole("button", { name: "My PIN" })).toBeTruthy();
  });
});

describe("the household's schedule (issue 436)", () => {
  const planned = {
    ...HOUSEHOLD,
    members: HOUSEHOLD.members.map((m) =>
      m.id === LEA
        ? {
            ...m,
            restrictions: {
              ...("restrictions" in m ? m.restrictions : {}),
              daily_minutes: 120,
              slots: [{ day: 0, start: "16:00", end: "18:00", minutes: 45 }],
            },
          }
        : m,
    ),
  };
  const now = {
    used: 30,
    allowed: 120,
    open: true,
    slot: { start: "16:00", end: "18:00", used: 10, allowed: 45 },
    slots: [{ start: "16:00", end: "18:00", minutes: 45 }],
    next: null,
  };
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 10, 16, 16, 30)); // a Monday, in the span
  });
  afterEach(() => vi.useRealTimers());

  it("shows the master a profile's time left and its calendar, changed in place and saved", async () => {
    const patched: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, planned);
      if (path === "/api/v1/household/requests") return json(200, []);
      if (path === "/api/v1/me/media/screen-time") return json(200, now);
      if (request.method === "PATCH" && path === `/api/v1/household/profiles/${LEA}`) {
        patched.push(await request.json());
        return new Response(null, { status: 204 });
      }
      return json(404, {});
    };
    show(<HouseholdPage view="schedule" />);
    expect(await screen.findByRole("heading", { name: "Schedule" })).toBeTruthy();
    // issue 439: whose time it is, its profile's chip too (a single profile)
    expect(screen.getByRole("button", { name: "Léa", pressed: true })).toBeTruthy();
    const left = await screen.findByRole("region", { name: "Léa's time" });
    await waitFor(() => expect(within(left).getByText("35 min")).toBeTruthy()); // the span's 45 min, 10 used
    expect(within(left).getByText("30 min of 2 hr")).toBeTruthy();
    expect(within(left).getByText("Today's spans: 16:00–18:00")).toBeTruthy();
    const calendar = screen.getByRole("region", { name: "Léa's schedule" });
    expect(within(calendar).getByRole("button", { name: "Monday, 16:00 to 18:00: 45 min" })).toBeTruthy();
    fireEvent.click(within(calendar).getByRole("button", { name: "Add a span" }));
    fireEvent.click(await screen.findByRole("button", { name: "Done" }));
    fireEvent.click(screen.getByRole("radio", { name: /All of Portalab/ })); // issue 439: what counts
    fireEvent.click(screen.getByRole("button", { name: "Save the schedule" }));
    await waitFor(() => expect(patched).toHaveLength(1));
    expect(patched[0]).toMatchObject({
      restrictions: {
        screen_scope: "portal",
        max_age: 12,
        daily_minutes: 120,
        slots: [
          { day: 0, start: "14:00", end: "16:00", minutes: null }, // the first free two hours
          { day: 0, start: "16:00", end: "18:00", minutes: 45 },
        ],
      },
    });
  });

  it("shows the master the chosen profile's own time when there are several", async () => {
    const twins = {
      ...planned,
      members: [
        ...planned.members,
        {
          ...tile(TOM, "Tom", "child"),
          progress: figures(5),
          community_visible: false,
          effective_age: 8,
          restrictions: {
            max_age: 8,
            allow_unrated: false,
            blocked: [],
            mode: "hide",
            requests: true,
            daily_minutes: 90,
          },
        },
      ],
    };
    const asked: (string | null)[] = [];
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/household") return json(200, twins);
      if (url.pathname === "/api/v1/household/requests") return json(200, []);
      if (url.pathname === "/api/v1/me/media/screen-time") {
        const profile = url.searchParams.get("profile");
        asked.push(profile);
        return json(
          200,
          profile === TOM ? { ...now, used: 80, allowed: 90, slot: null, slots: [], scope: "portal" } : now,
        );
      }
      return json(404, {});
    };
    show(<HouseholdPage view="schedule" />);
    const lea = await screen.findByRole("region", { name: "Léa's time" });
    await waitFor(() => expect(within(lea).getByText("30 min of 2 hr")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Tom" }));
    const tom = await screen.findByRole("region", { name: "Tom's time" });
    await waitFor(() => expect(within(tom).getByText("10 min")).toBeTruthy()); // 90 − 80
    expect(within(tom).getByText("1 hr 20 min of 1 hr 30 min")).toBeTruthy();
    expect(screen.queryByText("30 min of 2 hr")).toBeNull(); // nothing of Léa's left
    expect(screen.getByRole("region", { name: "Tom's schedule" })).toBeTruthy();
    expect(asked).toEqual(expect.arrayContaining([LEA, TOM]));
    expect(asked).not.toContain(null); // never the master's own
  });

  it("shows a profile its own schedule, without changing it", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, { ...planned, me: LEA, can_manage: false });
      if (path === "/api/v1/household/requests") return json(200, []);
      if (path === "/api/v1/me/media/screen-time") return json(200, { ...now, open: false, slot: null });
      return json(404, {});
    };
    show(<HouseholdPage view="schedule" />);
    expect(await screen.findByRole("heading", { name: "My schedule" })).toBeTruthy();
    expect(await screen.findByText("Closed for now")).toBeTruthy();
    expect(screen.getByText("Your time counts what you watch, read, listen to and play.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Monday, 16:00 to 18:00: 45 min" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a span" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Save the schedule" })).toBeNull();
  });
});

describe("a locked title", () => {
  it("tells a request already waiting instead of asking again, and why it is locked", async () => {
    fake.handler = () => json(200, [REQUEST]);
    const problem = new ApiError(403, "restricted", "household.restricted", {
      object_id: REQUEST.subject_ref,
      name: "Hey Arnold!",
      rating: null,
      reason: "unrated",
      can_ask: true,
    });
    show(<LockedTitle problem={problem} />);
    expect(await screen.findByText(/waiting for the master's answer/)).toBeTruthy();
    expect(screen.getByText(/has no age rating yet/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask for access" })).toBeNull();
  });

  it("names the warnings a title is kept for (issue 478)", async () => {
    fake.handler = () => json(200, []);
    const problem = new ApiError(403, "restricted", "household.restricted", {
      object_id: REQUEST.subject_ref,
      name: "Mad Max",
      rating: "12+",
      reason: "warning",
      can_ask: true,
      warnings: ["cnc", "violence"],
    });
    show(<LockedTitle problem={problem} />);
    expect(screen.getByText(/carries a warning kept from your profile/)).toBeTruthy();
    const list = screen.getByRole("list", { name: "Warnings" });
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((i) => i.textContent),
    ).toEqual(["CNC warning", "Violence"]);
    expect(await screen.findByRole("button", { name: "Ask for access" })).toBeTruthy();
  });

  it("says when the profile cannot ask", () => {
    fake.handler = () => json(200, []);
    const problem = new ApiError(403, "restricted", "household.restricted", {
      object_id: REQUEST.subject_ref,
      name: "Alien",
      rating: "16",
      can_ask: false,
    });
    show(<LockedTitle problem={problem} />);
    expect(screen.getByText("Your profile cannot ask for access to this title.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Ask for access" })).toBeNull();
  });

  it("asks the master for access", async () => {
    const sent: unknown[] = [];
    fake.handler = async (request) => {
      if (request.method === "GET") return json(200, []); // no request yet
      sent.push(await request.json());
      return json(200, { id: REQUEST.id, status: "pending", created: true });
    };
    const problem = new ApiError(403, "restricted", "household.restricted", {
      object_id: REQUEST.subject_ref,
      name: "Alien",
      rating: "16",
    });
    show(<LockedTitle problem={problem} />);
    expect(screen.getByRole("heading", { name: "Locked for your profile" })).toBeTruthy();
    expect(screen.getByText("Rated 16")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("A word for the master (optional)"), {
      target: { value: "please" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    expect(await screen.findByText(/Request sent/)).toBeTruthy();
    expect(sent).toEqual([
      { kind: "media", ref: REQUEST.subject_ref, title: "Alien", rating: "16", note: "please" },
    ]);
  });
});

describe("a title shown to a profile, never played (issue 432)", () => {
  it("says why and asks the master for access", async () => {
    const asked: unknown[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household/requests" && request.method === "GET") return json(200, []);
      if (path === "/api/v1/household/requests") {
        asked.push(await request.json());
        return json(201, { id: "r1" });
      }
      return json(404, {});
    };
    show(
      <KeptNotice
        objectId={REQUEST.subject_ref}
        title="Alien"
        kept={{ rating: "16+", reason: "age", can_ask: true }}
      />,
    );
    expect(screen.getByRole("heading", { name: /Alien/ })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Ask for access" }));
    await waitFor(() =>
      expect(asked).toMatchObject([{ ref: REQUEST.subject_ref, title: "Alien", rating: "16+" }]),
    );
  });
});

describe("all of Portalab as screen time (issue 439)", () => {
  it("tells each minute on the portal, and covers it once the time is over", async () => {
    const beats: string[] = [];
    let used = 59;
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      const state = () => ({
        used,
        allowed: 60,
        open: true,
        slot: null,
        slots: [],
        next: null,
        scope: "portal",
      });
      if (path === "/api/v1/me/media/screen-time") return json(200, state());
      if (request.method === "POST" && path === "/api/v1/me/media/screen-time/beat") {
        beats.push(path);
        used += 1;
        return json(200, state());
      }
      return json(404, {});
    };
    show(<ScreenGuard profile />);
    expect(await screen.findByRole("alertdialog", { name: "Screen time is over" })).toBeTruthy();
    expect(beats).toHaveLength(1); // the first minute, told at once
    expect(screen.getByText("You can come back tomorrow.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Switch profile" }));
  });

  it("neither tells nor covers anything when only media counts, or for anyone but a profile", async () => {
    const posts: string[] = [];
    fake.handler = async (request) => {
      if (request.method === "POST") posts.push(new URL(request.url).pathname);
      return json(200, {
        used: 90,
        allowed: 60,
        open: true,
        slot: null,
        slots: [],
        next: null,
        scope: "media",
      });
    };
    show(<ScreenGuard profile />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    expect(screen.queryByRole("alertdialog")).toBeNull(); // its media are refused one by one instead
    expect(posts).toEqual([]);
    expect(
      spent({ used: 10, allowed: 60, open: false, slot: null, slots: [], next: null, scope: "portal" }),
    ).toBe(true);
    expect(
      spent({
        used: 10,
        allowed: 60,
        open: true,
        slot: { start: "16:00", end: "18:00", used: 30, allowed: 30 },
        slots: [],
        next: null,
        scope: "portal",
      }),
    ).toBe(true);
    expect(spent(null)).toBe(false);
  });
});

describe("a profile's classification (issue 478)", () => {
  const editing = (saved: Array<Record<string, unknown>>) => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, { ...HOUSEHOLD, rating_countries: ["DE"] });
      if (path === "/api/v1/household/requests") return json(200, []);
      if (request.method === "PATCH" || request.method === "PUT") {
        saved.push((await request.json()) as Record<string, unknown>);
        return json(200, {});
      }
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
  };
  const restrictionsOf = async (saved: Array<Record<string, unknown>>) => {
    fireEvent.click(screen.getByRole("button", { name: /^Save/ }));
    await waitFor(() => expect(saved.length).toBeGreaterThan(0));
    return saved[0]?.restrictions as {
      rating_countries?: string[] | null;
      rating_blend?: string;
      avoid_warnings?: string[];
    };
  };

  it("follows the portal by default, and its master picks its own countries", async () => {
    const saved: Array<Record<string, unknown>> = [];
    editing(saved);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const section = screen.getByRole("group", { name: "Age ratings" });
    expect(within(section).getByRole("radio", { name: /As the portal does/ })).toBeChecked();
    expect(within(section).getByText(/With Germany: the strictest wins/)).toBeTruthy();
    fireEvent.click(within(section).getByRole("radio", { name: /Countries chosen for this profile/ }));
    // its own choice starts from the portal's
    expect(within(section).getByRole("checkbox", { name: "Germany" })).toBeChecked();
    fireEvent.click(within(section).getByRole("checkbox", { name: "United States" }));
    const restrictions = await restrictionsOf(saved);
    expect(restrictions.rating_countries).toEqual(["DE", "US"]);
    expect(restrictions.rating_blend).toBe("strictest");
  });

  it("tells the administrator's policy for « as the portal »", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path === "/api/v1/household") return json(200, HOUSEHOLD);
      if (path === "/api/v1/household/requests") return json(200, []);
      if (path === "/api/v1/media/ratings/policy")
        return json(200, { country: "FR", order: "tv,home,cinema", also: ["US"] });
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const section = screen.getByRole("group", { name: "Age ratings" });
    const portal = within(section)
      .getByRole("radio", { name: /As the portal does/ })
      .closest("label");
    expect(
      await within(portal as HTMLElement).findByText(
        "France: TV, then video and streaming, then cinema. With United States: the strictest wins.",
      ),
    ).toBeTruthy();
  });

  it("reads by the average, and keeps the warnings its master ticks away", async () => {
    const saved: Array<Record<string, unknown>> = [];
    editing(saved);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const section = screen.getByRole("group", { name: "Age ratings" });
    // the portal's recommended reading, told on its card only
    const average = within(section).getByRole("radio", { name: /Average of every country/ });
    expect(within(average.closest("label") as HTMLElement).getByText("Recommended")).toBeTruthy();
    expect(within(section).getAllByText("Recommended")).toHaveLength(1);
    fireEvent.click(average);
    expect(within(section).queryByRole("checkbox", { name: "Germany" })).toBeNull();
    const warnings = within(section).getByRole("group", { name: "Warnings to avoid" });
    fireEvent.click(within(warnings).getByRole("checkbox", { name: "Violence" }));
    fireEvent.click(within(warnings).getByRole("checkbox", { name: "CNC warning" }));
    const restrictions = await restrictionsOf(saved);
    expect(restrictions.rating_blend).toBe("average");
    expect(restrictions.rating_countries ?? null).toBeNull();
    expect(restrictions.avoid_warnings).toEqual(["cnc", "violence"]); // in the list's order
  });

  it("reads by the strictest of every country", async () => {
    const saved: Array<Record<string, unknown>> = [];
    editing(saved);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const section = screen.getByRole("group", { name: "Age ratings" });
    fireEvent.click(within(section).getByRole("radio", { name: /Strictest of every country/ }));
    expect(within(section).getByRole("radio", { name: /Strictest of every country/ })).toBeChecked();
    expect(within(section).queryByRole("checkbox", { name: "Germany" })).toBeNull();
    const restrictions = await restrictionsOf(saved);
    expect(restrictions.rating_blend).toBe("highest");
    expect(restrictions.rating_countries ?? null).toBeNull();
  });

  it("keeps out titles by TMDB keywords, the library's offered as one types", async () => {
    const saved: Array<Record<string, unknown>> = [];
    const asked: string[] = [];
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/household") return json(200, HOUSEHOLD);
      if (url.pathname === "/api/v1/household/requests") return json(200, []);
      if (url.pathname === "/api/v1/media/keywords") {
        asked.push(url.searchParams.get("q") ?? "");
        return json(200, { keywords: ["serial killer", "killer whale"] });
      }
      if (request.method === "PATCH" || request.method === "PUT") {
        saved.push((await request.json()) as Record<string, unknown>);
        return json(200, {});
      }
      return json(404, {});
    };
    show(<HouseholdPage view="profiles" />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit Léa" }));
    const editor = await screen.findByRole("dialog", { name: "Edit Léa" });
    const field = within(editor).getByRole("group", { name: "Banned keywords" });
    const input = within(field).getByLabelText(/Add a keyword/);
    fireEvent.change(input, { target: { value: "kil" } });
    await waitFor(() => expect(asked).toContain("kil"));
    await waitFor(() => expect(field.querySelectorAll("datalist option")).toHaveLength(2));
    fireEvent.change(input, { target: { value: "Serial-Killer" } });
    fireEvent.click(within(field).getByRole("button", { name: "Add" }));
    expect(within(field).getByRole("button", { name: "Remove serial killer" })).toBeTruthy();
    fireEvent.change(input, { target: { value: "drug" } });
    fireEvent.keyDown(input, { key: "Enter" });
    const restrictions = (await restrictionsOf(saved)) as { keywords?: string[] };
    expect(restrictions.keywords).toEqual(["drug", "serial killer"]);
  });
});
