import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PipProblem, pipOffered, usePip } from "../../../src/features/media/player/pip";

// The small window: a phone that refuses it says why instead of a button that does nothing.

const CHROME = "Mozilla/5.0 (X11; Linux x86_64) Chrome/140.0.0.0";
const PHONE = "Mozilla/5.0 (Linux; Android 13; Mi) Chrome/140.0.0.0 Mobile";

function browser({ agent = CHROME, enabled = true, ready = 4 } = {}) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(agent);
  vi.spyOn(HTMLMediaElement.prototype, "readyState", "get").mockReturnValue(ready);
  Object.defineProperty(document, "pictureInPictureEnabled", { configurable: true, value: enabled });
}
const element = (value: Element | null) =>
  Object.defineProperty(document, "pictureInPictureElement", { configurable: true, value });

function show(request: () => Promise<unknown>) {
  const problems: PipProblem[] = [];
  const asked = vi.fn(request);
  Object.defineProperty(HTMLVideoElement.prototype, "requestPictureInPicture", {
    configurable: true,
    value: asked,
  });
  function Player() {
    const video = useRef<HTMLVideoElement>(null);
    const pip = usePip(video, (problem) => problems.push(problem));
    return (
      <>
        {/* biome-ignore lint/a11y/useMediaCaption: a test */}
        <video ref={video} />
        <button type="button" onClick={pip.toggle}>
          {pip.active ? "on" : "off"}
        </button>
      </>
    );
  }
  render(<Player />);
  const video = document.querySelector("video") as HTMLVideoElement;
  return {
    problems,
    asked,
    press: () => act(async () => void fireEvent.click(screen.getByRole("button"))),
    fire: (name: string) => act(async () => void video.dispatchEvent(new Event(name))),
    video,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const name of ["pictureInPictureEnabled", "pictureInPictureElement"])
    Reflect.deleteProperty(document, name);
  Reflect.deleteProperty(HTMLVideoElement.prototype, "requestPictureInPicture");
});

describe("picture in picture", () => {
  it("is offered when the browser can, and on Android where it only has to be allowed", () => {
    expect(pipOffered()).toBe(false); // a browser without the feature
    browser();
    expect(pipOffered()).toBe(true);
    browser({ enabled: false });
    expect(pipOffered()).toBe(false);
    browser({ enabled: false, agent: PHONE });
    expect(pipOffered()).toBe(true);
  });

  it("opens the small window, then closes it, without a word", async () => {
    browser({ agent: PHONE });
    const exit = vi.fn(() => Promise.resolve());
    Object.defineProperty(document, "exitPictureInPicture", { configurable: true, value: exit });
    const player = show(() => Promise.resolve({}));
    await player.press();
    await player.fire("enterpictureinpicture");
    expect(screen.getByRole("button").textContent).toBe("on");
    element(player.video);
    await player.press();
    await player.fire("leavepictureinpicture");
    expect(exit).toHaveBeenCalledOnce();
    expect(player.asked).toHaveBeenCalledOnce();
    expect(screen.getByRole("button").textContent).toBe("off");
    expect(player.problems).toEqual([]);
  });

  it("tells an Android phone what to allow when it is turned off", async () => {
    browser({ agent: PHONE, enabled: false });
    const off = show(() => Promise.resolve({}));
    await off.press();
    expect(off.asked).not.toHaveBeenCalled();
    expect(off.problems).toEqual(["android"]);
  });

  it("tells a refusal of the system from another failure", async () => {
    browser({ agent: PHONE });
    const names = ["NotSupportedError", "InvalidStateError"];
    const player = show(() => Promise.reject(new DOMException("", names.shift())));
    await player.press();
    await player.press();
    expect(player.problems).toEqual(["android", "failed"]);
  });

  it("notices a window closed at once by the phone, not one the member closed later", async () => {
    vi.useFakeTimers();
    browser({ agent: PHONE });
    const player = show(() => Promise.resolve({}));
    await player.press();
    await player.fire("enterpictureinpicture");
    await player.fire("leavepictureinpicture");
    expect(player.problems).toEqual(["android"]);
    await player.fire("enterpictureinpicture");
    vi.advanceTimersByTime(5_000);
    await player.fire("leavepictureinpicture");
    expect(player.problems).toEqual(["android"]);
  });

  it("does not wait for ever for an answer", async () => {
    vi.useFakeTimers();
    browser();
    const player = show(() => new Promise(() => undefined));
    await player.press();
    expect(player.problems).toEqual([]);
    act(() => void vi.advanceTimersByTime(4_000));
    expect(player.problems).toEqual(["failed"]);
  });

  it("asks to wait while the video is not loaded", async () => {
    browser({ ready: 0 });
    const player = show(() => Promise.resolve({}));
    await player.press();
    expect(player.asked).not.toHaveBeenCalled();
    expect(player.problems).toEqual(["wait"]);
  });
});
