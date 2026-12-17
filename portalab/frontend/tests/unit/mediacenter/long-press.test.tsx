import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaCard } from "../../../src/features/media/api";
import { CardView } from "../../../src/features/mediacenter/shared";

// Issue 548: on the phone a finger held on a card peeks at it; the click after lifting it opens nothing.

const CARD = { id: "m-1", title: "Alien", kind: "movie", year: 1979, image_id: null } as unknown as MediaCard;

afterEach(() => vi.useRealTimers());

function show() {
  const onOpen = vi.fn();
  const onPeek = vi.fn();
  // the poster asks which titles are leaving (#57): a query client, nothing answering
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });
  render(
    <QueryClientProvider client={client}>
      <CardView card={CARD} variant="app" onFocus={() => {}} onOpen={onOpen} onPeek={onPeek} />
    </QueryClientProvider>,
  );
  return { card: screen.getByRole("button", { name: /Alien/ }), onOpen, onPeek };
}

describe("a card's long press", () => {
  it("a tap opens the title", () => {
    const { card, onOpen, onPeek } = show();
    fireEvent.pointerDown(card, { clientX: 10, clientY: 10 });
    fireEvent.pointerUp(card);
    fireEvent.click(card);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onPeek).not.toHaveBeenCalled();
  });

  it("a held finger peeks, and the click that follows is swallowed wherever it lands", () => {
    vi.useFakeTimers();
    const { card, onOpen, onPeek } = show();
    fireEvent.pointerDown(card, { clientX: 10, clientY: 10 });
    act(() => vi.advanceTimersByTime(500));
    expect(onPeek).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(card);
    const elsewhere = vi.fn();
    document.body.addEventListener("click", elsewhere);
    fireEvent.click(document.body);
    expect(elsewhere).not.toHaveBeenCalled();
    fireEvent.click(card);
    expect(onOpen).not.toHaveBeenCalled();
    document.body.removeEventListener("click", elsewhere);
  });

  it("a finger that moves scrolls instead of peeking", () => {
    vi.useFakeTimers();
    const { card, onPeek } = show();
    fireEvent.pointerDown(card, { clientX: 10, clientY: 10 });
    fireEvent.pointerMove(card, { clientX: 40, clientY: 12 });
    act(() => vi.advanceTimersByTime(600));
    expect(onPeek).not.toHaveBeenCalled();
  });
});
