import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "../../../src/api/client";
import { TitleBackdrop } from "../../../src/features/mediacenter/app/backdrop";
import {
  FOCUS_MS,
  GIVE_UP_MS,
  REVEAL_MS,
  START_MS,
  type TrailerVideo,
  useTrailer,
  useTrailerChoice,
} from "../../../src/features/mediacenter/app/trailer";

const HOST = "https://www.youtube-nocookie.com";
const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";
const TUBE = [{ youtube: A }, { youtube: B }];
const STREAM = "/api/v1/media/m-1/extras/videos/0/stream";

const SETTING = "media.apps.backgroundTrailers";
let account: Record<string, unknown> = {};
let client: QueryClient;

function Title({ videos = TUBE as TrailerVideo[], owner = "m-1", held = false, kind = "movie" }) {
  const trailer = useTrailer(owner, videos, useTrailerChoice(kind), held);
  return (
    <>
      <TitleBackdrop images={["/a", "/b"]} trailer={trailer} />
      {trailer.controls}
    </>
  );
}
function Page(props: Parameters<typeof Title>[0]) {
  return (
    <QueryClientProvider client={client}>
      <Title {...props} />
    </QueryClientProvider>
  );
}
const toggle = () => screen.getByRole("switch", { name: "Trailer in the background" });
const frame = () => document.querySelector<HTMLIFrameElement>(".mc-trailer iframe");
const live = () => document.querySelector(".mc-trailer[data-live]") !== null;
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
/** The player's frame tells something. */
function tell(data: unknown, origin = HOST, source = frame()?.contentWindow ?? null) {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(data), origin, source }));
  });
}
const playing = { event: "infoDelivery", info: { playerState: 1, currentTime: 0.1, duration: 120 } };
/** What the page asked of the player. */
function asked(): { calls: string[] } {
  const seen = { calls: [] as string[] };
  const target = frame()?.contentWindow as Window;
  vi.spyOn(target, "postMessage").mockImplementation(((raw: string, to: string) => {
    expect(to).toBe(HOST);
    seen.calls.push(JSON.parse(raw).func ?? JSON.parse(raw).event);
  }) as typeof target.postMessage);
  return seen;
}

describe("a title's trailer behind its page (issue 667)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
    account = { [SETTING]: true };
    client = new QueryClient();
    client.setQueryData(["me", "preferences", "shell"], account);
    vi.spyOn(api, "PUT").mockImplementation((async (_: string, init: { body: Record<string, unknown> }) => {
      Object.assign(account, init.body);
      return { data: {} };
    }) as never);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows it only once it plays, silent, over the images", () => {
    render(<Page />);
    expect(frame()).toBeNull(); // nothing asked of YouTube for a page only glanced at
    wait(START_MS);
    const src = new URL(frame()?.src ?? "");
    expect(src.origin).toBe(HOST);
    expect(src.pathname).toBe(`/embed/${A}`);
    expect(src.searchParams.get("mute")).toBe("1");
    expect(frame()?.getAttribute("sandbox")).not.toContain("popups");
    expect(frame()?.closest("[inert]")).not.toBeNull();
    expect(live()).toBe(false);
    tell(playing);
    wait(REVEAL_MS);
    expect(live()).toBe(true);
    // out of focus while YouTube's pause sign is in its middle
    expect(document.querySelector("[data-sharp]")).toBeNull();
    wait(FOCUS_MS - REVEAL_MS);
    expect(document.querySelector("[data-sharp]")).not.toBeNull();
    // the images no longer take turns under it
    wait(20_000);
    expect(document.querySelectorAll("img")).toHaveLength(1);
  });

  it("listens to the player's frame only", () => {
    render(<Page />);
    wait(START_MS);
    tell(playing, "https://elsewhere.example");
    tell(playing, HOST, window);
    wait(REVEAL_MS);
    expect(live()).toBe(false);
  });

  it("tries the next one when refused, then leaves the images", () => {
    render(<Page />);
    wait(START_MS);
    tell({ event: "onError", info: 150 });
    expect(frame()?.src).toContain(B);
    wait(GIVE_UP_MS); // nothing plays: the browser blocks it
    expect(frame()).toBeNull();
    expect(screen.queryByRole("button")).toBeNull(); // no sound to turn on
    expect(document.querySelector("img[data-active]")).not.toBeNull();
  });

  it("gives way to the images as it ends", () => {
    render(<Page />);
    wait(START_MS);
    tell(playing);
    wait(REVEAL_MS);
    tell({ event: "infoDelivery", info: { currentTime: 119 } });
    expect(frame()).toBeNull();
    expect(toggle()).toBeChecked(); // the next title's still plays
  });

  it("is one switch for every title, kept with the member's account", async () => {
    const { rerender } = render(<Page />);
    wait(START_MS);
    tell(playing);
    wait(REVEAL_MS);
    tell({ event: "infoDelivery", info: { currentTime: 42.7 } });
    fireEvent.click(toggle());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(frame()).toBeNull();
    expect(account[SETTING]).toBe(false);
    rerender(<Page owner="m-2" />);
    wait(START_MS * 2);
    expect(frame()).toBeNull();
    expect(toggle()).not.toBeChecked();
    fireEvent.click(toggle());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(frame()).not.toBeNull(); // at once: it was asked for
    expect(account[SETTING]).toBe(true);
  });

  it("resumes where it was when turned off then on", async () => {
    render(<Page />);
    wait(START_MS);
    tell(playing);
    tell({ event: "infoDelivery", info: { currentTime: 42.7 } });
    fireEvent.click(toggle());
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.click(toggle());
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(new URL(frame()?.src ?? "").searchParams.get("start")).toBe("42");
  });

  it("plays the media server's file, sharp at once, then YouTube's when it cannot", () => {
    const play = vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    const pause = vi.spyOn(HTMLMediaElement.prototype, "pause").mockReturnValue(undefined);
    const videos = [{ stream: STREAM }, { youtube: A }];
    const { rerender } = render(<Page videos={videos} />);
    wait(START_MS);
    const file = document.querySelector<HTMLVideoElement>(".mc-trailer video") as HTMLVideoElement;
    expect(file.getAttribute("src")).toBe(STREAM);
    expect(file.muted).toBe(true);
    expect(play).toHaveBeenCalled();
    expect(frame()).toBeNull(); // nothing asked of YouTube
    fireEvent(file, new Event("playing"));
    expect(document.querySelector(".mc-trailer[data-live][data-sharp]")).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /sound/i }));
    expect(file.muted).toBe(false);
    rerender(<Page videos={videos} held />);
    expect(pause).toHaveBeenCalled();
    expect(live()).toBe(false);
    rerender(<Page videos={videos} />);
    fireEvent(file, new Event("error"));
    expect(document.querySelector(".mc-trailer video")).toBeNull();
    expect(frame()?.src).toContain(A);
  });

  it("gives way to the images as the media server's file ends", () => {
    vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
    render(<Page videos={[{ stream: STREAM }]} />);
    wait(START_MS);
    const file = document.querySelector<HTMLVideoElement>(".mc-trailer video") as HTMLVideoElement;
    fireEvent(file, new Event("playing"));
    fireEvent(file, new Event("ended"));
    expect(document.querySelector(".mc-trailer")).toBeNull();
    expect(toggle()).toBeChecked();
  });

  it("offers no switch where YouTube has no trailers", () => {
    render(<Page kind="book" />);
    wait(START_MS * 2);
    expect(screen.queryByRole("switch")).toBeNull();
    expect(frame()).toBeNull();
  });

  it("turns the sound on, and goes on without it when the browser refuses", () => {
    render(<Page />);
    wait(START_MS);
    const seen = asked();
    tell(playing);
    wait(REVEAL_MS);
    fireEvent.click(screen.getByRole("button", { name: /sound/i }));
    expect(seen.calls).toContain("unMute");
    tell({ event: "onStateChange", info: 2 });
    expect(seen.calls.slice(-2)).toEqual(["mute", "playVideo"]);
    expect(screen.getByRole("button", { name: /sound/i })).toBeInTheDocument();
  });

  it("pauses while something else plays, and comes back", () => {
    const { rerender } = render(<Page />);
    wait(START_MS);
    const seen = asked();
    tell(playing);
    wait(REVEAL_MS);
    rerender(<Page held />);
    expect(live()).toBe(false);
    expect(seen.calls.at(-1)).toBe("pauseVideo");
    rerender(<Page />);
    expect(seen.calls.at(-1)).toBe("playVideo");
    tell(playing);
    wait(REVEAL_MS);
    expect(live()).toBe(true);
    expect(document.querySelector("[data-sharp]")).toBeNull(); // the sign comes back with it
  });

  it("waits to be asked for with less motion, then keeps to it on this device", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
    })) as unknown as typeof window.matchMedia;
    try {
      const first = render(<Page />);
      wait(START_MS * 2);
      expect(frame()).toBeNull();
      expect(toggle()).not.toBeChecked();
      fireEvent.click(toggle());
      expect(frame()).not.toBeNull();
      first.unmount();
      render(<Page owner="m-2" />);
      wait(START_MS);
      expect(frame()).not.toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });
});
