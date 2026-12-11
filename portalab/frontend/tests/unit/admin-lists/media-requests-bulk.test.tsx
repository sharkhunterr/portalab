import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the members' requests as a compact list — the pending ones ticked and approved or declined
// together (one reason for all), each through its own route; what failed stays ticked.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { MediaRequestsList } from "../../../src/features/admin/media/RequestsAdmin";
import { json } from "../../support/fake-api";

function request(id: string, title: string, state: string) {
  return {
    id,
    object_id: null,
    title,
    kind: "movie",
    state,
    requested_at: "2026-12-01T10:00:00Z",
    seasons: null,
    is4k: false,
    requester: { id: "u1", name: "Camille" },
    decidable: state === "pending",
    decision: null,
    image_id: null,
  };
}

const ITEMS = [
  request("r1", "Dune", "pending"),
  request("r2", "Arcane", "pending"),
  request("r3", "Up", "approved"),
];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/v1/admin/media/requests" && req.method === "GET") return json(200, { items: ITEMS });
    if (req.method === "POST") {
      const [, id, what] = /\/requests\/([^/]+)\/(approve|decline)$/.exec(path) ?? [];
      const body = (await req.json()) as { reason: string | null };
      calls.push(`${failing.includes(id ?? "") ? "failed " : ""}${what} ${id} ${body.reason ?? "-"}`);
      return failing.includes(id ?? "")
        ? json(409, { title: "No", status: 409, code: "media.conflict" })
        : json(200, { state: "approved" });
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.media.requests.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MediaRequestsList tab="all" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const box = (title: string) =>
  screen.getByRole("checkbox", { name: `Select « ${title} »` }) as HTMLInputElement;

describe("the requests' bulk decisions", () => {
  beforeEach(() => window.localStorage.clear());

  it("approves only the ticked requests still to decide, once confirmed", async () => {
    const calls = show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    expect(screen.getByText("3 selected")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Approve · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 2 requests?" });
    expect(calls).toEqual([]); // nothing before the confirmation
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await screen.findByText("2 requests approved");
    expect(calls).toEqual(["approve r1 -", "approve r2 -"]);
  });

  it("declines the ticked ones with the one reason given", async () => {
    const calls = show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select « Dune »" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select « Up »" }));
    fireEvent.click(screen.getByRole("button", { name: "Decline · 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Decline 1 request?" });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "  Already there  " } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Decline" }));
    await screen.findByText("1 request declined");
    expect(calls).toEqual(["decline r1 Already there"]);
  });

  it("offers nothing to decide on a request already decided", async () => {
    show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select « Up »" }));
    expect((screen.getByRole("button", { name: "Approve · 0" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Decline · 0" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["r1"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select « Dune »" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Select « Arcane »" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve · 2" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Approve" }));
    await screen.findByText("1 request approved · 1 failed (still selected)");
    expect(calls).toEqual(["failed approve r1 -", "approve r2 -"]);
    expect(box("Dune").checked).toBe(true);
    expect(box("Arcane").checked).toBe(false);
  });

  it("keeps the cards by default", async () => {
    window.localStorage.clear();
    fake.handler = () => json(200, { items: ITEMS });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <MediaRequestsList tab="all" />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findAllByRole("button", { name: "Approve" })).toHaveLength(2);
    expect(screen.queryByRole("table")).toBeNull();
    expect(screen.getByRole("button", { name: "Cards", pressed: true })).toBeTruthy();
  });
});
