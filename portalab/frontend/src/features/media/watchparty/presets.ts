import type { PartyFilters, PartyKind } from "./api";

/**
 * Spec 033: the one-tap starts of a party (FR-004) — each fills the filters, which stay editable. Pure:
 * the same preset gives the same filters (``year`` is the current year).
 */
export const PRESETS = ["surprise", "family", "recent", "classics", "short"] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_ICONS: Record<Preset, string> = {
  surprise: "dices",
  family: "sofa",
  recent: "sparkles",
  classics: "clapperboard",
  short: "clock",
};

export function presetFilters(preset: Preset, kind: PartyKind, year: number): PartyFilters {
  switch (preset) {
    case "family":
      return { max_age: 10, without_genres: ["horreur", "horror", "thriller"], min_rating: 6 };
    case "recent":
      return { year_from: year - 3, min_rating: 6.5 };
    case "classics":
      return { year_to: year - 25, min_rating: 7.5 };
    case "short":
      return kind === "series" ? { seasons_max: 1 } : { runtime_max: 100 };
    default:
      return {};
  }
}

/** A date as a ``datetime-local`` input shows it (the device's time zone). */
export function local(at: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** ``hours`` from now, rounded up to the next half hour. */
export function defaultScreening(now: Date, hours = 3): string {
  const at = new Date(now.getTime() + hours * 3_600_000);
  at.setSeconds(0, 0);
  if (at.getMinutes() > 30) at.setHours(at.getHours() + 1, 0);
  else if (at.getMinutes() > 0) at.setMinutes(30);
  return local(at);
}

/** Tonight at 20:30 when it is still a quarter of an hour ahead, else tomorrow's. */
export function tonight(now: Date): string {
  const at = new Date(now);
  at.setHours(20, 30, 0, 0);
  if (at.getTime() - now.getTime() < 15 * 60_000) at.setDate(at.getDate() + 1);
  return local(at);
}

/** The majority choices for ``people`` participants: from just over half up to everyone (never fewer than 2). */
export function majorities(people: number): number[] {
  const lowest = Math.max(2, Math.floor(people / 2) + 1);
  const out: number[] = [];
  for (let n = lowest; n < people; n += 1) out.push(n);
  return out;
}
