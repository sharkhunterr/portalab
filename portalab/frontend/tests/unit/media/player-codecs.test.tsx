import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 673: the server is told what this device decodes, for this file; a format that fails all the same
// is given up for H.264, from where the film was; « Auto » counts what the file really weighs.
const fake = vi.hoisted(() => ({ handler: null as null | ((r: Request) => Promise<Response> | Response) }));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
type Handler = (event: string, data: unknown) => void;
const hls = vi.hoisted(() => ({
  instances: [] as Array<{ config: Record<string, unknown>; handlers: Record<string, Handler> }>,
}));
vi.mock("hls.js", () => {
  class FakeHls {
    static isSupported = () => true;
    static Events = {
      ERROR: "hlsError",
      MANIFEST_PARSED: "hlsManifestParsed",
      FRAG_LOADED: "hlsFragLoaded",
      INIT_PTS_FOUND: "hlsInitPtsFound",
    };
    static ErrorTypes = { MEDIA_ERROR: "mediaError" };
    static ErrorDetails = { BUFFER_ADD_CODEC_ERROR: "bufferAddCodecError" };
    handlers: Record<string, Handler> = {};
    constructor(public config: Record<string, unknown>) {
      hls.instances.push(this);
    }
    on(event: string, handler: Handler) {
      this.handlers[event] = handler;
    }
    loadSource() {}
    attachMedia() {}
    destroy() {}
    recoverMediaError() {}
  }
  return { default: FakeHls };
});

import type { PlayerVersion } from "../../../src/features/media/player/api";
import { type Codec, decodable, playsAsIs, told } from "../../../src/features/media/player/codecs";
import { PlayerPage } from "../../../src/features/media/player/PlayerPage";
import { autoLadder, autoStart, originalKbps } from "../../../src/features/media/player/quality";
import { json } from "../../support/fake-api";
import { INFO, VERSION } from "./player-fixtures";

const HEVC = {
  ...VERSION,
  video_codec: "hevc",
  bit_depth: 10,
  bitrate_kbps: 2800,
  label: "1080p · HEVC · mkv",
} as PlayerVersion;
const ID = "0190f0a0-0000-7000-8000-0000000000bb";
const TICKET = `${"a".repeat(40)}.${"b".repeat(24)}`;

/** A browser that plays the MP4 types matching ``accepted``. */
function browser(accepted: RegExp, smooth: boolean | null = null) {
  vi.stubGlobal("MediaSource", { isTypeSupported: (type: string) => accepted.test(type) });
  Object.defineProperty(navigator, "mediaCapabilities", {
    configurable: true,
    value:
      smooth === null
        ? undefined
        : { decodingInfo: async () => ({ supported: true, smooth, powerEfficient: smooth }) },
  });
}

beforeAll(() => {
  for (const name of ["play", "pause", "load"]) {
    Object.defineProperty(HTMLMediaElement.prototype, name, {
      configurable: true,
      value: () => Promise.resolve(),
    });
  }
});
beforeEach(() => browser(/^$/));
afterEach(() => {
  vi.unstubAllGlobals();
  hls.instances.length = 0;
  localStorage.clear();
  sessionStorage.clear();
});

describe("what the device decodes", () => {
  it("is asked for this file: its picture's codec and depth, its own sound tracks", async () => {
    browser(/hvc1\.2\.4|ec-3|ac-3|opus/);
    expect(await decodable(HEVC, false)).toEqual(["hevc10", "eac3"]);
    expect(await decodable({ ...HEVC, bit_depth: 8 }, false)).toEqual(["eac3"]); // 8 bits: another profile
    expect(await decodable(VERSION as PlayerVersion, false)).toEqual(["eac3"]); // H.264 is never asked
    browser(/hev1/);
    expect(await decodable({ ...HEVC, width: 3840 }, false)).toEqual(["hevc10", "to_hevc"]);
    browser(/av01/);
    expect(await decodable({ ...HEVC, video_codec: "av1" }, false)).toEqual(["av110"]);
    browser(/^$/);
    expect(await decodable(HEVC, false)).toEqual([]);
  });

  it("is not claimed where the browser says it would stutter", async () => {
    browser(/hvc1/, false);
    expect(await decodable(HEVC, false)).toEqual([]);
    browser(/hvc1/, true);
    expect(await decodable(HEVC, false)).toEqual(["hevc10", "to_hevc"]);
  });

  it("asks for HEVC conversions only where one is made", () => {
    const all: Codec[] = ["hevc10", "to_hevc", "eac3"];
    expect(told(all, HEVC, false)).toEqual(["hevc10", "eac3"]); // sent as it is
    expect(told(all, HEVC, true)).toEqual(all); // a lower quality, a subtitle in the picture
    expect(told(["to_hevc"], HEVC, false)).toEqual([]); // not decoded at this size: never sent as it is
    expect(told(["to_hevc"], { ...HEVC, video_codec: "mpeg4" }, false)).toEqual(["to_hevc"]);
    expect(told(["to_hevc"], VERSION as PlayerVersion, false)).toEqual([]); // H.264 plays everywhere
  });

  it("makes « Auto » count the file's own weight, and keep it on a connection that carries it", () => {
    const all = INFO.qualities;
    expect(playsAsIs(HEVC, ["hevc10"])).toBe(true);
    expect(playsAsIs(HEVC, ["hevc"])).toBe(false);
    expect(originalKbps(HEVC)).toBe(20_000); // converted
    expect(originalKbps(HEVC, ["hevc10"])).toBe(2800); // as it is
    expect(autoLadder(all, HEVC, ["hevc10"])).toEqual(["original", "2m", "1500k", "720k", "320k"]);
    const phone = { type: "cellular", effectiveType: "4g" };
    expect(autoStart(all, phone, 4000, 2800)).toBe("original");
    expect(autoStart(all, phone, 4000, 20_000)).toBe("4m");
  });
});

describe("the player", () => {
  function play() {
    const starts: Array<Record<string, unknown>> = [];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/player")) return json(200, { ...INFO, item: { ...INFO.item, versions: [HEVC] } });
      if (path.endsWith("/player/start")) {
        const body = (await request.json()) as Record<string, unknown>;
        starts.push(body);
        const direct = (body.decodes as string[]).includes("hevc10");
        return json(200, {
          ticket: TICKET,
          playlist: `session/s${starts.length}/base/index.m3u8`,
          video: direct ? "copy" : "transcode",
          audio: "transcode",
          subtitles: "none",
          width: 1920,
          height: 800,
          bitrate_kbps: direct ? 2900 : 20_000,
          video_codec: direct ? "hevc" : "h264",
          audio_codec: "aac",
        });
      }
      return request.method === "POST" ? new Response(null, { status: 204 }) : json(200, { cues: [] });
    };
    const router = createMemoryRouter([{ path: "/media/:objectId/watch", element: <PlayerPage /> }], {
      initialEntries: [`/media/${ID}/watch`],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    return starts;
  }

  it("asks for the file as it is, and falls back to H.264 where it was when the browser refuses it", async () => {
    browser(/hvc1/);
    const starts = play();
    fireEvent.click(await screen.findByRole("button", { name: /20:34/ }));
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    expect(starts[0]).toMatchObject({ quality: "original", decodes: ["hevc10"] });
    expect(hls.instances[0]?.config.maxBufferLength).toBe(60); // sent as it is: more ahead

    await act(async () => {
      hls.instances[0]?.handlers.hlsError?.("hlsError", { details: "bufferAddCodecError", fatal: false });
    });
    await waitFor(() => expect(hls.instances).toHaveLength(2));
    expect(starts[1]).toMatchObject({ quality: "original", decodes: [] });
    expect(hls.instances[1]?.config.startPosition).toBe(1234); // failed before a picture: still the resume point
    expect(JSON.parse(sessionStorage.getItem("portalab.player.refused") ?? "[]")).toEqual(["hevc10"]);

    // and the settings say why it is converted
    fireEvent.click(screen.getByRole("button", { name: "Playback settings" }));
    fireEvent.click(await screen.findByRole("button", { name: /Playback info/ }));
    expect(await screen.findByText(/does not play HEVC/)).toBeTruthy();
  });

  it("counts the film's own time when the file could only be cut a little before", async () => {
    browser(/hvc1/);
    play();
    fireEvent.click(await screen.findByRole("button", { name: /20:34/ }));
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    await act(async () => {
      // the segment said to start at 1230 s starts at 1226: Plex counts from 10 s
      hls.instances[0]?.handlers.hlsInitPtsFound?.("hlsInitPtsFound", { initPTS: 6 * 1000, timescale: 1000 });
    });
    const video = document.querySelector("video") as HTMLVideoElement;
    Object.defineProperty(video, "currentTime", { configurable: true, writable: true, value: 1240 });
    await act(async () => {
      video.dispatchEvent(new Event("timeupdate"));
    });
    expect(screen.getByText(/^20:36 \//)).toBeTruthy(); // 1236 s
    fireEvent.click(screen.getByRole("button", { name: /30/ }));
    expect(video.currentTime).toBe(1270); // 1266 s in the film
  });

  it("tries to recover once from a decoding error, then gives the format up", async () => {
    browser(/hvc1/);
    const starts = play();
    fireEvent.click(await screen.findByRole("button", { name: /20:34/ }));
    await waitFor(() => expect(hls.instances).toHaveLength(1));
    const fail = () =>
      act(async () => {
        hls.instances[0]?.handlers.hlsError?.("hlsError", { type: "mediaError", fatal: true });
      });
    await fail();
    expect(starts).toHaveLength(1);
    await fail();
    await waitFor(() => expect(starts).toHaveLength(2));
    expect(starts[1]).toMatchObject({ decodes: [] });
  });
});
