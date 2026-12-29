import { type RefObject, useEffect, useRef } from "react";
import { directionOf, isBack, nextOf } from "../../mediacenter/spatial";

/**
 * Issue 672 — the video player in the TV app, driven by a remote. The film itself has the focus: OK pauses, left
 * and right move in it, up and down bring the controls, « skip the intro » is one press. In the controls the arrows go from button to button, the
 * time bar above them; « back » leaves the controls, then the film. What the player asks (resume, next episode, a
 * failure) takes the focus, and gives it back once answered.
 */
const STEP_S = 10;
const HELD_STEP_S = 30; // the arrow held down
const ASKS = ".player-resume, .player-failure, .player-ended, .player-next";
const CONTROL = "button:not([disabled]), a[href], input";

export interface RemoteActions {
  toggle: () => void;
  /** move in the film by so many seconds */
  move: (seconds: number) => void;
  /** show the controls for a while */
  show: () => void;
  exit: () => void;
  closeMenu: () => void;
  next: (() => void) | null;
  previous: (() => void) | null;
}

const shown = (el: HTMLElement) => el.getClientRects().length > 0;

export function useRemote(
  frame: RefObject<HTMLElement | null>,
  {
    enabled,
    visible,
    asks,
    actions,
  }: { enabled: boolean; visible: boolean; asks: string; actions: RemoteActions },
) {
  const latest = useRef(actions);
  latest.current = actions;

  // the focus follows what the player asks, and is never lost
  // biome-ignore lint/correctness/useExhaustiveDependencies: ``asks`` tells what is on the screen
  useEffect(() => {
    const el = frame.current;
    if (!enabled || !el) return;
    const ask = el.querySelector<HTMLElement>(ASKS);
    const skip = el.querySelector<HTMLElement>(".player-skip");
    if (ask) ask.querySelector<HTMLElement>("button")?.focus();
    else if (skip && (document.activeElement === el || !el.contains(document.activeElement))) skip.focus();
    else if (!el.contains(document.activeElement)) el.focus();
  }, [enabled, frame, asks]);

  // the controls gone: back to the film
  useEffect(() => {
    const el = frame.current;
    if (enabled && !visible && document.activeElement?.closest(".player-bottom, .player-top")) el?.focus();
  }, [enabled, visible, frame]);

  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      const el = frame.current;
      if (!el || event.defaultPrevented) return;
      const act = latest.current;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const inside = active && active !== el && el.contains(active) ? active : null;
      const menu = el.querySelector<HTMLElement>(".player-menu");
      const bar = el.querySelector<HTMLInputElement>(".player-bar input");
      const controls = el.querySelector<HTMLElement>(".player-controls");
      const done = () => event.preventDefault();

      if (isBack(event)) {
        done();
        if (menu) act.closeMenu();
        else if (inside?.closest(".player-bottom")) el.focus();
        else act.exit();
        return;
      }
      switch (event.key) {
        case "MediaPlayPause":
        case "MediaPlay":
        case "MediaPause":
          done();
          return act.toggle();
        case "MediaFastForward":
          done();
          return act.move(HELD_STEP_S);
        case "MediaRewind":
          done();
          return act.move(-HELD_STEP_S);
        case "MediaTrackNext":
          done();
          return act.next?.();
        case "MediaTrackPrevious":
          done();
          return act.previous?.();
        case "Enter":
          if (inside) return; // the button in focus
          done();
          act.show();
          return act.toggle();
      }
      const direction = directionOf(event.key);
      if (!direction) return;
      act.show();
      const across = direction === "left" || direction === "right";
      if (menu && across && inside instanceof HTMLInputElement && inside.type === "range") return; // its own value
      done();
      const step = (direction === "left" ? -1 : 1) * (event.repeat ? HELD_STEP_S : STEP_S);
      const among = (box: HTMLElement) => {
        const from = inside && box.contains(inside) ? inside : null;
        const all = [...box.querySelectorAll<HTMLElement>(CONTROL)].filter(shown);
        const to = from ? nextOf(from, all, direction) : all[0];
        to?.focus();
        to?.scrollIntoView?.({ block: "nearest" });
        return Boolean(to);
      };
      if (menu) return void among(menu);
      const ask = inside?.closest<HTMLElement>(ASKS);
      if (ask) return void among(ask);
      if (inside && inside === bar) {
        if (across) act.move(step);
        else if (direction === "down") controls?.querySelector<HTMLElement>("button")?.focus();
        else el.focus();
        return;
      }
      if (inside && controls?.contains(inside)) {
        if (across) among(controls);
        else if (direction === "up") bar?.focus();
        else el.focus();
        return;
      }
      if (across) act.move(step);
      else controls?.querySelector<HTMLElement>("button")?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [enabled, frame]);
}
