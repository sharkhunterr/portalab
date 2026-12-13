import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { AcquisitionView } from "../../../src/features/media/requests/Acquisition";
import type { Acquisition } from "../../../src/features/media/requests/api";

// Issue 620: how long my requests took — the waits said in words, one row per moment I asked at, a dot per
// request (its title, wait and when I asked on hover or tap), the median of each row.

const data: Acquisition = {
  buckets: [
    { key: "hour", count: 2 },
    { key: "day", count: 0 },
    { key: "week", count: 1 },
    { key: "month", count: 1 },
    { key: "more", count: 0 },
  ],
  pending: 1,
  median_hours: 729,
  moments: [
    { moment: "before", count: 2, median_hours: 729 },
    { moment: "month", count: 1, median_hours: 0.2 },
    { moment: "catalog", count: 1, median_hours: 60 },
  ],
  points: [
    { title: "Dune", kind: "movie", hours: 729, asked_after_days: -40, moment: "before", id: "1" },
    { title: "Heat", kind: "movie", hours: 900, asked_after_days: -3, moment: "before", id: "2" },
    { title: "Arcane", kind: "series", hours: 0.2, asked_after_days: 5, moment: "month", id: "3" },
    { title: "Alien", kind: "movie", hours: 60, asked_after_days: 3650, moment: "catalog", id: "4" },
  ],
  fastest: [{ title: "Arcane", kind: "series", hours: 0.2, asked_after_days: 5, moment: "month", id: "3" }],
  slowest: [{ title: "Heat", kind: "movie", hours: 900, asked_after_days: -3, moment: "before", id: "2" }],
};

afterEach(cleanup);

describe("issue 620 — the wait of my requests", () => {
  it("says the waits in words and draws one row per moment asked at, with its median", () => {
    render(<AcquisitionView data={data} />);
    expect(screen.getAllByText("1 month").length).toBeGreaterThan(0); // the median, not « 729 hr »
    const rows = screen.getAllByRole("region");
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "Before the release",
      "Release month",
      "Older title",
    ]);
    expect(within(rows[0] as HTMLElement).getByText(/^2 requests · median/)).toBeTruthy();
    expect(within(rows[0] as HTMLElement).getAllByRole("button")).toHaveLength(2);
  });

  it("names a request's title, wait and when it was asked on hover or tap", () => {
    render(<AcquisitionView data={data} />);
    const dune = screen.getByRole("button", { name: /^Dune: 1 month, asked 1 month before the release$/ });
    fireEvent.click(dune);
    expect(screen.getByText("Dune: 1 month, asked 1 month before the release")).toBeTruthy();
    fireEvent.mouseEnter(screen.getByRole("button", { name: /^Arcane/ }));
    expect(screen.getByText("Arcane: 12 min, asked 5 days after the release")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: /^Alien: 3 days, asked 10 years after the release$/ }),
    ).toBeTruthy();
  });
});
