import { useMemo } from "react";
import { useShellPreference } from "../../../shell/preferences";
import { READ, useCategories } from "../shared";

/**
 * Issue 672 — the kinds the TV shows, the member's choice kept with their account (``shell.tv.hiddenKinds``).
 * Books are hidden until asked for: one hardly reads on a television. A kind left out in « What are you here
 * for? » is not offered at all.
 */
const HIDDEN_KEY = "shell.tv.hiddenKinds";
const HIDDEN = ["book"];

/** A title's kind among the TV's: an episode is a series, a comic a book. */
export function familyOf(kind: string): string {
  if (kind === "season" || kind === "episode") return "series";
  return READ.has(kind) ? "book" : kind;
}

export function useTvKinds() {
  const every = useCategories()
    .map((c) => c.key as string)
    .filter((key) => key !== "home");
  const [value, save] = useShellPreference<unknown>(HIDDEN_KEY, HIDDEN);
  const names = every.join();
  const hidden = Array.isArray(value) ? value.filter((k) => typeof k === "string").join() : HIDDEN.join();
  return useMemo(() => {
    const all = names.split(",").filter(Boolean);
    const left = hidden.split(",").filter(Boolean);
    const kept = all.filter((kind) => !left.includes(kind));
    const kinds = kept.length ? kept : all; // never an empty television
    const whole = kinds.length === all.length;
    return {
      /** every kind the member came for */
      every: all,
      /** those the TV shows */
      kinds,
      /** as asked of the server: ``undefined`` for all of them */
      asked: whole ? undefined : kinds.join(","),
      shows: (kind: string) => kinds.includes(familyOf(kind)) || !all.includes(familyOf(kind)),
      set: (kind: string, on: boolean) =>
        save(on ? left.filter((k) => k !== kind) : [...new Set([...left, kind])]),
    };
  }, [names, hidden, save]);
}
