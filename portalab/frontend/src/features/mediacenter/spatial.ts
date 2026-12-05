import { type RefObject, useEffect } from "react";

/**
 * A remote control's arrows and OK (POC « Media Center », TV): focus moves to the nearest element marked
 * ``data-nav`` in the arrow's direction — along a row first, then to the closest one of the next row — and
 * the page follows it. « Back » (Escape, Backspace, the remote's back key) calls ``onBack``.
 */
type Direction = "left" | "right" | "up" | "down";

const KEYS: Record<string, Direction> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};
const BACK = new Set(["Escape", "Backspace", "GoBack", "BrowserBack"]);

function centre(rect: DOMRect) {
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

/** The element the arrow leads to: in its direction, the main axis distance counting less than the
 * other one (stay on the row, then on the column). */
export function nextOf(from: HTMLElement, candidates: HTMLElement[], direction: Direction) {
  const origin = from.getBoundingClientRect();
  const o = centre(origin);
  let best: HTMLElement | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const candidate of candidates) {
    if (candidate === from) continue;
    const rect = candidate.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const c = centre(rect);
    const dx = c.x - o.x;
    const dy = c.y - o.y;
    let main: number;
    let cross: number;
    switch (direction) {
      case "right":
        if (rect.left < origin.right - 4) continue;
        main = dx;
        cross = Math.abs(dy);
        break;
      case "left":
        if (rect.right > origin.left + 4) continue;
        main = -dx;
        cross = Math.abs(dy);
        break;
      case "down":
        if (rect.top < origin.bottom - 4) continue;
        main = dy;
        cross = Math.abs(dx);
        break;
      default:
        if (rect.bottom > origin.top + 4) continue;
        main = -dy;
        cross = Math.abs(dx);
    }
    // along a row the next one must be on it; across rows the nearest column wins
    const score = direction === "left" || direction === "right" ? main + cross * 6 : main * 2 + cross;
    if (score < bestScore) {
      bestScore = score;
      best = candidate;
    }
  }
  return best;
}

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

export function useSpatialNav(
  root: RefObject<HTMLElement | null>,
  {
    enabled,
    onBack,
    reveal,
  }: { enabled: boolean; onBack: () => void; reveal?: ((element: HTMLElement) => void) | undefined },
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const scope = root.current;
      if (!scope) return;
      if (BACK.has(event.key) && !(event.key === "Backspace" && typing(event.target))) {
        event.preventDefault();
        onBack();
        return;
      }
      const direction = KEYS[event.key];
      if (!direction || typing(event.target)) return;
      const candidates = [...scope.querySelectorAll<HTMLElement>("[data-nav]:not([disabled])")];
      if (!candidates.length) return;
      event.preventDefault();
      const active = document.activeElement;
      const from = active instanceof HTMLElement && scope.contains(active) ? active : null;
      const next = from ? nextOf(from, candidates, direction) : candidates[0];
      if (!next) return;
      next.focus({ preventScroll: true });
      if (reveal) reveal(next);
      else next.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [root, enabled, onBack, reveal]);
}
