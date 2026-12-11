import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the anomalies as a compact list — ticked and approved, rejected or confirmed as abuse together,
// with the one reason each route requires (3 to 200 characters); what failed stays ticked.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { AnomalyQueue } from "../../../src/features/gamification/admin/AnomalyQueue";
import { json } from "../../support/fake-api";

const MEMBERS = [
  { id: "u-camille", login: "camille", display_name: "Camille" },
  { id: "u-lea", login: "lea", display_name: "Léa" },
];

function flag(id: string, user: string, kind = "grants_per_hour") {
  return { id, user_id: user, kind, window_start: "2026-12-01T10:00:00Z", status: "open", withheld: [] };
}

const FLAGS = [flag("f1", "u-camille"), flag("f2", "u-lea", "coins_per_day")];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/v1/admin/economy/anomalies") return json(200, FLAGS);
    if (path === "/api/v1/users") return json(200, { items: MEMBERS, next_cursor: null });
    if (req.method === "POST") {
      const [, id, what] = /\/anomalies\/([^/]+)\/([a-z-]+)$/.exec(path) ?? [];
      const body = (await req.json()) as { reason: string };
      calls.push(`${failing.includes(id ?? "") ? "failed " : ""}${what} ${id} ${body.reason}`);
      return failing.includes(id ?? "")
        ? json(409, { title: "No", status: 409, code: "economy.conflict" })
        : json(200, {});
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.gamification.anomalies.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <AnomalyQueue />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

async function decide(action: string, title: string, reason: string) {
  fireEvent.click(screen.getByRole("button", { name: action }));
  const dialog = await screen.findByRole("dialog", { name: title });
  const confirm = within(dialog).getAllByRole("button").at(-1) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true); // the reason is required
  fireEvent.change(within(dialog).getByLabelText(/Decision reason/), { target: { value: reason } });
  fireEvent.click(confirm);
}

describe("the anomalies' bulk decisions", () => {
  beforeEach(() => window.localStorage.clear());

  it("names each row by its kind, its member and its window", async () => {
    show();
    expect(
      await screen.findByRole("checkbox", { name: /^Select « Too many grants in an hour » — Camille, / }),
    ).toBeTruthy();
  });

  it("rejects the ticked anomalies with the reason given", async () => {
    const calls = show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    await decide("Reject · 2", "Reject 2 anomalies?", "Bot traffic");
    await screen.findByText("2 anomalies rejected");
    expect(calls).toEqual(["reject f1 Bot traffic", "reject f2 Bot traffic"]);
  });

  it("confirms an abuse through its own route", async () => {
    const calls = show();
    fireEvent.click(await screen.findByRole("checkbox", { name: /Léa/ }));
    await decide("Confirm abuse · 1", "Confirm 1 abuse?", "Scripted plays");
    await screen.findByText("1 abuse confirmed");
    expect(calls).toEqual(["confirm-abuse f2 Scripted plays"]);
  });

  it("cannot confirm with a reason under 3 characters — nothing sent, the anomalies stay ticked", async () => {
    const calls = show();
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    fireEvent.click(screen.getByRole("button", { name: "Approve · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 2 anomalies?" });
    fireEvent.change(within(dialog).getByLabelText(/Decision reason/), { target: { value: "ok" } });
    const confirm = within(dialog).getAllByRole("button").at(-1) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.click(confirm);
    expect(calls).toEqual([]);
    expect(screen.getByText("2 selected")).toBeTruthy();
  });

  it("says what failed and keeps it ticked", async () => {
    const calls = show(["f1"]);
    fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));
    await decide("Approve · 2", "Approve 2 anomalies?", "Legit binge");
    await screen.findByText("1 anomaly approved · 1 failed (still selected)");
    expect(calls).toEqual(["failed approve f1 Legit binge", "approve f2 Legit binge"]);
    expect((screen.getByRole("checkbox", { name: /Camille/ }) as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: /Léa/ }) as HTMLInputElement).checked).toBe(false);
  });
});
