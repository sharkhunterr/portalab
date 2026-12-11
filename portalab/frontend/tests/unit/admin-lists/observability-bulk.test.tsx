import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 601: the observability's errors (acknowledged, or resolved with one note for all) and anomalies
// (validated or dismissed) ticked and handled together, each through its own route.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ObservabilityAdmin } from "../../../src/features/admin";
import { json } from "../../support/fake-api";

const error = (id: string, category: string, state: string) => ({
  id,
  component: "jobs",
  category,
  message: "boom",
  count: 1,
  state,
  last_seen_at: "2026-12-01T00:00:00Z",
});
const anomaly = (id: string, label: string, status: string) => ({
  id,
  detector: "long_sync",
  component: id,
  label,
  severity: "warning",
  status,
});

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "POST") {
      const [id = "", what = ""] = path.split("/").slice(-2);
      if (failing.includes(id)) {
        calls.push(`failed ${what} ${id}`);
        return json(409, { title: "No", status: 409, code: "observability.conflict" });
      }
      const body =
        what === "resolve" ? ` ${((await request.json()) as { resolution: string }).resolution}` : "";
      calls.push(`${what} ${id}${body}`);
      return json(200, {});
    }
    if (path.endsWith("/overview"))
      return json(200, { portal: { status: "ok" }, problems: [], components: [] });
    if (path.endsWith("/errors"))
      return json(200, {
        items: [
          error("e1", "open_one", "open"),
          error("e2", "seen_one", "acknowledged"),
          error("e3", "done_one", "resolved"),
        ],
      });
    if (path.endsWith("/anomalies"))
      return json(200, {
        items: [
          anomaly("a1", "Plex", "pending_validation"),
          anomaly("a2", "Mail", "dismissed"),
          anomaly("a3", "Jobs", "pending_validation"),
        ],
      });
    return json(200, { points: [] });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <ObservabilityAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));
const bulk = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("the observability's bulk actions", () => {
  it("acknowledges only the open errors ticked", async () => {
    const calls = show();
    await tick("open_one — jobs");
    await tick("seen_one — jobs");
    await tick("done_one — jobs");
    expect(bulk("Resolve · 2").disabled).toBe(false);
    fireEvent.click(bulk("Acknowledge · 1"));
    await screen.findByText("1 error acknowledged");
    expect(calls).toEqual(["ack e1"]);
  });

  it("resolves the unresolved ones with the one note asked, which is required", async () => {
    const calls = show();
    await tick("open_one — jobs");
    await tick("seen_one — jobs");
    fireEvent.click(bulk("Resolve · 2"));
    const dialog = await screen.findByRole("dialog", { name: "Resolve 2 errors?" });
    const confirm = within(dialog).getByRole("button", { name: "Resolve" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(dialog).getByLabelText(/Resolution note/), { target: { value: "Disk freed" } });
    fireEvent.click(confirm);
    await screen.findByText("2 errors resolved");
    expect(calls).toEqual(["resolve e1 Disk freed", "resolve e2 Disk freed"]);
  });

  it("validates or dismisses the anomalies still to review, and keeps a failure ticked", async () => {
    const calls = show(["a1"]);
    await tick("Plex — Unusually long sync");
    await tick("Mail — Unusually long sync");
    await tick("Jobs — Unusually long sync");
    expect(bulk("Open an incident · 2").disabled).toBe(false);
    fireEvent.click(bulk("Dismiss · 2"));
    await screen.findByText("1 anomaly dismissed · 1 failed (still selected)");
    expect(calls).toEqual(["failed dismiss a1", "dismiss a3"]);
    expect(
      (screen.getByRole("checkbox", { name: "Select « Plex — Unusually long sync »" }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(
      (screen.getByRole("checkbox", { name: "Select « Jobs — Unusually long sync »" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });
});
