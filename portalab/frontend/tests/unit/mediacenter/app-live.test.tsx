import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 663: on « Featured », the live TV as a small row leading to the TV guide, and the radio under it — whichever
// kinds are ticked; the guide is a screen of the app, an airing told in a sheet with its channel one tap away.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { AppShell } from "../../../src/features/mediacenter/app/AppShell";
import { json } from "../../support/fake-api";

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const airing = (title: string, from: number, to: number) => ({
  title,
  begins_at: at(from),
  ends_at: at(to),
  kind: "movie",
  series: null,
  label: null,
  summary: `About ${title}`,
  year: 2002,
  rating: null,
  image: null,
});
const LIVE = {
  enabled: true,
  reason: null,
  qualities: ["original"],
  channels: [
    {
      key: "C1",
      number: "1",
      name: "Kids TV",
      logo: null,
      airings: [airing("Spirit", -10, 60), airing("Cube", 60, 150)],
    },
  ],
};
const RADIO = {
  available: true,
  station: "Retro Rock",
  on_air: true,
  current: { title: "Shock Me", artist: "Kiss" },
  upcoming: [],
  recent: [],
};

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount(path: string, live: unknown = LIVE) {
  fake.handler = (request) => {
    const { pathname } = new URL(request.url);
    if (pathname === "/api/v1/me/permissions") return json(200, { permissions: ["media.play"], roles: [] });
    if (pathname === "/api/v1/media/live") return json(200, live);
    if (pathname === "/api/v1/media/radio") return json(200, RADIO);
    if (pathname === "/api/v1/media") return json(200, { items: [], total: 0, next_cursor: null });
    return json(200, pathname.endsWith("/list") ? { items: [] } : []);
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/app/*" element={<AppShell />} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("live TV and the radio on « Featured »", () => {
  it("stay there whichever kinds are ticked, the row leading to the TV guide", async () => {
    mount("/app/media");
    expect(await screen.findByRole("region", { name: "Live TV" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Films" }));
    const live = await screen.findByRole("region", { name: "Live TV" });
    expect(within(live).getByRole("button", { name: /Spirit/ })).toBeTruthy();
    expect(
      within(await screen.findByRole("region", { name: "Live radio" })).getByText("Shock Me"),
    ).toBeTruthy();
    fireEvent.click(within(live).getByRole("button", { name: "TV guide" }));
    expect(screen.getByTestId("where").textContent).toBe("/app/live");
    expect(await screen.findByRole("heading", { level: 1, name: "TV guide" })).toBeTruthy();
  });
});

describe("the TV guide in the app", () => {
  it("tells an airing in a sheet, and plays its channel", async () => {
    mount("/app/live");
    fireEvent.click(await screen.findByRole("button", { name: /Cube/ }));
    const sheet = await screen.findByRole("dialog", { name: "Cube" });
    expect(within(sheet).getByText("About Cube")).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: /Kids TV/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/live/C1");
  });

  it("says so when live TV is not open to the profile", async () => {
    mount("/app/live", { enabled: false, reason: "restricted", qualities: [], channels: [] });
    expect(await screen.findByText("Live TV is not open to this profile.")).toBeTruthy();
  });
});
