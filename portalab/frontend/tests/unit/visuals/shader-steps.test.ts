import { describe, expect, it } from "vitest";
import {
  givenUp,
  judge,
  RECOVER_AFTER,
  STEPS,
  WINDOW,
} from "../../../src/design-system/themes/premium/shaderRunner";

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

// The nightly regression (a desktop without a graphics card) — a device drawing 5 frames a second waited 12 s
// for each step (a window was 60 frames): about a minute stuttering before the ambience was light enough or
// given up. A window is judged after 60 frames or 2 seconds, its late frames as a share of those drawn.
describe("an ambience's windows on a slow device", () => {
  it("is judged after 2 seconds when 60 frames take longer", () => {
    expect(WINDOW).toEqual({ frames: 60, ms: 2000 });
  });

  it("weighs the late frames against the frames the window drew", () => {
    expect(judge(0, 4, 0, 10)).toEqual({ level: 1, calm: 0 }); // 4 late of 10: a step down
    expect(judge(0, 3, 0, 10)).toEqual({ level: 0, calm: 0 }); // 3 of 10: held
    expect(judge(2, 1, 0, 10)).toEqual({ level: 2, calm: 0 }); // 1 of 10: not calm
    expect(judge(2, 0, 0, 10)).toEqual({ level: 2, calm: 1 }); // none: calm
    expect(judge(0, 21, 0)).toEqual({ level: 1, calm: 0 }); // of 60, as before
    expect(judge(0, 20, 0)).toEqual({ level: 0, calm: 0 });
  });

  it("gives an imported shader up only at its fewest pixels, over half its frames late", () => {
    const last = STEPS.length - 1;
    expect(givenUp(last, 6, 10)).toBe(true);
    expect(givenUp(last, 5, 10)).toBe(false);
    expect(givenUp(last - 1, 10, 10)).toBe(false);
  });
});
