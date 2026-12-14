import { useEffect, useRef, useState } from "react";
import { useShellPreference } from "../../../shell/preferences";
import { reducedMotion } from "../../dashboard/widgets/motion";
import { useProgression } from "../../gamification/api";

/**
 * Issue 620: my level as the app tells it — round my face on « Me » and in the top bar, my coins beside — for a
 * member who plays (none when they chose not to). ``ratio``: how far into the level (0..1).
 *
 * When a screen loads, the ring fills from empty and the coins count up from 0; what was last shown is
 * remembered for the session, so that coins grown since glow and a level gained springs.
 */
export function useLevel() {
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  const progression = useProgression();
  const data = progression.data;
  if (play === "none" || typeof data?.level !== "number") return null;
  const span = data.next_level_at ? data.next_level_at - data.level_floor : 0;
  const ratio = span > 0 ? Math.min(1, Math.max(0, (data.xp - data.level_floor) / span)) : 0;
  return { ...data, ratio };
}

// what the session last showed: the ring (its level and how far into it), the coins
const shown: { level?: number; ratio?: number; coins?: number; badge?: number } = {};
const FILL_MS = 900;
const RING = 2 * Math.PI * 47;

/** How far the ring shows: from empty when the screen loads, then from where it was — round to the full on a
 * level gained, then from empty again. */
function useRingFill(level: number, ratio: number): { fill: number; still: boolean } {
  const [state, setState] = useState(() => ({ fill: reducedMotion() ? ratio : 0, still: false }));
  useEffect(() => {
    const before = shown.level;
    shown.level = level;
    shown.ratio = ratio;
    if (reducedMotion()) {
      setState({ fill: ratio, still: true });
      return;
    }
    const timers: number[] = [];
    let frame = 0;
    const go = (fill: number, still = false) => setState({ fill, still });
    if (before !== undefined && level > before) {
      // a level gained: round to the full, then from empty to how far into the new one
      frame = requestAnimationFrame(() => go(1));
      timers.push(window.setTimeout(() => go(0, true), FILL_MS + 150));
      timers.push(window.setTimeout(() => go(ratio), FILL_MS + 220));
    } else frame = requestAnimationFrame(() => requestAnimationFrame(() => go(ratio)));
    return () => {
      cancelAnimationFrame(frame);
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, [level, ratio]);
  return state;
}

/** A ring of how far into my level, round my face (``className`` its place). */
export function LevelRing({ level, ratio, className }: { level: number; ratio: number; className: string }) {
  const { fill, still } = useRingFill(level, ratio);
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" className={className} data-still={still || undefined}>
      <circle cx="50" cy="50" r="47" />
      <circle
        cx="50"
        cy="50"
        r="47"
        className={`${className}-fill`}
        strokeDasharray={RING}
        strokeDashoffset={RING * (1 - fill)}
      />
    </svg>
  );
}

/** My coins as shown: counted up from 0 when the screen loads, then from the last figure to a new one;
 * ``rising`` a moment after they grew — on this screen, or since the session last showed them (a glow). */
export function useCoins(coins: number | null, duration = 1100): { value: number; rising: boolean } {
  const [value, setValue] = useState(() => (reducedMotion() ? (coins ?? 0) : 0));
  const [rising, setRising] = useState(false);
  const current = useRef(value);
  useEffect(() => {
    if (coins === null) return; // not told yet: nothing remembered
    const from = current.current;
    const before = shown.coins;
    shown.coins = coins;
    if (reducedMotion() || from === coins) {
      current.current = coins;
      setValue(coins);
      return;
    }
    const grew = coins > (from > 0 ? from : (before ?? coins));
    if (grew) setRising(true);
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      current.current = Math.round(from + (coins - from) * (1 - (1 - t) ** 3)); // ease out
      setValue(current.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    // frames held back (a busy or hidden page): the count still ends on the figure, on time
    const land = window.setTimeout(() => {
      cancelAnimationFrame(frame);
      current.current = coins;
      setValue(coins);
    }, duration + 80);
    const calm = grew ? window.setTimeout(() => setRising(false), duration + 600) : 0;
    return () => {
      cancelAnimationFrame(frame);
      window.clearTimeout(land);
      window.clearTimeout(calm);
    };
  }, [coins, duration]);
  return { value, rising };
}

/** Whether my level grew since the session last showed it (its badge springs). */
export function useLevelGained(level: number | null): boolean {
  const [gained, setGained] = useState(false);
  useEffect(() => {
    if (level === null) return;
    const before = shown.badge;
    shown.badge = level;
    if (before === undefined || level <= before || reducedMotion()) return;
    setGained(true);
    const calm = window.setTimeout(() => setGained(false), 1400);
    return () => window.clearTimeout(calm);
  }, [level]);
  return gained;
}

/** For the tests: forget what the session showed. */
export function forgetShownLevel() {
  delete shown.level;
  delete shown.ratio;
  delete shown.coins;
  delete shown.badge;
}
