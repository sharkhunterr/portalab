import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 601: the intrusion guard's blocks ticked and lifted together (each through the lift route, by its
// key); « Lift all » still lifts everything in one call.

import SecurityBlocks from "../../../src/features/security/SecurityBlocks";

const BLOCKS = [
  { key: "ip:203.0.113.45", kind: "ip", who: "203.0.113.45", reason: "scan", seconds_left: 600 },
  { key: "user:u1", kind: "user", who: "hugo", reason: "sqli", seconds_left: 60 },
  { key: "session:s1", kind: "session", seconds_left: 120 },
];

function show(failing: string[] = []) {
  const lifted: Array<string | null> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.endsWith("/blocks/lift")) {
        const { key } = JSON.parse(String(init?.body)) as { key: string | null };
        if (key && failing.includes(key)) return new Response(null, { status: 404 });
        lifted.push(key);
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify({ blocks: BLOCKS }), { status: 200 });
    }),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <SecurityBlocks />
    </QueryClientProvider>,
  );
  return lifted;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

describe("the blocks' bulk lift", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lifts the ticked blocks one by one, and keeps a failure ticked", async () => {
    const lifted = show(["user:u1"]);
    await tick("203.0.113.45");
    await tick("hugo");
    fireEvent.click(screen.getByRole("button", { name: "Lift · 2" }));
    await screen.findByText("1 block lifted · 1 failed (still selected)");
    expect(lifted).toEqual(["ip:203.0.113.45"]);
    expect((screen.getByRole("checkbox", { name: "Select « hugo »" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("still lifts all of them in one call", async () => {
    const lifted = show();
    fireEvent.click(await screen.findByRole("button", { name: "Lift all" }));
    await vi.waitFor(() => expect(lifted).toEqual([null]));
  });
});
