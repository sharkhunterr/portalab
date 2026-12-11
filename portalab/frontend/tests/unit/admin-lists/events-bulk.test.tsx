import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

// Issue 601: the quarantine's items ticked and released (a decision, confirmed) or discarded (for good,
// confirmed) together, each through its own route.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { EventsAdmin } from "../../../src/features/admin";
import { json } from "../../support/fake-api";

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "POST") {
      const [id = "", action = ""] = path.split("/").slice(-2);
      calls.push(`${failing.includes(id) ? "failed " : ""}${action} ${id}`);
      return failing.includes(id) ? json(404, { title: "No", status: 404 }) : json(200, {});
    }
    if (path.endsWith("/quarantine"))
      return json(200, {
        items: [
          { id: "q1", event_type: "a.one", reason: "unknown_type", detail: "x" },
          { id: "q2", event_type: "b.two", reason: "invalid_payload", detail: "y" },
          { id: "q3", event_type: "c.three", reason: "unknown_type", detail: "z" },
        ],
      });
    return json(200, { items: [] });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <EventsAdmin />
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

describe("the quarantine's bulk actions", () => {
  it("releases the ticked items once confirmed", async () => {
    const calls = show();
    await tick("a.one");
    await tick("c.three");
    fireEvent.click(screen.getByRole("button", { name: "Release · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Release 2 items?" });
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Release" }));
    await screen.findByText("2 items released");
    expect(calls).toEqual(["release q1", "release q3"]);
  });

  it("discards once confirmed, and keeps a failure ticked", async () => {
    const calls = show(["q2"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard · 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Discard 3 items?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Discard" }));
    await screen.findByText("2 items discarded · 1 failed (still selected)");
    expect(calls).toEqual(["discard q1", "failed discard q2", "discard q3"]);
    expect((screen.getByRole("checkbox", { name: "Select « b.two »" }) as HTMLInputElement).checked).toBe(
      true,
    );
  });

  it("changes nothing when the discard is cancelled", async () => {
    const calls = show();
    await tick("a.one");
    fireEvent.click(screen.getByRole("button", { name: "Discard · 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });
});
