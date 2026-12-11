import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the members' list — tick members, act on them together; each action only touches the ticked
// members its row button shows for, through each member's own route; no bulk deletion.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import MembersAdmin from "../../../src/features/admin/members/MembersAdmin";
import { json } from "../../support/fake-api";

function member(id: string, name: string, state: string) {
  return {
    id,
    login: name.toLowerCase(),
    display_name: name,
    state,
    created_at: "2026-10-01T00:00:00Z",
    last_sign_in_at: null,
    email: null,
  };
}

function show(members: ReturnType<typeof member>[], failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (path === "/api/v1/users" && request.method === "GET")
      return json(200, { items: members, next_cursor: null });
    const [, , , , id = "", what = ""] = path.split("/"); // /api/v1/users/{id}/{what}
    if (failing.includes(id)) {
      calls.push(`failed ${what} ${id}`);
      return json(409, { title: "No", status: 409, code: "admin.sole_admin_protected" });
    }
    if (what === "suspend" || what === "reactivate") {
      const body = (await request.json()) as { reason: string };
      calls.push(`${what} ${id} ${body.reason}`);
      return new Response(null, { status: 204 });
    }
    if (what === "verification") {
      calls.push(`${what} ${id}`);
      return json(200, {
        user_id: id,
        verification_token: `token-${id}`,
        expires_at: "2026-12-20T00:00:00Z",
      });
    }
    calls.push(`${request.method} ${what} ${id}`);
    return new Response(null, { status: 204 });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <MembersAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));
const bulk = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

const MEMBERS = [
  member("u1", "Active", "active"),
  member("u2", "Idle", "inactive"),
  member("u3", "Invited", "pending_verification"),
  member("u4", "Away", "suspended"),
  member("u5", "Leaving", "pending_deletion"),
];

describe("the members' bulk actions", () => {
  beforeEach(() => window.localStorage.clear());

  it("counts, for each action, the ticked members its row button shows for — and offers no deletion", async () => {
    show(MEMBERS);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    expect(screen.getByText("5 selected")).toBeTruthy();
    expect(bulk("Activate · 1").disabled).toBe(false);
    expect(bulk("New link · 1").disabled).toBe(false);
    expect(bulk("Suspend · 2").disabled).toBe(false);
    expect(bulk("Reactivate · 1").disabled).toBe(false);
    expect(screen.queryByRole("button", { name: /^Delete · / })).toBeNull();
  });

  it("suspends the active and inactive ones once confirmed, through each member's route", async () => {
    const calls = show(MEMBERS);
    await tick("Active");
    await tick("Idle");
    await tick("Away");
    fireEvent.click(bulk("Suspend · 2"));
    const dialog = await screen.findByRole("dialog", { name: "Suspend 2 members?" });
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Suspend" }));
    await screen.findByText("2 members suspended");
    expect(calls).toEqual(["suspend u1 admin_action", "suspend u2 admin_action"]);
  });

  it("changes nothing when the suspension is cancelled", async () => {
    const calls = show(MEMBERS);
    await tick("Active");
    fireEvent.click(bulk("Suspend · 1"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });

  it("reactivates, activates, and shows every new link issued", async () => {
    const calls = show([...MEMBERS, member("u6", "Guest", "pending_verification")]);
    await tick("Away");
    fireEvent.click(bulk("Reactivate · 1"));
    await screen.findByText("1 member reactivated");
    await tick("Invited");
    await tick("Guest");
    fireEvent.click(bulk("New link · 2"));
    await screen.findByText("2 new links, to share below");
    expect(screen.getByLabelText("Link for Invited")).toHaveValue(
      `${window.location.origin}/verify#token=token-u3`,
    );
    expect(screen.getByLabelText("Link for Guest")).toHaveValue(
      `${window.location.origin}/verify#token=token-u6`,
    );
    await tick("Invited");
    fireEvent.click(bulk("Activate · 1"));
    await screen.findByText("1 member activated");
    expect(calls).toEqual([
      "reactivate u4 admin_action",
      "verification u3",
      "verification u6",
      "POST activate u3",
    ]);
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(MEMBERS, ["u1"]);
    await tick("Active");
    await tick("Idle");
    fireEvent.click(bulk("Suspend · 2"));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Suspend" }));
    await screen.findByText("1 member suspended · 1 failed (still selected)");
    expect(calls).toEqual(["failed suspend u1", "suspend u2 admin_action"]);
    expect((screen.getByRole("checkbox", { name: "Select « Active »" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: "Select « Idle »" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });
});
