import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider, useLocation } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 553 — live TV: the guide shows each channel with what is on and what comes next; a channel plays
// over the whole screen under the player's ticket, the remote's channel keys zap (the old stream stopped),
// back leaves; closed or restricted, it says so.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("hls.js", () => {
  class FakeHls {
    static isSupported() {
      return true;
    }
    static Events = { ERROR: "hlsError", MANIFEST_PARSED: "hlsManifestParsed" };
    static ErrorTypes = { MEDIA_ERROR: "mediaError", NETWORK_ERROR: "networkError" };
    on() {}
    loadSource(url: string) {
      sources.push(url);
    }
    attachMedia() {}
    destroy() {}
  }
  return { default: FakeHls };
});

import { LivePage, LiveWatchPage } from "../../../src/features/media/live/LivePage";
import { json } from "../../support/fake-api";

const sources: string[] = [];
const NOW = Date.now();
const iso = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const airing = (title: string, from: number, to: number, extra: Record<string, unknown> = {}) => ({
  title,
  begins_at: iso(from),
  ends_at: iso(to),
  kind: "movie",
  series: null,
  label: null,
  summary: null,
  year: null,
  rating: null,
  image: null,
  ...extra,
});
const GUIDE = {
  enabled: true,
  reason: null,
  qualities: ["original", "20m"],
  channels: [
    { key: "C1", number: "1", name: "Kids TV", logo: null, airings: [] },
    {
      key: "C6",
      number: "6",
      name: "RetroToon",
      logo: "a".repeat(24),
      airings: [
        airing("Spirit", -10, 20, { year: 2002 }),
        airing("Le Crabe aux pinces d'or", 20, 42, { kind: "episode", series: "Tintin", label: "S01E03" }),
      ],
    },
  ],
};
let guide: unknown = GUIDE;
let asked: Array<{ path: string; body: unknown }> = [];

function serve() {
  fake.handler = async (request) => {
    const url = new URL(request.url);
    const body = request.method === "POST" ? await request.json().catch(() => null) : null;
    asked.push({ path: url.pathname, body });
    if (url.pathname === "/api/v1/me/permissions")
      return json(200, { permissions: ["media.play"], roles: [] });
    if (url.pathname === "/api/v1/media/live") return json(200, guide);
    const start = url.pathname.match(/^\/api\/v1\/media\/live\/([^/]+)\/start$/);
    if (start) {
      return json(200, {
        ticket: `ticket-${start[1]}`,
        playlist: "session/s1/base/index.m3u8",
        remote_playlist: null,
        video: "transcode",
        audio: "copy",
        subtitles: "none",
        width: 1280,
        height: 720,
        bitrate_kbps: null,
        video_codec: "h264",
        audio_codec: "aac",
      });
    }
    return json(200, {});
  };
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function mount(at: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      {
        path: "/media/live",
        element: (
          <>
            <LivePage />
            <Where />
          </>
        ),
      },
      {
        path: "/media/live/:channel",
        element: (
          <>
            <LiveWatchPage />
            <Where />
          </>
        ),
      },
      {
        path: "/tv/live/:channel",
        element: (
          <>
            <LiveWatchPage />
            <Where />
          </>
        ),
      },
    ],
    { initialEntries: [at] },
  );
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  return router;
}

beforeEach(() => {
  guide = GUIDE;
  asked = [];
  sources.length = 0;
  serve();
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: () => Promise.resolve(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => undefined });
});

describe("live TV", () => {
  it("shows the guide of every channel: an airing chosen tells what it is, its channel one click away", async () => {
    mount("/media/live");
    const spirit = await screen.findByRole("button", { name: /Spirit/ });
    expect(screen.getByRole("button", { name: /Tintin/ })).toBeTruthy(); // the episode, by its series
    fireEvent.click(spirit);
    const details = screen.getByRole("region", { name: "Spirit" });
    expect(details.textContent).toContain("6 · RetroToon");
    fireEvent.click(screen.getByRole("button", { name: "Watch RetroToon" }));
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/media/live/C6"));
  });

  it("says when live TV is closed, or not for this profile", async () => {
    guide = { enabled: false, reason: "restricted", channels: [], qualities: [] };
    mount("/media/live");
    expect(await screen.findByText("Live TV is not open to this profile.")).toBeTruthy();
  });

  it("plays a channel, zaps with the channel keys (the old stream stopped) and leaves", async () => {
    window.history.replaceState({ idx: 0 }, "");
    mount("/tv/live/C6");
    await waitFor(() =>
      expect(sources).toEqual(["/api/v1/media/player/ticket-C6/session/s1/base/index.m3u8"]),
    );
    expect(asked.find((a) => a.path === "/api/v1/media/live/C6/start")?.body).toEqual({
      quality: "original",
    });
    expect(screen.getByText("Spirit")).toBeTruthy();
    expect(screen.getByText("RetroToon", { exact: false })).toBeTruthy();
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowUp" }); // C6 is the last: the next is the first
    });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/tv/live/C1"));
    await waitFor(() =>
      expect(asked.some((a) => a.path === "/api/v1/media/player/ticket-C6/stop")).toBe(true),
    );
    await waitFor(() =>
      expect(sources.at(-1)).toBe("/api/v1/media/player/ticket-C1/session/s1/base/index.m3u8"),
    );
  });

  it("opens the guide from the player: this channel's airings, and every channel to move to", async () => {
    mount("/media/live/C6");
    await waitFor(() => expect(sources).toHaveLength(1));
    fireEvent.click(screen.getByRole("button", { name: "TV guide" }));
    const panel = screen.getByRole("complementary", { name: "TV guide" });
    expect(panel.textContent).toContain("On RetroToon");
    expect(panel.textContent).toContain("Le Crabe aux pinces d'or");
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowUp" }); // in the guide, the arrows move along the channels
    });
    act(() => {
      fireEvent.keyDown(window, { key: "Enter" });
    });
    await waitFor(() => expect(screen.getByTestId("where").textContent).toBe("/media/live/C1"));
  });

  it("says a channel no longer exists", async () => {
    mount("/media/live/C9");
    expect(await screen.findByText("This channel does not exist (any more).")).toBeTruthy();
  });
});
