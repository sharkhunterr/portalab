import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 682 — the map frames the places it has and tells each in words, a new device is asked about, the disk
// is cut in parts that add up, a rank is said without naming anyone, an alert says what happened.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { WatchBlock } from "../../../src/features/admin/board/Watch";
import type { Figure, Place, StorageStats } from "../../../src/features/media/connections/api";
import { MyDevicesCard } from "../../../src/features/media/connections/Devices";
import {
  around,
  within as inside,
  named,
  onMap,
  whole,
} from "../../../src/features/media/connections/geometry";
import { PlacesMap } from "../../../src/features/media/connections/PlacesMap";
import { partsOf } from "../../../src/features/media/connections/Storage";
import { Versus } from "../../../src/features/media/connections/Versus";
import { json } from "../../support/fake-api";

const place = (city: string, latitude: number | null, longitude: number | null, plays = 1): Place => ({
  city,
  region: null,
  country: "France",
  code: "FR",
  latitude,
  longitude,
  plays,
  seconds: 60,
  last_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  members: null,
});
const LYON = place("Lyon", 45.7, 4.8, 12);
const PARIS = place("Paris", 48.9, 2.4, 3);
const TOKYO = place("Tokyo", 35.7, 139.7);

let sent: Array<{ path: string; body: unknown }> = [];
let answers: Record<string, unknown> = {};
beforeEach(() => {
  sent = [];
  answers = {};
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname.replace("/api/v1", "");
    if (request.method !== "GET") {
      sent.push({ path, body: await request.json() });
      return new Response(null, { status: 204 });
    }
    return json(200, answers[path] ?? []);
  };
});

const show = (node: ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter>{node}</MemoryRouter>
    </QueryClientProvider>,
  );

describe("the frame of the map", () => {
  it("is close to neighbours, and the whole world for the antipodes", () => {
    const near = around(onMap([LYON, PARIS]));
    expect(near.w).toBe(110);
    expect(near.w / near.h).toBe(2);
    for (const spot of onMap([LYON, PARIS])) {
      const { left, top } = inside(spot, near);
      expect(left > 10 && left < 90 && top > 10 && top < 90).toBe(true);
    }
    expect(around(onMap([LYON, place("Los Angeles", 34, -118), TOKYO]))).toBe(whole);
    expect(around([])).toBe(whole);
  });

  it("names no city over another, and leaves out what has no place", () => {
    const spots = onMap([LYON, place("Villeurbanne", 45.8, 4.9), PARIS, place("?", null, null)]);
    expect(spots).toHaveLength(3);
    expect([...named(spots, around(spots))].map((key) => key.split("|")[0])).toEqual(["Lyon", "Paris"]);
  });
});

describe("the map", () => {
  it("tells a place in words once chosen in its list", async () => {
    show(
      <PlacesMap
        data={{ places: [LYON, PARIS], home: 4, unknown: 0, portal: 0, countries: 1 }}
        label="Map"
      />,
    );
    expect(screen.getByText(/2 cities in 1 country · 4 plays on the home network/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /^Lyon/ }));
    expect(screen.getByText(/^Lyon, France · 12 plays · last played 3 days ago$/)).toBeTruthy();
    expect(screen.getByRole("button", { name: /^Lyon/ }).getAttribute("aria-pressed")).toBe("true");
  });

  it("says who on the administrators' map, and that there is nothing yet", () => {
    const members = [
      { user_id: "u1", member: "Sam", plays: 9 },
      { user_id: null, member: null, plays: 3 },
    ];
    const view = show(
      <PlacesMap
        data={{ places: [{ ...LYON, members }], home: 0, unknown: 0, portal: 0, countries: 1 }}
        label="Map"
      />,
    );
    expect(screen.getByText(/France · Sam · Unlinked account/)).toBeTruthy();
    view.unmount();
    show(<PlacesMap data={{ places: [], home: 0, unknown: 0, portal: 0, countries: 0 }} label="Map" />);
    expect(screen.getByText(/No connection to show/)).toBeTruthy();
  });
});

describe("my devices", () => {
  const device = (name: string, more = {}) => ({
    key: name.toLowerCase(),
    name,
    platform: "Android",
    plays: 10,
    first_at: LYON.last_at,
    last_at: LYON.last_at,
    home: false,
    city: "Lyon",
    country: "France",
    title: "Heat",
    converted: 0,
    verdict: null,
    ask: false,
    ...more,
  });

  it("asks about the new one first, and sends the answer", async () => {
    answers["/me/media/devices"] = [
      device("TV", { home: true, converted: 0.8 }),
      device("Phone", { ask: true }),
    ];
    show(<MyDevicesCard />);
    const [first, second] = await screen.findAllByRole("listitem");
    expect(within(first as HTMLElement).getByText("New: was it you?")).toBeTruthy();
    expect(within(second as HTMLElement).getByText(/80% of its plays are converted/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Not me : Phone" }));
    await waitFor(() =>
      expect(sent).toEqual([{ path: "/me/media/devices/phone", body: { verdict: "not_mine" } }]),
    );
  });

  it("is not shown to someone nothing played for", async () => {
    answers["/me/media/devices"] = [];
    const { container } = show(<MyDevicesCard />);
    await waitFor(() => expect(container.textContent).toBe(""));
  });
});

describe("the disk", () => {
  const stats = (requests: number, library: number, disk: StorageStats["disk"]) =>
    ({ disk, library: { bytes: library }, requests: { bytes: requests } }) as unknown as StorageStats;

  it("is cut in parts that add up to the whole", () => {
    expect(partsOf(stats(20, 50, { used: 80, total: 100 }))).toEqual([
      { key: "requests", bytes: 20 },
      { key: "library", bytes: 30 },
      { key: "other", bytes: 30 },
      { key: "free", bytes: 20 },
    ]);
  });

  it("is the library alone when the server told is not the one that holds it", () => {
    const alone = [
      { key: "requests", bytes: 20 },
      { key: "library", bytes: 30 },
    ];
    expect(partsOf(stats(20, 50, null))).toEqual(alone);
    expect(partsOf(stats(20, 50, { used: 10, total: 100 }))).toEqual(alone);
  });
});

describe("me and the others", () => {
  const figure = (more: Partial<Figure>): Figure => ({
    key: "plays",
    mine: 30,
    median: 20,
    best: 60,
    rank: 3,
    members: 11,
    ...more,
  });

  it("says a rank, its share, and the first and middle ones", () => {
    show(
      <Versus
        figures={[
          figure({}),
          figure({ key: "titles", rank: 1 }),
          figure({ key: "days", mine: 0, rank: null }),
        ]}
      />,
    );
    expect(screen.getByText("No. 3 of 11, above 80% of the others")).toBeTruthy();
    expect(screen.getByText("First of 11")).toBeTruthy();
    expect(screen.getByText("Nothing yet over this period")).toBeTruthy();
    expect(screen.getAllByText("middle member: 20 · first: 60")).toHaveLength(3);
  });
});

describe("what to look at", () => {
  const item = (more: object) => ({
    key: "rule:1",
    kind: "rule",
    severity: "high",
    at: LYON.last_at,
    user_id: "u1",
    member: "Sam",
    account: null,
    rule: null,
    title: null,
    server: null,
    device: null,
    places: [],
    plays: null,
    km: null,
    minutes: null,
    count: null,
    facts: [],
    ...more,
  });

  it("tells each alert with its evidence, and that one is settled", async () => {
    answers["/admin/media/watch"] = {
      tools: [{ name: "Tracearr", answers: false }],
      items: [
        item({
          rule: "Too many streams",
          count: 41,
          title: "Heat",
          facts: [
            { field: "concurrent_streams", actual: "3", threshold: "2" },
            { field: "new_field", actual: "x", threshold: null },
          ],
        }),
        item({ key: "far:2", kind: "far", places: ["Paris", "Madrid"], km: 1053, minutes: 40 }),
        item({
          key: "device:3",
          kind: "device",
          device: "SHIELD",
          member: null,
          user_id: null,
          account: "bob",
        }),
      ],
    };
    show(<WatchBlock />);
    expect(await screen.findByText("Too many streams")).toBeTruthy();
    expect(
      screen.getByText(/41 times in 30 days · 3 plays at once \(limit: 2\) · new field : x · Heat/),
    ).toBeTruthy();
    expect(screen.getByText("Paris then Madrid: too far apart")).toBeTruthy();
    expect(screen.getByText(/1053 km, 40 min between the two/)).toBeTruthy();
    expect(screen.getByText("« SHIELD »: « that was not me »")).toBeTruthy();
    expect(screen.getByText(/Tracearr does not answer/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Nothing unusual: Too many streams, Sam/ }));
    await waitFor(() =>
      expect(sent).toEqual([{ path: "/admin/media/watch/settle", body: { key: "rule:1" } }]),
    );
  });
});
