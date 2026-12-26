import { describe, expect, it } from "vitest";
import { climbRows, gapOf, levelDays, paces } from "../../../src/features/gamification/admin/Climb";

// Issue 671 — the members' climb beside the computed progression: counted from each one's first XP, the same
// computation as « Gains », the levels reached on the way.

const member = (days: number, level: number, points: [number, number][]) => ({
  user_id: `m${days}`,
  name: null,
  since: "2026-10-01",
  days,
  xp: points.at(-1)?.[1] ?? 0,
  level,
  points: points.map(([day, xp]) => ({ day, xp })),
});
const EARLY = member(10, 5, [
  [0, 50],
  [3, 300],
  [10, 900],
]);
const LATE = member(4, 1, [[0, 20]]);
const DATA = { members: [EARLY, LATE], base: 100, exponent: 1.5, rate_median: 30, rate_high: 90 };

describe("the climb beside the computed progression", () => {
  it("carries what each one held, until today, and lets the computed lines go on", () => {
    const rows = climbRows([EARLY, LATE], DATA, "xp");
    expect(rows.slice(0, 5).map((r) => r.m10)).toEqual([50, 50, 50, 300, 300]);
    expect([rows[4]?.m4, rows[5]?.m4]).toEqual([20, undefined]);
    expect(rows[10]).toMatchObject({ day: "10", m10: 900, typical: 300, high: 900 });
    expect(rows.length).toBeGreaterThan(11);
    expect(rows.at(-1)?.m10).toBeUndefined();
    expect(climbRows([EARLY], DATA, "level")[3]?.m10).toBeCloseTo(3.08, 2);
  });

  it("says how far one is from it, as long after their first XP", () => {
    expect(gapOf(EARLY, DATA)).toBe(2); // 300 XP computed after ten days: level 3
    expect(gapOf(LATE, DATA)).toBe(-1);
    expect(paces({ rate_median: 0, rate_high: 0 })).toEqual({ typical: 50, high: 100 });
  });

  it("marks the day a level was reached, the last one when a day gave several", () => {
    expect(levelDays(EARLY, DATA)).toEqual([
      { day: 3, level: 3 },
      { day: 10, level: 5 },
    ]);
  });
});
