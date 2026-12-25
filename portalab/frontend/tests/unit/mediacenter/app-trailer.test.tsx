import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExtraVideo } from "../../../src/features/media/detail/Extras";
import { TitleBackdrop } from "../../../src/features/mediacenter/app/backdrop";
import {
  GIVE_UP_MS,
  REVEAL_MS,
  START_MS,
  trailersOf,
  useTrailer,
} from "../../../src/features/mediacenter/app/trailer";

const HOST = "https://www.youtube-nocookie.com";
const A = "aaaaaaaaaaa";
const B = "bbbbbbbbbbb";

function Page({ videos = [A, B], owner = "m-1", held = false }) {
  const trailer = useTrailer(owner, videos, held);
  return (
    <>
      <TitleBackdrop images={["/a", "/b"]} trailer={trailer} />
      {trailer.controls}
    </>
  );
}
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
  });
  afterEach(() => vi.useRealTimers());

  it("keeps the trailers and teasers YouTube has, short ones, each once", () => {
    const video = (youtube: string | null, kind: string, duration_s: number | null = null) =>
      ({
        index: 0,
        site: youtube ? "youtube" : "service",
        youtube,
        kind,
        duration_s,
        name: "",
      }) as ExtraVideo;
    expect(
      trailersOf([video(null, "trailer"), video(A, "trailer"), video(A, "teaser"), video(B, "teaser", 90)]),
    ).toEqual([A, B]);
    expect(trailersOf([video(A, "featurette"), video(B, "trailer", 3600)])).toEqual([]);
    expect(trailersOf(undefined)).toEqual([]);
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
    expect(screen.queryByRole("button")).toBeNull();
    expect(document.querySelector("img[data-active]")).not.toBeNull();
  });

  it("gives way to the images as it ends", () => {
    render(<Page />);
    wait(START_MS);
    tell(playing);
    wait(REVEAL_MS);
    tell({ event: "infoDelivery", info: { currentTime: 119 } });
    expect(frame()).toBeNull();
    expect(window.localStorage).toHaveLength(0); // the next title's still plays
  });

  it("stays paused on the next titles once the member paused it, and resumes where it was", () => {
    const { rerender } = render(<Page />);
    wait(START_MS);
    tell(playing);
    wait(REVEAL_MS);
    tell({ event: "infoDelivery", info: { currentTime: 42.7 } });
    fireEvent.click(screen.getByRole("button", { name: /pause/i }));
    expect(frame()).toBeNull();
    rerender(<Page owner="m-2" />);
    wait(START_MS * 2);
    expect(frame()).toBeNull();
    rerender(<Page owner="m-1" />);
    fireEvent.click(screen.getByRole("button", { name: /play/i }));
    expect(frame()).not.toBeNull();
    expect(window.localStorage).toHaveLength(0);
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
  });

  it("waits to be asked for with less motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
    })) as unknown as typeof window.matchMedia;
    try {
      render(<Page />);
      wait(START_MS * 2);
      expect(frame()).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /play/i }));
      expect(frame()).not.toBeNull();
    } finally {
      window.matchMedia = original;
    }
  });
});
