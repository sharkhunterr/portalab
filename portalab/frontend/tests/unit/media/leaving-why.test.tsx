import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Issue 677: why a title is on the deletion list, in plain words, and what takes it off its rule.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { type Condition, LeavingWhy, type Reason } from "../../../src/features/media/detail/LeavingWhy";
import { json } from "../../support/fake-api";

const condition = (field: string, test: string, more: Partial<Condition> = {}): Condition => ({
  field,
  test,
  joined: null,
  label: null,
  value: null,
  days: null,
  against: null,
  actual: null,
  met: true,
  ...more,
});
const reason = (conditions: Condition[], more: Partial<Reason> = {}): Reason => ({
  kind: "movie",
  title: "Heat",
  rule: "Old films",
  manual: false,
  unread: false,
  checked: true,
  matches: true,
  groups: [{ joined: null, conditions }],
  ways: [],
  watching: "no",
  ...more,
});

function show(...reasons: Reason[]) {
  fake.handler = () => json(200, { reasons });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <LeavingWhy objectId="m-1" entries={[]} />
    </QueryClientProvider>,
  );
}

describe("why a title is leaving", () => {
  it.each([
    [condition("views", "equals", { value: 0, actual: 0 }), "Nobody has watched it"],
    [condition("watched_by", "count_equals", { value: 0 }), "Nobody has watched it"],
    [condition("watched", "not_equals", { value: true }), "Nobody has watched it"],
    [
      condition("watched_by", "contains", { against: "requested_by" }),
      "The member who requested it has watched it",
    ],
    [condition("requested", "equals", { value: false }), "Nobody requested it"],
    [condition("rating_imdb", "smaller", { value: 5, actual: 4.2 }), "IMDb rating: less than 5 · now 4.2"],
    [
      condition("added", "before", { days: 90, actual: "2026-03-01T00:00:00+00:00" }),
      "In the library for more than 90 days · since Mar 1, 2026",
    ],
    [condition("genres", "contains", { value: ["Horror"] }), "Genres: one of Horror"],
    [condition("monitored", "equals", { value: false }), "Followed by the download manager: no"],
    [condition("other", "bigger", { value: 3, label: "Radarr - Votes" }), "Radarr - Votes: more than 3"],
    [condition("last_episode_aired", "in_last", { days: 30 }), "Last episode aired: in the last 30 days"],
  ])("says %o", async (one, words) => {
    show(reason([one]));
    await screen.findByText("All of this is true:");
    expect(document.querySelector(".leaving-why__group li")?.textContent).toBe(words);
  });

  it("tells what is enough to keep it, for how long", async () => {
    show(
      reason([condition("last_viewed", "before", { days: 60 })], {
        ways: [{ kind: "watch", days: 60 }],
        watching: "enough",
      }),
    );
    expect(await screen.findByText("Watch it: that keeps it for 60 days.")).toBeTruthy();
    expect(screen.queryByText(/is not enough/)).toBeNull();
  });

  it("tells the rule without claiming it is true when it could not be checked", async () => {
    show(
      reason([condition("requested", "equals", { value: true, met: null })], {
        checked: false,
        unread: true,
      }),
    );
    expect(await screen.findByText("This rule takes titles that meet all of this:")).toBeTruthy();
    expect(screen.getByText(/the list may be out of date/)).toBeTruthy();
    expect(screen.getByText(/Watching it is not enough/)).toBeTruthy();
  });

  it("says a title no longer meets its rule, or was put there by hand", async () => {
    show(
      reason([condition("views", "equals", { value: 0, met: false })], { matches: false, watching: null }),
      reason([], { rule: "By hand", manual: true, groups: [], watching: null }),
    );
    expect(await screen.findByText(/no longer meets the rule/)).toBeTruthy();
    expect(screen.getByText("Added to the list by hand by an administrator.")).toBeTruthy();
  });
});
