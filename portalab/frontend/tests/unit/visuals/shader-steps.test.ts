import { describe, expect, it } from "vitest";
import {
  givenUp,
  judge,
  RECOVER_AFTER,
  STEPS,
  slowWindow,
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

  // Issue 594 — the nightly runner (no graphics card) drew pack ambiences at 10–11 frames a second: no frame
  // late against the 15 or 12 asked (a frame is late past 1.6 intervals), so they never stepped down nor gave
  // up, and the whole page stayed below the floor
  it("finds a window slow when its frames fall short of its step's rate on this display", () => {
    const sixty = 1000 / 60;
    // 15 asked on a 60 Hz screen (every 4 refreshes): 10 drawn a second — slow
    expect(slowWindow(21, 2000, 1000 / 15, sixty)).toBe(true);
    // 15 drawn — on time
    expect(slowWindow(31, 2000, 1000 / 15, sixty)).toBe(false);
    // 12 asked: 11 a second — slow; 12 — on time
    expect(slowWindow(23, 2000, 1000 / 12, sixty)).toBe(true);
    expect(slowWindow(25, 2000, 1000 / 12, sixty)).toBe(false);
    // a 144 Hz screen gives 30 asked every 5 refreshes (28.8 a second) and 15 every 10 (14.4): on time
    const fast = 1000 / 144;
    expect(slowWindow(30, 29 * 5 * fast, 1000 / 30, fast)).toBe(false);
    expect(slowWindow(15, 14 * 10 * fast, 1000 / 15, fast)).toBe(false);
    // a 75 Hz screen gives 30 asked every 3 refreshes (25 a second): on time
    expect(slowWindow(26, 25 * 3 * (1000 / 75), 1000 / 30, 1000 / 75)).toBe(false);
    // nothing measured yet
    expect(slowWindow(1, 0, 1000 / 12, sixty)).toBe(false);
  });

  it("steps down and gives up on a slow window as on late frames", () => {
    const last = STEPS.length - 1;
    expect(judge(2, 0, 0, 20, true)).toEqual({ level: 3, calm: 0 });
    expect(judge(last, 0, 5, 20, true)).toEqual({ level: last, calm: 0 }); // never calm
    expect(givenUp(last, 0, 20, true)).toBe(true);
    expect(givenUp(last - 1, 0, 20, true)).toBe(false);
    expect(givenUp(last, 0, 20, false)).toBe(false);
  });
});
