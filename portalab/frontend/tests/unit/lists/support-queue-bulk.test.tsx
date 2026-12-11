import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the team's queue as a compact list — ticked tickets taken (assigned to me), resolved or closed
// together, each through the ticket's own route; a state change asks once for the whole selection.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { Queue } from "../../../src/features/support/staff/Queue";
import { json, ME } from "../../support/fake-api";

const ticket = (id: string, title: string, state: string, assignee: string | null = null) => ({
  id,
  number: 1,
  reference: `T-${id}`,
  title,
  type_key: "question",
  state,
  priority: "normal",
  requester_id: "u9",
  requester_name: "Clément",
  assignee_id: assignee,
  assignee_name: assignee ? "Someone" : null,
  incident_id: null,
  service_id: null,
  created_at: "2026-12-10T10:00:00Z",
  updated_at: "2026-12-11T10:00:00Z",
});

const TICKETS = [
  ticket("t1", "Plex en panne", "open"),
  ticket("t2", "Déjà à moi", "in_progress", ME.id),
  ticket("t3", "Résolu", "resolved"),
  ticket("t4", "Fermé", "closed"),
];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/me") return json(200, ME);
    if (path === "/api/v1/support/tickets/counts") return json(200, { states: {} });
    if (path === "/api/v1/support/tickets") return json(200, { items: TICKETS, next_cursor: null });
    const match = /^\/api\/v1\/tickets\/([^/]+)\/(assign|transition)$/.exec(path);
    if (match && request.method === "POST") {
      const body = (await request.json()) as { assignee_id?: string; transition?: string };
      const what = match[2] === "assign" ? `assign ${body.assignee_id}` : `transition ${body.transition}`;
      if (failing.includes(match[1] ?? "")) {
        calls.push(`failed ${what} ${match[1]}`);
        return json(403, { title: "No", status: 403, code: "ticket.transition_forbidden" });
      }
      calls.push(`${what} ${match[1]}`);
      return json(200, {});
    }
    return json(200, {});
  };
  window.localStorage.setItem("portalab.support.queue.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RouterProvider
        router={createMemoryRouter([{ path: "/support/queue", element: <Queue /> }], {
          initialEntries: ["/support/queue"],
        })}
      />
    </QueryClientProvider>,
  );
  return calls;
}

const all = async () =>
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("the support queue's bulk actions", () => {
  it("offers each action to the ticked tickets it fits", async () => {
    show();
    await screen.findByText("Plex en panne");
    await vi.waitFor(() => expect(screen.getAllByText("You").length).toBeGreaterThan(0)); // who I am is known
    await all();
    // assign: an active ticket not already mine; resolve: still open; close: resolved
    expect(screen.getByRole("button", { name: "Assign to me · 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Resolve · 2" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close · 1" })).toBeTruthy();
  });

  it("assigns the ticked tickets to me", async () => {
    const calls = show();
    await vi.waitFor(() => expect(screen.getAllByText("You").length).toBeGreaterThan(0));
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Assign to me · 1" }));
    await screen.findByText("1 ticket assigned to you");
    expect(calls).toEqual([`assign ${ME.id} t1`]);
  });

  it("resolves once confirmed, and closes the resolved ones", async () => {
    const calls = show();
    await vi.waitFor(() => expect(screen.getAllByText("You").length).toBeGreaterThan(0));
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Resolve · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Resolve 2 tickets?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Resolve" }));
    await screen.findByText("2 tickets resolved");
    expect(calls).toEqual(["transition resolve t1", "transition resolve t2"]);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select « Résolu »" }));
    fireEvent.click(screen.getByRole("button", { name: "Close · 1" }));
    const closing = await screen.findByRole("dialog", { name: "Close 1 ticket?" });
    fireEvent.click(within(closing).getByRole("button", { name: "Close" }));
    await screen.findByText("1 ticket closed");
    expect(calls.at(-1)).toBe("transition close t3");
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["t1"]);
    await vi.waitFor(() => expect(screen.getAllByText("You").length).toBeGreaterThan(0));
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Resolve · 2" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Resolve" }));
    await screen.findByText("1 ticket resolved · 1 failed (still selected)");
    expect(calls).toEqual(["failed transition resolve t1", "transition resolve t2"]);
    const box = (title: string) =>
      screen.getByRole("checkbox", { name: `Select « ${title} »` }) as HTMLInputElement;
    expect(box("Plex en panne").checked).toBe(true);
    expect(box("Déjà à moi").checked).toBe(false);
  });
});
