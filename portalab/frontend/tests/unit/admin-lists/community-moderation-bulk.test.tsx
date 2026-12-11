import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the proposals waiting for moderation as a compact list — ticked and approved or rejected
// together, one optional reason shared with each proposer, each through its own route.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import ModerationQueue from "../../../src/features/community/projects/ModerationQueue";
import { json } from "../../support/fake-api";

function proposal(id: string, title: string) {
  return {
    id,
    kind: "project",
    title,
    body_md: null,
    rendered_html: `<p>${title}, in detail</p>`,
    tags: [],
    status: "pending_moderation",
    help_wanted: false,
    help_note: null,
    proposer: { id: "u1", display_name: "Léa" },
    mine: false,
    votes: 0,
    my_vote: false,
    lifecycle: {},
    created_at: "2026-12-01T10:00:00Z",
  };
}

const QUEUE = [proposal("p1", "Book club"), proposal("p2", "Dark mode"), proposal("p3", "Bike workshop")];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/v1/admin/community/moderation") return json(200, QUEUE);
    if (req.method === "POST") {
      const [, id, what] = /\/proposals\/([^/]+)\/(approve|reject)$/.exec(path) ?? [];
      const body = (await req.json()) as { reason: string | null };
      calls.push(`${failing.includes(id ?? "") ? "failed " : ""}${what} ${id} ${body.reason ?? "-"}`);
      return failing.includes(id ?? "")
        ? json(409, { title: "No", status: 409, code: "community.not_pending" })
        : json(
            200,
            QUEUE.find((p) => p.id === id),
          );
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.community.moderation.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ModerationQueue />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (title: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${title} »` }));

describe("the moderation queue's bulk decisions", () => {
  beforeEach(() => window.localStorage.clear());

  it("approves the ticked proposals without a reason, once confirmed — the shared field is the cards' only", async () => {
    const calls = show();
    await tick("Book club");
    await tick("Dark mode");
    expect(screen.queryByRole("textbox", { name: /Reason/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Approve · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 2 proposals?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Approve" }));
    await screen.findByText("2 proposals approved");
    expect(calls).toEqual(["approve p1 -", "approve p2 -"]);
  });

  it("rejects with the one reason given to each", async () => {
    const calls = show();
    await tick("Bike workshop");
    fireEvent.click(screen.getByRole("button", { name: "Reject · 1" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject 1 proposal?" });
    fireEvent.change(within(dialog).getByLabelText(/Reason/), { target: { value: "Out of scope" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Reject" }));
    await screen.findByText("1 proposal rejected");
    expect(calls).toEqual(["reject p3 Out of scope"]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["p2"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Reject · 3" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reject" }));
    await screen.findByText("2 proposals rejected · 1 failed (still selected)");
    expect(calls).toEqual(["reject p1 -", "failed reject p2 -", "reject p3 -"]);
    const box = (title: string) =>
      (screen.getByRole("checkbox", { name: `Select « ${title} »` }) as HTMLInputElement).checked;
    expect([box("Book club"), box("Dark mode"), box("Bike workshop")]).toEqual([false, true, false]);
  });

  it("lets a proposal be read from its row", async () => {
    show();
    fireEvent.click(await screen.findByRole("button", { name: "Read: Dark mode" }));
    const dialog = await screen.findByRole("dialog", { name: "Dark mode" });
    expect(within(dialog).getByText("Dark mode, in detail")).toBeTruthy();
  });
});
