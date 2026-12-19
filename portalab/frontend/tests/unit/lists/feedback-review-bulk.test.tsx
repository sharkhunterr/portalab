import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the members' feedback as a compact list — ticked feedback marked as read or closed together, each
// through its own route; closing asks once for the whole selection.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ReviewQueue } from "../../../src/features/support/feedback/ReviewQueue";
import { json } from "../../support/fake-api";

const item = (id: string, name: string, status: string) => ({
  id,
  form_key: "suggestion",
  form_label: "Suggestion",
  form_version: 1,
  kind: "suggestion",
  status,
  payload: { what: `Avis de ${name}` },
  submitter_id: `u-${id}`,
  submitter_name: name,
  created_at: "2026-12-10T10:00:00Z",
  reply: null,
  rewards: [],
});

const ITEMS = [item("f1", "Léa", "new"), item("f2", "Marc", "reviewed"), item("f3", "Nina", "dismissed")];

function show(failing: string[] = [], permissions: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/me/permissions") return json(200, { permissions, roles: [] });
    if (path === "/api/v1/support/feedback") return json(200, ITEMS);
    const gone = /^\/api\/v1\/support\/feedback\/([^/]+)$/.exec(path);
    if (gone && request.method === "DELETE") {
      calls.push(`delete ${gone[1]}`);
      return new Response(null, { status: 204 });
    }
    if (path === "/api/v1/admin/support/forms") return json(200, []);
    const match = /^\/api\/v1\/support\/feedback\/([^/]+)\/(review|dismiss)$/.exec(path);
    if (match && request.method === "POST") {
      if (failing.includes(match[1] ?? "")) {
        calls.push(`failed ${match[2]} ${match[1]}`);
        return json(409, { title: "No", status: 409, code: "feedback.already_converted" });
      }
      calls.push(`${match[2]} ${match[1]}`);
      return json(200, {});
    }
    return json(200, {});
  };
  window.localStorage.setItem("portalab.support.feedback.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ReviewQueue />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const everything = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "All 3" }));
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
};
const box = (name: string) =>
  screen.getByRole("checkbox", { name: `Select the feedback of ${name} · Suggestion` }) as HTMLInputElement;

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

describe("the feedback review's bulk actions", () => {
  it("marks only the new ones as read", async () => {
    const calls = show();
    await everything();
    expect(screen.getByRole("button", { name: "Close · 2" })).toBeTruthy(); // not the closed one
    fireEvent.click(screen.getByRole("button", { name: "Mark as read · 1" }));
    await screen.findByText("1 feedback marked as read");
    expect(calls).toEqual(["review f1"]);
  });

  it("closes the open ones once confirmed", async () => {
    const calls = show();
    await everything();
    fireEvent.click(screen.getByRole("button", { name: "Close · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Close 2 pieces of feedback?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    await screen.findByText("2 pieces of feedback closed");
    expect(calls).toEqual(["dismiss f1", "dismiss f2"]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["f2"]);
    await everything();
    fireEvent.click(screen.getByRole("button", { name: "Close · 2" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Close" }));
    await screen.findByText("1 feedback closed · 1 failed (still selected)");
    expect(calls).toEqual(["dismiss f1", "failed dismiss f2"]);
    expect(box("Marc").checked).toBe(true);
    expect(box("Léa").checked).toBe(false);
  });

  it("deletes the ticked ones for good, for who may", async () => {
    const calls = show([], ["feedback.delete"]);
    await everything();
    fireEvent.click(await screen.findByRole("button", { name: "Delete · 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete 3 pieces of feedback?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
    await screen.findByText("3 pieces of feedback deleted");
    expect(calls).toEqual(["delete f1", "delete f2", "delete f3"]);
  });

  it("offers no deletion without the permission", async () => {
    show();
    await everything();
    await screen.findByRole("button", { name: "Close · 2" });
    expect(screen.queryByRole("button", { name: /^Delete/ })).toBeNull();
  });
});
