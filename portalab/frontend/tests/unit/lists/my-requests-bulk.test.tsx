import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: « My requests » as a compact list — the member ticks requests and cancels the pending ones
// together (each through its own route), once confirmed.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { RequestsPage } from "../../../src/features/media/requests/RequestsPage";
import { json } from "../../support/fake-api";

const card = (id: string, title: string, state: string) => ({
  request_id: id,
  id: null,
  title,
  kind: "movie",
  state,
  requested_at: "2026-12-01T10:00:00Z",
  image_id: null,
  route: null,
});

const CARDS = [
  card("r1", "Arcane", "pending"),
  card("r2", "Dune", "pending"),
  card("r3", "Oppenheimer", "available"),
];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/me/media/requests/list") return json(200, { items: CARDS });
    const match = /^\/api\/v1\/media\/requests\/([^/]+)\/cancel$/.exec(path);
    if (match && request.method === "POST") {
      if (failing.includes(match[1] ?? "")) {
        calls.push(`failed cancel ${match[1]}`);
        return json(409, { title: "No", status: 409, code: "media.request_not_pending" });
      }
      calls.push(`cancel ${match[1]}`);
      return json(200, { id: match[1], state: "cancelled" });
    }
    return json(200, {});
  };
  window.localStorage.setItem("portalab.media.requests.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RequestsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (title: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${title} »` }));

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("my requests' bulk cancel", () => {
  it("cancels only the ticked pending requests, once confirmed", async () => {
    const calls = show();
    await tick("Arcane");
    await tick("Oppenheimer");
    fireEvent.click(screen.getByRole("button", { name: "Cancel · 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Cancel 1 request?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Withdraw them" }));
    await screen.findByText("1 request cancelled");
    expect(calls).toEqual(["cancel r1"]);
  });

  it("does nothing when the member changes their mind", async () => {
    const calls = show();
    await tick("Arcane");
    fireEvent.click(screen.getByRole("button", { name: "Cancel · 1" }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["r2"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel · 2" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Withdraw them" }));
    await screen.findByText("1 request cancelled · 1 failed (still selected)");
    expect(calls).toEqual(["cancel r1", "failed cancel r2"]);
    const box = (title: string) =>
      screen.getByRole("checkbox", { name: `Select « ${title} »` }) as HTMLInputElement;
    expect(box("Dune").checked).toBe(true);
    expect(box("Arcane").checked).toBe(false);
  });
});
