import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKDROP_EVERY_MS, TitleBackdrop } from "../../../src/features/mediacenter/app/backdrop";

const shown = (container: HTMLElement) =>
  container.querySelector<HTMLImageElement>("img[data-active]")?.getAttribute("src");

describe("a title's backdrops in the app (issue 620)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fades the next backdrop in once it has loaded, then comes back to the first", () => {
    const { container } = render(<TitleBackdrop images={["/a", "/b"]} />);
    expect(container.querySelectorAll("img")).toHaveLength(1);
    expect(shown(container)).toBe("/a");

    act(() => vi.advanceTimersByTime(BACKDROP_EVERY_MS));
    const next = container.querySelector<HTMLImageElement>('img[src="/b"]');
    expect(next).not.toBeNull();
    expect(shown(container)).toBe("/a"); // not before it has loaded
    act(() => {
      fireEvent.load(next as HTMLImageElement);
    });
    expect(shown(container)).toBe("/b");
    expect(container.querySelector('img[src="/a"]')).not.toBeNull(); // still there, fading out
  });

  it("keeps a single image still when there is nothing else, or when blurred", () => {
    const one = render(<TitleBackdrop images={["/a", "/a"]} />);
    act(() => vi.advanceTimersByTime(BACKDROP_EVERY_MS * 2));
    expect(one.container.querySelectorAll("img")).toHaveLength(1);
    expect(one.container.querySelector("[data-turns]")).toBeNull();

    const blurred = render(<TitleBackdrop images={["/p", "/q"]} blur />);
    act(() => vi.advanceTimersByTime(BACKDROP_EVERY_MS * 2));
    expect(blurred.container.querySelectorAll("img")).toHaveLength(1);
    expect(blurred.container.querySelector("img[data-blur]")).not.toBeNull();
  });

  it("stays still for members who prefer less motion", () => {
    const original = window.matchMedia;
    window.matchMedia = ((query: string) => ({
      matches: query.includes("reduce"),
    })) as unknown as typeof window.matchMedia;
    try {
      const { container } = render(<TitleBackdrop images={["/a", "/b", "/c"]} />);
      act(() => vi.advanceTimersByTime(BACKDROP_EVERY_MS * 3));
      expect(container.querySelectorAll("img")).toHaveLength(1);
    } finally {
      window.matchMedia = original;
    }
  });
});
