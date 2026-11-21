import { describe, expect, it } from "vitest";
import { judge, RECOVER_AFTER, STEPS } from "../../../src/design-system/themes/premium/shaderRunner";

// Issue 506 — an ambience on a struggling device gives up frames before sharpness, and never draws below
// 62 % of the device pixels (it fell to 36 %: a blurred background on older phones).

describe("an ambience's steps when frames come late", () => {
  it("starts sharp at 30 frames a second", () => {
    expect(STEPS[0]).toEqual({ scale: 1, fps: 30 });
  });

  it("lowers the frames before the resolution", () => {
    const firstBlur = STEPS.findIndex((step) => step.scale < 1);
    expect(firstBlur).toBeGreaterThan(0);
    expect(STEPS.slice(0, firstBlur).every((step) => step.scale === 1)).toBe(true);
    expect(STEPS[firstBlur - 1]?.fps).toBeLessThanOrEqual(15);
  });

  it("never draws below 62 % of the device pixels, each step lighter than the last", () => {
    expect(Math.min(...STEPS.map((step) => step.scale))).toBeGreaterThanOrEqual(0.62);
    for (let i = 1; i < STEPS.length; i++) {
      const [before, after] = [STEPS[i - 1], STEPS[i]] as [(typeof STEPS)[number], (typeof STEPS)[number]];
      expect(after.scale * after.fps).toBeLessThan(before.scale * before.fps);
    }
  });
});

// An ambience stepped down while the page was busy for a moment (a route loading) wins its sharpness back
// once frames are on time again — it stayed blurred for the rest of the visit.
describe("an ambience's steps once frames are on time again", () => {
  it("steps down after a window of many late frames", () => {
    expect(judge(0, 25, 0)).toEqual({ level: 1, calm: 0 });
    expect(judge(STEPS.length - 1, 25, 3)).toEqual({ level: STEPS.length - 1, calm: 0 });
  });

  it("wins a step back after calm windows in a row, one step at a time", () => {
    let state = { level: STEPS.length - 1, calm: 0 };
    for (let i = 1; i < RECOVER_AFTER; i++) {
      state = judge(state.level, 0, state.calm);
      expect(state).toEqual({ level: STEPS.length - 1, calm: i });
    }
    expect(judge(state.level, 1, state.calm)).toEqual({ level: STEPS.length - 2, calm: 0 });
  });

  it("counts again from nothing after a window with some late frames, and stays sharp at the top", () => {
    expect(judge(2, 8, 5)).toEqual({ level: 2, calm: 0 });
    expect(judge(0, 0, 0)).toEqual({ level: 0, calm: 0 });
  });
});
