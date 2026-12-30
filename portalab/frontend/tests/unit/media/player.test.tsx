import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

// 027 (#2) — the portal's player: a resume point is offered, the stream starts with the remembered quality
// and the member's subtitle, hls.js reads the relayed playlist from the right position, a quality picked in
// the settings restarts the stream there (the old one stopped), text subtitles are drawn from the cues,
// and a member with no linked account is sent to link it.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

const hls = vi.hoisted(() => ({
  instances: [] as Array<{
    config: Record<string, unknown>;
    source?: string;
    handlers: Record<string, (event: string, data: unknown) => void>;
  }>,
}));
vi.mock("hls.js", () => {
  class FakeHls {
    static isSupported() {
      return true;
    }
    static Events = { ERROR: "hlsError", MANIFEST_PARSED: "hlsManifestParsed" };
    static ErrorTypes = { MEDIA_ERROR: "mediaError" };
    static ErrorDetails = { BUFFER_ADD_CODEC_ERROR: "bufferAddCodecError" };
    config: Record<string, unknown>;
    source?: string;
    constructor(config: Record<string, unknown>) {
      this.config = config;
      hls.instances.push(this);
    }
    handlers: Record<string, (event: string, data: unknown) => void> = {};
    on(event: string, handler: (event: string, data: unknown) => void) {
      this.handlers[event] = handler;
    }
    loadSource(url: string) {
      this.source = url;
    }
    attachMedia() {}
    destroy() {}
    recoverMediaError() {}
  }
  return { default: FakeHls };
});

import { PlayerPage } from "../../../src/features/media/player/PlayerPage";
import { loadPrefs } from "../../../src/features/media/player/prefs";
import {
  arrivesIn,
  arriving,
  autoLadder,
  autoStart,
  CAREFUL,
  clock,
  gather,
  holdFor,
  modeStart,
  originalKbps,
  QUALITY_FIRST,
  qualitiesFor,
  qualityHeight,
  recentSpeed,
  rememberSpeed,
  runningDry,
  SMOOTH,
  stepDown,
  stepUp,
  throughput,
  tuningOf,
} from "../../../src/features/media/player/quality";
import { json } from "../../support/fake-api";
import { INFO, VERSION } from "./player-fixtures";

const ID = "0190f0a0-0000-7000-8000-0000000000bb";
const TICKET = `${"a".repeat(40)}.${"b".repeat(24)}`;
beforeAll(() => {
  Object.defineProperty(HTMLMediaElement.prototype, "play", {
    configurable: true,
    value: () => Promise.resolve(),
  });
  Object.defineProperty(HTMLMediaElement.prototype, "pause", { configurable: true, value: () => undefined });
  Object.defineProperty(HTMLMediaElement.prototype, "load", { configurable: true, value: () => undefined });
});

afterEach(() => {
  hls.instances.length = 0;
  localStorage.clear();
});

function show(query = "") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(
    [
      { path: "/media/:objectId/watch", element: <PlayerPage /> },
      { path: "/media/:objectId", element: <p>Title page</p> },
      { path: "/settings/media-accounts", element: <p>Accounts</p> },
    ],
    { initialEntries: [`/media/${ID}/watch${query}`] },
  );
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe("player helpers", () => {
  it("offers every conversion up to the file's size, and « Auto » only those lighter than the file", () => {
    expect(qualitiesFor(INFO.qualities, VERSION)).toEqual(INFO.qualities); // 1080p: all, at the member's risk
    expect(qualitiesFor(INFO.qualities, { ...VERSION, width: 1280, height: 720 })).toEqual([
      "original",
      "4m",
      "3m",
      "2m",
      "1500k",
      "720k",
      "320k",
    ]); // never larger than the file
    // an H.264 file at 7.5 Mb/s: a heavier conversion is never better than the file itself
    expect(autoLadder(INFO.qualities, VERSION)).toEqual([
      "original",
      "6m",
      "4m",
      "3m",
      "2m",
      "1500k",
      "720k",
      "320k",
    ]);
    // an HEVC file is converted anyway: every 1080p step under the full-quality conversion (~20 Mb/s)
    const hevc = { ...VERSION, video_codec: "hevc" };
    expect(originalKbps(hevc)).toBe(20_000);
    expect(autoLadder(INFO.qualities, hevc).slice(0, 4)).toEqual(["original", "12m", "10m", "8m"]);
    expect(clock(3723)).toBe("1:02:03");
    expect(clock(65)).toBe("1:05");
  });

  it("« Auto » starts with the file on a good connection, converted on a phone's network", () => {
    const all = INFO.qualities;
    expect(autoStart(all, {})).toBe("original"); // nothing known (Safari, Firefox): the file as it is
    expect(autoStart(all, { type: "wifi" })).toBe("original");
    expect(autoStart(all, { type: "cellular", effectiveType: "4g" })).toBe("4m"); // a home's upload is the limit
    expect(autoStart(all, { type: "cellular", effectiveType: "3g" })).toBe("1500k");
    expect(autoStart(all, { type: "cellular", effectiveType: "2g" })).toBe("320k");
    expect(autoStart(all, { effectiveType: "3g" })).toBe("original"); // a computer's guess: not to be trusted
    expect(autoStart(all, { saveData: true })).toBe("1500k");
    expect(autoStart(["original"], { type: "cellular" })).toBe("original"); // nothing lower offered
  });

  it("« Auto » steps down to what the throughput carries, else to half the bitrate", () => {
    const all = INFO.qualities;
    expect(stepDown(all, "original", 20_400, 6_000_000)).toBe("4m"); // 6 Mb/s measured: 4.2 Mb/s of room
    expect(stepDown(all, "original", 20_400, null)).toBe("10m"); // nothing measured: half
    expect(stepDown(all, "4m", null, 1_000_000)).toBe("320k");
    expect(stepDown(all, "4m", null, null)).toBe("2m");
    expect(stepDown(all, "320k", null, null)).toBeNull(); // already the lowest
  });

  it("« Auto » raises the quality when the throughput carries it with room, never past a failed level", () => {
    const ladder = autoLadder(INFO.qualities, { ...VERSION, video_codec: "hevc" });
    expect(stepUp(ladder, "4m", 25_000_000, 20_000)).toBe("12m"); // 15 Mb/s of room: 12 Mb/s
    expect(stepUp(ladder, "4m", 40_000_000, 20_000)).toBe("original"); // full quality fits
    expect(stepUp(ladder, "4m", 40_000_000, 20_000, 12_000)).toBe("10m"); // 12 Mb/s stopped before
    expect(stepUp(ladder, "4m", 6_000_000, 20_000)).toBeNull(); // 3.6 Mb/s: nothing above 4 Mb/s
    expect(stepUp(ladder, "original", 90_000_000, 20_000)).toBeNull(); // already at the top
    expect(stepUp(ladder, "4m", null, 20_000)).toBeNull(); // nothing measured (Safari)
  });

  it("« Auto » follows the administrator's profile: margins and the start on a phone's network", () => {
    const all = INFO.qualities;
    const ladder = autoLadder(all, { ...VERSION, video_codec: "hevc" });
    // « Qualité »: 80 % of the throughput to raise, 85 % to lower, 8 Mb/s to start on 4G
    expect(stepUp(ladder, "4m", 15_000_000, 20_000, null, 80)).toBe("12m"); // 12 Mb/s of room
    expect(stepUp(ladder, "4m", 15_000_000, 20_000)).toBe("8m"); // « Prudent »: 9 Mb/s of room
    expect(stepDown(all, "original", 20_400, 6_000_000, 85)).toBe("4m"); // 5.1 Mb/s of room
    expect(stepDown(all, "original", 20_400, 12_000_000, 85)).toBe("10m");
    expect(stepDown(all, "original", 20_400, 12_000_000)).toBe("8m"); // « Prudent »: 8.4 Mb/s
    expect(autoStart(all, { type: "cellular" }, 8_000)).toBe("8m");
    expect(autoStart(all, { type: "cellular" }, CAREFUL.mobile_start_kbps)).toBe("4m");
  });

  // issue 659: « Auto » balanced (the administrator's profile), quality first or smooth first
  it("« Auto » moves as the mode picked, smooth first starting a conversion lighter", () => {
    const server = { ...CAREFUL, raise_margin: 70 };
    expect(tuningOf("auto", server)).toBe(server);
    expect(tuningOf("auto:quality", server)).toBe(QUALITY_FIRST);
    expect(tuningOf("auto:smooth", server)).toBe(SMOOTH);
    const hevc = { ...VERSION, video_codec: "hevc" };
    const ladder = autoLadder(INFO.qualities, hevc);
    expect(modeStart("auto", ladder, {}, CAREFUL, hevc)).toBe("original");
    expect(modeStart("auto:quality", ladder, {}, QUALITY_FIRST, hevc)).toBe("original");
    expect(modeStart("auto:smooth", ladder, {}, SMOOTH, hevc)).toBe("8m"); // converted: 8 Mb/s at most
    expect(modeStart("auto:smooth", ladder, { type: "cellular" }, SMOOTH, hevc)).toBe("2m"); // lighter still
    // a file the browser plays as it is is not converted: smooth first streams it so
    expect(modeStart("auto:smooth", autoLadder(INFO.qualities, VERSION), {}, SMOOTH, VERSION)).toBe(
      "original",
    );
    // smooth first lowers sooner and raises later than balanced
    expect(stepDown(INFO.qualities, "original", 20_400, 12_000_000, SMOOTH.lower_margin)).toBe("6m"); // 6.6 Mb/s
    expect(stepUp(ladder, "4m", 11_000_000, 20_000, null, SMOOTH.raise_margin)).toBeNull();
    expect(stepUp(ladder, "4m", 11_000_000, 20_000, null, CAREFUL.raise_margin)).toBe("6m");
  });

  it("tells how fast the segment on its way arrives, never a default", () => {
    const stats = (loaded: number, first: number, end = 0) => ({ loaded, loading: { first, end } });
    expect(arriving(null, 5000)).toBeNull();
    expect(arriving(stats(5000, 1000), 2000)).toBeNull(); // too early to tell
    expect(arriving(stats(5000, 1000), 5000)).toBe(10_000); // next to nothing after 4 s: it has collapsed
    expect(arriving(stats(1_000_000, 1000), 5000)).toBe(2_000_000);
    expect(arriving(stats(1_000_000, 1000, 2000), 5000)).toBe(8_000_000); // all there
    expect(throughput([3e6], 1)).toBe(3e6);
    expect(throughput([], 1)).toBeNull();
  });

  it("adds small segments up: a low quality's are measured too", () => {
    const second = { loaded: 90_000, loading: { first: 1000, end: 1100 } };
    let so = { bytes: 0, ms: 0 };
    const told: Array<number | null> = [];
    for (let i = 0; i < 3; i += 1) {
      const { bps, rest } = gather(so, second);
      told.push(bps);
      so = rest;
    }
    expect(told).toEqual([null, null, 7_200_000]); // 270 kB in 0.3 s
    expect(so).toEqual({ bytes: 0, ms: 0 });
    expect(gather(so, { loaded: 3e6, loading: { first: 0, end: 1 } }).bps).toBeGreaterThan(1e9); // a home's network
  });

  it("starts at what the connection carried lately, on the same kind of network", () => {
    const all = INFO.qualities;
    rememberSpeed(9_000_000, { type: "wifi" }, 1_000);
    expect(recentSpeed({ type: "wifi" }, 60_000)).toBe(9_000_000);
    expect(recentSpeed({ type: "cellular" }, 60_000)).toBeNull();
    expect(recentSpeed({ type: "wifi" }, 3_600_000)).toBeNull(); // too long ago
    const version = { ...VERSION, bitrate_kbps: 12_000 };
    expect(modeStart("auto", all, {}, CAREFUL, version, [], 9_000_000)).toBe("6m"); // 70 % of it
    expect(modeStart("auto", all, {}, QUALITY_FIRST, version, [], 100_000_000)).toBe("original");
    expect(modeStart("auto", all, { type: "cellular" }, CAREFUL, version, [], 40_000_000)).toBe("original");
    expect(modeStart("auto", all, { saveData: true }, CAREFUL, version, [], 40_000_000)).toBe("1500k");
  });

  it("lowers before the film runs dry, and waits longer to raise after each fall", () => {
    expect(runningDry(5, 3000, 3e6, 4000)).toBe(true);
    expect(runningDry(5, 3000, 6e6, 4000)).toBe(false); // it fills again
    expect(runningDry(30, 3000, 3e6, 4000)).toBe(false); // not yet
    expect(runningDry(5, 9, 3e6, 4000)).toBe(false); // the end of the film
    expect(runningDry(5, 3000, null, 4000)).toBe(false);
    // the segment on its way comes too late
    expect(runningDry(15, 3000, 5e5, 2500, 50)).toBe(true);
    expect(runningDry(45, 3000, 5e5, 2500, 50)).toBe(false); // it may come back
    expect(runningDry(60, 3000, 5e5, 2500, 50)).toBe(false);
    const slow = { loaded: 500_000, total: 3_000_000, loading: { first: 1000, end: 0 } };
    expect(arrivesIn(slow, 9000)).toBe(40); // 0.5 Mb/s, 20 Mb to come
    expect(arrivesIn({ ...slow, loaded: 0 }, 9000)).toBe(Number.POSITIVE_INFINITY); // nothing comes any more
    expect(arrivesIn({ ...slow, loading: { first: 1000, end: 2000 } }, 9000)).toBeNull();
    expect(holdFor(CAREFUL, 0, true)).toBe(20); // room to spare: soon
    expect([0, 1, 2, 5].map((n) => holdFor(CAREFUL, n, false))).toEqual([60, 120, 240, 240]);
    expect(holdFor(CAREFUL, 1, true)).toBe(40); // the connection came back
  });

  it("raises for a real gain only, and to the file itself with less room", () => {
    const all = INFO.qualities;
    expect(stepUp(all, "10m", 20_500_000, 30_000)).toBeNull(); // 12 Mb/s for 10: not worth a restart
    expect(stepUp(all, "4m", 10_000_000, 7_000)).toBe("6m");
    expect(stepUp(all, "4m", 10_000_000, 7_000, null, 60, true)).toBe("original");
  });

  it("names the picture a quality really gives", () => {
    const film = { ...VERSION, width: 1920 };
    expect(["8m", "4m", "2m", "720k"].map((key) => qualityHeight(key, film, false))).toEqual([
      1080, 720, 576, 270,
    ]);
    expect(["8m", "4m", "2m", "720k"].map((key) => qualityHeight(key, film, true))).toEqual([
      1080, 1080, 720, 404,
    ]);
    expect(qualityHeight("4m", { ...VERSION, width: 1280 }, true)).toBe(720); // never above the file
    expect(qualityHeight("original", film, true)).toBeNull();
  });

  it("reads the throughput as the median of the last segments", () => {
    expect(throughput([1, 2])).toBeNull();
    expect(throughput([9e6, 1e6, 30e6])).toBe(9e6); // one slow or fast segment does not sway it
  });

  it("turns the old default « original » into « auto » once, and keeps a quality chosen since", () => {
    localStorage.setItem("portalab.player", JSON.stringify({ quality: "original", volume: 0.5 }));
    expect(loadPrefs()).toMatchObject({ quality: "auto", volume: 0.5, v: 2 });
    localStorage.setItem("portalab.player", JSON.stringify({ quality: "original", v: 2 }));
    expect(loadPrefs().quality).toBe("original");
    localStorage.setItem("portalab.player", JSON.stringify({ quality: "8m" }));
    expect(loadPrefs().quality).toBe("8m");
  });
});

describe("player", () => {
  it("resumes, starts the stream, restarts it at another quality and draws the subtitles", async () => {
    const starts: Array<Record<string, unknown>> = [];
    const posts: string[] = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, INFO);
      if (path.endsWith("/player/start")) {
        starts.push((await request.json()) as Record<string, unknown>);
        return json(200, {
          ticket: `${TICKET}${starts.length}`.slice(0, 41) + TICKET.slice(41),
          playlist: `session/s${starts.length}/base/index.m3u8`,
          video: "copy",
          audio: "transcode",
          subtitles: "text",
          width: 1920,
          height: 800,
          bitrate_kbps: 5800,
          video_codec: "h264",
          audio_codec: "aac",
        });
      }
      if (path.endsWith("/subtitles"))
        return json(200, { cues: [{ start_s: 1234, end_s: 1240, text: "Mother?" }] });
      if (request.method === "POST") {
        posts.push(path.split("/").slice(-1)[0] ?? "");
        return new Response(null, { status: 204 });
      }
      return json(404, {});
    };
    localStorage.setItem("portalab.player", JSON.stringify({ quality: "8m" })); // forced by hand: kept
    show();

    fireEvent.click(await screen.findByRole("button", { name: /20:34/ })); // resume at 20:34
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]).toMatchObject({ item: "100", quality: "8m", subtitle: "s1", audio: "a1" });
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    expect(hls.instances[0]?.config.startPosition).toBe(1234);
    expect(hls.instances[0]?.source).toMatch(
      /^\/api\/v1\/media\/player\/.+\/session\/s1\/base\/index\.m3u8$/,
    );

    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 1235 });
    await act(async () => {
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(await screen.findByText("Mother?")).toBeTruthy();

    // the chapters: the one under the pointer, named (or numbered) with its picture
    const bar = document.querySelector(".player-bar") as HTMLElement;
    bar.getBoundingClientRect = () => ({ left: 0, width: 1000, top: 0, height: 10 }) as DOMRect;
    expect(document.querySelectorAll('.player-mark[data-kind="chapter"]')).toHaveLength(1);
    fireEvent.pointerMove(bar, { clientX: 200 });
    await waitFor(() => expect(document.querySelector(".player-hover")?.textContent).toContain("Chapter 1"));
    expect(document.querySelector(".player-hover img")?.getAttribute("src")).toMatch(
      /image\?ref=chapter%3A7%3A1$/,
    );
    fireEvent.pointerMove(bar, { clientX: 600 });
    await waitFor(() => expect(document.querySelector(".player-hover")?.textContent).toContain("Finale"));
    expect(document.querySelector(".player-hover img")).toBeNull();
    fireEvent.pointerLeave(bar);

    fireEvent.click(screen.getByRole("button", { name: "Playback settings" }));
    fireEvent.click(await screen.findByRole("button", { name: /Quality/ }));
    fireEvent.click(await screen.findByRole("button", { name: /4 Mb\/s · 720p/ }));
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]).toMatchObject({ quality: "4m" });
    await waitFor(() => expect(hls.instances[1]?.config.startPosition).toBe(1235)); // where it was
    await waitFor(() => expect(posts).toContain("stop")); // the first stream is let go
    expect(JSON.parse(localStorage.getItem("portalab.player") ?? "{}").quality).toBe("4m");
  });

  it("starts over from the beginning when asked, without the resume question", async () => {
    const starts: Array<Record<string, unknown>> = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, INFO);
      if (path.endsWith("/player/start")) {
        starts.push((await request.json()) as Record<string, unknown>);
        return json(200, {
          ticket: TICKET,
          playlist: "session/s9/base/index.m3u8",
          video: "copy",
          audio: "copy",
          subtitles: "none",
          width: null,
          height: null,
          bitrate_kbps: null,
          video_codec: null,
          audio_codec: null,
        });
      }
      return new Response(null, { status: 204 });
    };
    show("?start=0");
    await waitFor(() => expect(starts).toHaveLength(1));
    await waitFor(() => expect(hls.instances[0]?.config.startPosition).toBe(0));
    expect(screen.queryByRole("button", { name: /20:34/ })).toBeNull();
  });

  it("restarts at a lighter conversion when « Auto · smooth » is picked, and keeps that choice", async () => {
    const starts: Array<Record<string, unknown>> = [];
    const hevc = { ...INFO, item: { ...INFO.item, versions: [{ ...VERSION, video_codec: "hevc" }] } };
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, hevc);
      if (path.endsWith("/player/start")) {
        starts.push((await request.json()) as Record<string, unknown>);
        return json(200, {
          ticket: TICKET,
          playlist: `session/m${starts.length}/base/index.m3u8`,
          video: "transcode",
          audio: "transcode",
          subtitles: "none",
          width: 1920,
          height: 800,
          bitrate_kbps: 20_400,
          video_codec: "h264",
          audio_codec: "aac",
        });
      }
      return new Response(null, { status: 204 });
    };
    show("?start=0");
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]).toMatchObject({ quality: "original" }); // balanced: full quality on an unknown connection
    fireEvent.click(screen.getByRole("button", { name: "Playback settings" }));
    fireEvent.click(await screen.findByRole("button", { name: /Quality/ }));
    expect(screen.getByRole("button", { name: /Auto · balanced/ }).getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("button", { name: /Auto · quality/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Auto · smooth/ }));
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]).toMatchObject({ quality: "8m" });
    expect(JSON.parse(localStorage.getItem("portalab.player") ?? "{}").quality).toBe("auto:smooth");
  });

  it("« Auto » lowers the quality when the picture keeps stopping, and says so", async () => {
    const starts: Array<Record<string, unknown>> = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, INFO);
      if (path.endsWith("/player/start")) {
        starts.push((await request.json()) as Record<string, unknown>);
        return json(200, {
          ticket: TICKET,
          playlist: `session/s${starts.length}/base/index.m3u8`,
          video: "transcode",
          audio: "transcode",
          subtitles: "none",
          width: 1920,
          height: 1040,
          bitrate_kbps: 20_400,
          video_codec: "h264",
          audio_codec: "aac",
        });
      }
      return new Response(null, { status: 204 });
    };
    show("?start=0");
    await waitFor(() => expect(starts).toHaveLength(1));
    expect(starts[0]).toMatchObject({ quality: "original" }); // jsdom knows nothing of the connection
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    const video = document.querySelector("video") as HTMLVideoElement;
    await act(async () => {
      video.dispatchEvent(new Event("playing"));
      video.dispatchEvent(new Event("waiting")); // a stall…
      video.dispatchEvent(new Event("playing"));
      video.dispatchEvent(new Event("waiting")); // …and another within the minute
    });
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]).toMatchObject({ quality: "6m" }); // half of 20 Mb/s, within what this file offers
    expect(await screen.findByText("Slow connection: quality lowered to 6 Mb/s")).toBeInTheDocument();
    // the choice stays « Auto »: the next film starts from the connection again
    expect(JSON.parse(localStorage.getItem("portalab.player") ?? "{}").quality).toBeUndefined();
  });

  // the chapters at hand: the previous and next one, their list opened straight from the controls (the one
  // playing marked), the keyboard's « , » and « . », and the chapter's name beside the time
  it("steps through the chapters and opens their list from the controls", async () => {
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, INFO);
      if (path.endsWith("/player/start"))
        return json(200, {
          ticket: TICKET,
          playlist: "session/s9/base/index.m3u8",
          video: "copy",
          audio: "copy",
          subtitles: "none",
          width: null,
          height: null,
          bitrate_kbps: null,
          video_codec: null,
          audio_codec: null,
        });
      return new Response(null, { status: 204 });
    };
    show("?start=0");
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "duration", { configurable: true, value: 7000 });
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 1200 });
    const at = async (seconds: number) => {
      video.currentTime = seconds;
      await act(async () => {
        video.dispatchEvent(new Event("timeupdate"));
      });
    };
    await at(1200);
    expect(document.querySelector(".player-chapter-now")?.textContent).toBe("Chapter 1");

    fireEvent.click(screen.getByRole("button", { name: "Next chapter" }));
    expect(video.currentTime).toBe(3000);
    await at(3010);
    expect(document.querySelector(".player-chapter-now")?.textContent).toBe("Finale");
    // ten seconds in: « previous » goes back to the start of this one first, then to the one before
    fireEvent.click(screen.getByRole("button", { name: "Previous chapter" }));
    expect(video.currentTime).toBe(3000);
    await at(3001);
    fireEvent.keyDown(video, { key: "," });
    expect(video.currentTime).toBe(0);
    await at(5);
    fireEvent.keyDown(video, { key: "." });
    expect(video.currentTime).toBe(3000);
    await at(3020);

    fireEvent.click(screen.getByRole("button", { name: "Chapters" }));
    const menu = await screen.findByRole("dialog", { name: "Playback settings" });
    const finale = within(menu).getByRole("button", { name: /Finale/ });
    expect(finale.getAttribute("aria-pressed")).toBe("true"); // the one playing
    fireEvent.click(within(menu).getByRole("button", { name: /Chapter 1/ }));
    expect(video.currentTime).toBe(0);
    expect(screen.queryByRole("dialog", { name: "Playback settings" })).toBeNull(); // closed, playing on
  });

  it("asks a member with no linked account to link it", async () => {
    fake.handler = () => json(409, { code: "media.player_unlinked", title: "Link your account" });
    show();
    const link = await screen.findByRole("link", { name: /Link my account/ });
    fireEvent.click(link);
    expect(await screen.findByText("Accounts")).toBeTruthy();
  });
});
