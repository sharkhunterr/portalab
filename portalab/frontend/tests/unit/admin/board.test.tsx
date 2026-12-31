import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 671 — the administrators' dashboard: only what the role may read is asked for and shown, a failing
// block never hides the others, an action refused by the server says why.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { historyOf } from "../../../src/features/admin/board/api";
import BoardPage from "../../../src/features/admin/board/BoardPage";
import { sayPlay } from "../../../src/features/admin/board/History";
import { sayChannels, sayQuality } from "../../../src/features/admin/board/Stream";
import { wordsOf } from "../../../src/features/admin/board/Waiting";
import { json } from "../../support/fake-api";

const PLAY = {
  key: "s:1",
  source: "server",
  id: null,
  title: "Dark",
  subtitle: null,
  episode: null,
  kind: "episode",
  state: "playing",
  position_s: 60,
  duration_s: 600,
  progress: 0.1,
  device: "TV",
  service: "Plex",
  user_id: "u1",
  member: "Sam",
  stoppable: true,
};

let asked: string[] = [];
let permissions: string[] = [];
let answers: Record<string, () => Response> = {};

beforeEach(() => {
  asked = [];
  answers = {};
  fake.handler = (request) => {
    const path = new URL(request.url).pathname.replace("/api/v1", "");
    asked.push(path);
    if (path === "/me/permissions") return json(200, { permissions, roles: [] });
    return answers[path]?.() ?? json(200, []);
  };
});

function open(at = "/admin/board") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <BoardPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("the administrators' dashboard", () => {
  it("shows a support role its tickets only, and asks nothing else of the server", async () => {
    permissions = ["tickets.manage"];
    answers["/support/tickets"] = () => json(200, { items: [], next_cursor: null });
    open();
    expect(await screen.findByRole("heading", { name: "Open tickets" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Members" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Play history" })).toBeNull();
    expect(asked.some((path) => path.startsWith("/admin/"))).toBe(false);
  });

  it("keeps the history from a role without the right, even by its address", async () => {
    permissions = [];
    open("/admin/board?tab=history");
    expect(await screen.findByText(/Nothing this dashboard shows/)).toBeInTheDocument();
    expect(asked).not.toContain("/admin/media/plays");
  });

  it("keeps a failing block to itself, and says why a play was not stopped", async () => {
    permissions = ["media.manage"];
    answers["/admin/media/playing"] = () => json(200, [PLAY]);
    answers["/admin/media/under-way"] = () => json(503, { code: "unavailable", title: "x", status: 503 });
    answers["/admin/media/requests"] = () => json(200, { items: [] });
    answers["/media/discovery/new"] = () => json(200, { shelf: "new", items: [], next_action: null });
    answers["/admin/media/playing/stop"] = () =>
      json(409, { code: "media.play_stop_refused", title: "refused", status: 409 });
    open();
    fireEvent.click(await screen.findByRole("button", { name: "Stop the play: Dark" }));
    fireEvent.click(await screen.findByRole("button", { name: "Stop the play" }));
    expect(await screen.findByText(/only stops a play with a Plex Pass/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Stop the play: Dark", hidden: true })).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Unavailable|unavailable/).length).toBeGreaterThan(0));
  });

  it("tells how a play is streamed: converted from what to what, by what, from where", async () => {
    permissions = ["media.manage"];
    const stream = {
      method: "transcode",
      video: "transcode",
      audio: "copy",
      subtitles: "burn",
      video_file: { codec: "hevc", resolution: "2160p", dynamic_range: "HDR10" },
      video_sent: { codec: "h264", resolution: "1080p", dynamic_range: "SDR" },
      audio_sent: { codec: "eac3", channels: "5.1(side)", language: "fre" },
      subtitles_file: { codec: "pgs", language: "Français" },
      bitrate: 8200,
      file_bitrate: 62000,
      bandwidth: 9600,
      decoder: null,
      encoder: "Intel (VAAPI)",
      speed: 4.2,
      throttled: false,
      network: "remote",
      secure: true,
      address: "81.2.69.142",
      place: { city: "Lyon", region: null, country: "France" },
    };
    answers["/admin/media/playing"] = () => json(200, [{ ...PLAY, stream }]);
    open();
    const value = async (label: string) =>
      (await screen.findByText(label, { selector: "dt" })).nextElementSibling?.textContent;
    expect(await screen.findByText("Transcoding")).toBeInTheDocument();
    expect(screen.getByText("1080p · 8.2 Mb/s")).toBeInTheDocument();
    expect(screen.queryByText("Bandwidth")).toBeNull(); // in short first, in full when asked
    fireEvent.click(screen.getByRole("button", { name: /^Details: Dark/ }));
    expect(await value("Picture")).toBe("4K HEVC HDR10 → 1080p H.264");
    expect(await value("Sound")).toBe("French · E-AC3 5.1 · not converted");
    expect(await value("Subtitles")).toBe("Français · PGS · drawn on the picture");
    expect(await value("Conversion")).toBe("Decoding: Processor · Encoding: Intel (VAAPI) · speed ×4.2");
    expect(await value("Bitrate")).toBe("62 Mb/s → 8.2 Mb/s");
    expect(await value("Bandwidth")).toBe("9.6 Mb/s set aside");
    expect(await value("Connection")).toBe("Remote · encrypted");
    expect(await value("IP address")).toBe("81.2.69.142");
    expect(await value("Place")).toBe("Lyon, France");
  });

  it("tells how past plays were streamed, on their line and unfolded, once their source answered", async () => {
    permissions = ["media.manage"];
    const play = {
      id: "p1",
      kind: "movie",
      title: "Heat",
      parent_title: null,
      member: "Sam",
      user_id: "u1",
      started_at: "2026-12-30T20:00:00Z",
      stopped_at: null,
      watched_s: 600,
      progress: 0.5,
      device: "TV",
      stream: "transcode",
      quality: null,
    };
    answers["/admin/media/plays"] = () =>
      json(200, { items: [play, { ...play, id: "p2", title: "Ronin" }], totals: null, next_cursor: null });
    answers["/admin/media/plays/streams"] = () =>
      json(200, [
        {
          play_id: "p1",
          method: "direct",
          video: "direct",
          video_sent: { codec: "hevc", resolution: "4k" },
          bitrate: 640,
          network: "local",
          address: "192.168.1.20",
        },
      ]);
    open("/admin/board?tab=history");
    expect(await screen.findByText("4K HEVC · 640 kb/s")).toBeInTheDocument();
    expect(screen.getByText("Home network")).toBeInTheDocument();
    expect(screen.getAllByText("Direct play")).toHaveLength(1); // the other play: nothing kept of it
    fireEvent.click(screen.getByRole("button", { name: "Details: Heat" }));
    expect((await screen.findByText("IP address")).nextElementSibling).toHaveTextContent("192.168.1.20");
  });

  it("says a picture converted to the format it had already", async () => {
    permissions = ["media.manage"];
    const same = { codec: "hevc", resolution: "720p" };
    const stream = { method: "transcode", video: "transcode", video_file: same, video_sent: same };
    answers["/admin/media/playing"] = () => json(200, [{ ...PLAY, stream }]);
    open();
    fireEvent.click(await screen.findByRole("button", { name: /^Details: Dark/ }));
    expect(screen.getByText("Picture", { selector: "dt" }).nextElementSibling).toHaveTextContent(
      "720p HEVC · encoded again",
    );
    expect(screen.getByText("Conversion").nextElementSibling).toHaveTextContent("Processor");
  });

  it("names qualities and channels as people do", () => {
    const words = { mono: "mono", stereo: "stereo" };
    expect(["2160p", "4k", "1080", "720p", "sd"].map(sayQuality)).toEqual([
      "4K",
      "4K",
      "1080p",
      "720p",
      "SD",
    ]);
    expect(["1", "2", "6", "8", "7.1", "5.1(side)"].map((c) => sayChannels(c, words))).toEqual([
      "mono",
      "stereo",
      "5.1",
      "7.1",
      "7.1",
      "5.1",
    ]);
  });

  it("says a play, a feedback and an address as one reads them", () => {
    expect(sayPlay({ title: "Lies", parent_title: "Dark", episode: "S01E02" })).toEqual({
      main: "Dark",
      sub: "S01E02 · Lies",
    });
    expect(sayPlay({ title: "Heat", parent_title: null, episode: null })).toEqual({
      main: "Heat",
      sub: null,
    });
    const words = { payload: { choice: "a", rating: 4, message: "Lovely, but slow." } };
    expect(wordsOf(words as unknown as Parameters<typeof wordsOf>[0])).toBe("Lovely, but slow.");
    expect(historyOf({ member: "u1", title: "Law & Order" })).toBe(
      "/admin/board?tab=history&period=all&member=u1&q=Law+%26+Order",
    );
  });
});
