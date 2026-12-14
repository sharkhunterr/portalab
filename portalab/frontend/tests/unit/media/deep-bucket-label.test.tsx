import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useBucketLabel } from "../../../src/features/media/insights/DeepCharts";

// Issue 620 — « since always » spans years: the statistics' axes tell the year then, or the months read as one
// year jumbled up; the tooltip always tells the bucket in full.

describe("a statistics bucket's name", () => {
  it("tells the year on the axis once the buckets span several years", () => {
    const months = ["2021-02-01", "2021-12-01", "2026-12-01"];
    const { result } = renderHook(() => useBucketLabel("month", months));
    expect(result.current.tick("2021-02-01")).toMatch(/21/);
    expect(result.current.tick("2026-12-01")).toMatch(/26/);
    expect(result.current.full("2021-02-01")).toMatch(/2021/);
  });

  it("keeps the axis short within one year, the tooltip in full", () => {
    const weeks = ["2026-11-02", "2026-11-09", "2026-11-16"];
    const { result } = renderHook(() => useBucketLabel("week", weeks));
    expect(result.current.tick("2026-11-09")).not.toMatch(/26/);
    expect(result.current.full("2026-11-09")).toMatch(/2026/);
  });
});
