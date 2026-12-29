import { type RefObject, useCallback, useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

/**
 * Issue 672 — what every screen of the TV needs of a remote: the element in focus brought into view (its row up,
 * itself centred along it), and the place found again when coming back from a title or a player — the same row,
 * the same card, as television apps do.
 */
export type Reveal = (element: HTMLElement, smooth?: boolean) => void;

const still = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** ``lead``: the share of the screen kept free above the row brought up. */
export function useReveal(scroller: RefObject<HTMLElement | null>, lead = 0): Reveal {
  return useCallback(
    (element, smooth = true) => {
      const behavior: ScrollBehavior = smooth && !still() ? "smooth" : "auto";
      const track = element.closest<HTMLElement>(".mc-row__track, [data-track]");
      if (track) {
        const t = track.getBoundingClientRect();
        const e = element.getBoundingClientRect();
        track.scrollTo?.({
          left: track.scrollLeft + e.left - t.left - (t.width - e.width) / 2,
          behavior,
        });
      }
      const box = scroller.current;
      if (!box) return;
      const block = element.closest<HTMLElement>("[data-block], .mc-row");
      if (!block || block.dataset.block === "head") {
        box.scrollTo?.({ top: 0, behavior });
        return;
      }
      const b = box.getBoundingClientRect();
      const r = block.getBoundingClientRect();
      const above = b.height * lead;
      // taller than the screen (a grid, the facts): the element itself, in the middle
      const e = element.getBoundingClientRect();
      const top =
        r.height > b.height - above ? e.top - b.top - (b.height - e.height) / 2 : r.top - b.top - above;
      box.scrollTo?.({ top: box.scrollTop + top, behavior });
    },
    [scroller, lead],
  );
}

/** Where the remote was on each page of this visit: its history entry → the row and the element of it. */
const places = new Map<string, string>();

function placeOf(element: HTMLElement, scope: HTMLElement): string | null {
  if (element.closest("[role='dialog']")) return null;
  const row = element.closest<HTMLElement>("[data-row]");
  const all = [...(row ?? scope).querySelectorAll<HTMLElement>("[data-nav]")];
  return JSON.stringify([row?.dataset.row ?? "", element.dataset.id ?? "", all.indexOf(element)]);
}

function find(scope: HTMLElement, place: string): HTMLElement | null {
  const [name, id, index] = JSON.parse(place) as [string, string, number];
  const row = name
    ? [...scope.querySelectorAll<HTMLElement>("[data-row]")].find((r) => r.dataset.row === name)
    : scope;
  if (!row) return null;
  const all = [...row.querySelectorAll<HTMLElement>("[data-nav]:not([disabled])")];
  return (id ? all.find((el) => el.dataset.id === id) : all[index]) ?? null;
}

const LOOK_MS = 100;
const PATIENCE_MS = 3000; // the row it was on, or the page's first button, may still be loading
const GIVE_UP_MS = 60_000;

/**
 * Puts the remote where it was on this page (back from a title, a player), else on ``first``, else on whatever it
 * can reach. A page's rows load one after the other: the place is looked for until it shows.
 */
export function useTvPlace(
  root: RefObject<HTMLElement | null>,
  /** where to start: a selector, or the element itself once it is known */
  first: string | ((scope: HTMLElement) => HTMLElement | null),
  reveal: Reveal,
  otherwise = "[data-nav]:not([disabled])",
) {
  const { key } = useLocation();
  const latest = useRef({ first, reveal, otherwise });
  latest.current = { first, reveal, otherwise };
  useEffect(() => {
    const kept = places.get(key);
    const since = Date.now();
    // asked each time: a page still loading is another element than the page itself
    const onFocus = (event: FocusEvent) => {
      const scope = root.current;
      if (!scope || !(event.target instanceof HTMLElement) || !scope.contains(event.target)) return;
      const place = placeOf(event.target, scope);
      if (place) places.set(key, place);
    };
    const land = (): boolean => {
      const scope = root.current;
      const active = document.activeElement;
      if (active && (scope?.contains(active) || active.closest("[role='dialog']"))) return true;
      const waited = Date.now() - since;
      const start = () => {
        const { first: wanted } = latest.current;
        if (!scope) return null;
        return typeof wanted === "function" ? wanted(scope) : scope.querySelector<HTMLElement>(wanted);
      };
      const target =
        (kept && scope ? find(scope, kept) : null) ??
        (!kept || waited > PATIENCE_MS ? start() : null) ??
        (waited > PATIENCE_MS ? scope?.querySelector<HTMLElement>(latest.current.otherwise) : null);
      if (!target) return waited > GIVE_UP_MS;
      target.focus({ preventScroll: true });
      latest.current.reveal(target, false);
      return true;
    };
    document.addEventListener("focusin", onFocus);
    const timer = window.setInterval(() => {
      if (land()) window.clearInterval(timer);
    }, LOOK_MS);
    if (land()) window.clearInterval(timer);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("focusin", onFocus);
    };
  }, [root, key]);
}

/** The remote's « back »: the page before this one, else ``fallback`` (the page opened directly). */
export function useTvBack(fallback = "/tv") {
  const navigate = useNavigate();
  return useCallback(() => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  }, [navigate, fallback]);
}

/** Opens a title's page, its poster flying from the card chosen (where the browser has view transitions). */
export function useTvOpen() {
  const navigate = useNavigate();
  return useCallback(
    (card: { id: string }, from?: HTMLElement | null) => {
      from
        ?.querySelector<HTMLElement>(".mc-card__art")
        ?.style.setProperty("view-transition-name", "mc-poster");
      navigate(`/tv/title/${card.id}`, { viewTransition: true });
    },
    [navigate],
  );
}
