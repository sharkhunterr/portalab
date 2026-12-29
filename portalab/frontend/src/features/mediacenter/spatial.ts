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

/** The element the arrow leads to. Along a row: the next one on it. Across rows: the next row first — a short one
 * is never jumped over for a longer one beyond it — then its nearest column. */
export function nextOf(from: HTMLElement, candidates: HTMLElement[], direction: Direction) {
  const origin = from.getBoundingClientRect();
  const o = centre(origin);
  const ahead: { el: HTMLElement; gap: number; end: number; main: number; cross: number }[] = [];
  for (const el of candidates) {
    if (el === from) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;
    const c = centre(rect);
    const dx = Math.abs(c.x - o.x);
    const dy = Math.abs(c.y - o.y);
    const [gap, end, main, cross] =
      direction === "right"
        ? [rect.left - origin.right, 0, dx, dy]
        : direction === "left"
          ? [origin.left - rect.right, 0, dx, dy]
          : direction === "down"
            ? [rect.top - origin.bottom, rect.bottom - origin.bottom, dy, dx]
            : [origin.top - rect.bottom, origin.top - rect.top, dy, dx];
    if (gap >= -4) ahead.push({ el, gap, end, main, cross });
  }
  if (!ahead.length) return null;
  const across = direction === "up" || direction === "down";
  const near = ahead.reduce((a, b) => (b.gap < a.gap ? b : a));
  const row = across ? ahead.filter((a) => a.gap < near.end) : ahead;
  const score = (a: (typeof ahead)[number]) => (across ? a.cross + a.main * 0.1 : a.main + a.cross * 6);
  return (row.length ? row : ahead).reduce((a, b) => (score(b) < score(a) ? b : a)).el;
}

function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/** Whether the arrow belongs to the field in focus: its caret, a list's choices — a one-line field gives up and
 * down back to the remote (issue 672: it could not be left). */
function kept(target: EventTarget | null, direction: Direction): boolean {
  if (!typing(target)) return false;
  return !((target as HTMLElement).tagName === "INPUT" && (direction === "up" || direction === "down"));
}

/** The remote's « back » (a field being typed in keeps its Backspace). */
export function isBack(event: Pick<KeyboardEvent, "key" | "target">): boolean {
  if (!BACK.has(event.key)) return false;
  const field = event.target instanceof HTMLInputElement ? event.target : null;
  return (
    event.key !== "Backspace" ||
    !typing(event.target) ||
    field?.type === "range" ||
    field?.type === "checkbox"
  );
}

export function directionOf(key: string): Direction | undefined {
  return KEYS[key];
}

export function useSpatialNav(
  root: RefObject<HTMLElement | null> | (() => HTMLElement | null),
  {
    enabled,
    onBack,
    reveal,
    selector = "[data-nav]:not([disabled])",
  }: {
    enabled: boolean;
    onBack: () => void;
    reveal?: ((element: HTMLElement) => void) | undefined;
    /** what the remote goes through */
    selector?: string | undefined;
  },
) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const scope = typeof root === "function" ? root() : root.current;
      if (!scope || event.defaultPrevented) return;
      if (isBack(event)) {
        event.preventDefault();
        onBack();
        return;
      }
      const direction = KEYS[event.key];
      if (!direction || kept(event.target, direction)) return;
      const candidates = [...scope.querySelectorAll<HTMLElement>(selector)];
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
  }, [root, enabled, onBack, reveal, selector]);
}
