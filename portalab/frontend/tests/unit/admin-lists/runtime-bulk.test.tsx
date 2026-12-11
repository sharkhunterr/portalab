import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 601: the runtime's failed jobs ticked and queued again together, each through its own route; only
// with the right to (``full_context``).

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import RuntimeAdmin from "../../../src/features/admin/observability/RuntimeAdmin";
import { json } from "../../support/fake-api";

const job = (id: string, kind: string, status: string) => ({
  id,
  kind,
  queue: "default",
  status,
  attempts: 2,
  max_attempts: 5,
  run_at: null,
  updated_at: null,
  locked_by: null,
  correlation_id: null,
  error: "boom",
});

function show(full: boolean, failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "POST") {
      const id = path.split("/").at(-2) ?? "";
      calls.push(`${failing.includes(id) ? "failed " : ""}retry ${id}`);
      return failing.includes(id)
        ? json(404, { title: "No", status: 404, code: "observability.job_not_found" })
        : json(200, { queued: true });
    }
    if (path.endsWith("/observability/runtime"))
      return json(200, {
        full_context: full,
        processes: [],
        jobs: {
          queues: [],
          running: [],
          failed: [
            job("j1", "media.fetch_image", "dead"),
            job("j2", "services.sync", "retrying"),
            job("j3", "mail.send", "dead"),
          ],
          kinds: [],
        },
      });
    return json(200, { items: [], sources: null });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <RuntimeAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

describe("the failed jobs' bulk retry", () => {
  it("queues the ticked jobs again, dead or waiting, and keeps a failure ticked", async () => {
    const calls = show(true, ["j1"]);
    await tick("media.fetch_image");
    await tick("services.sync");
    fireEvent.click(screen.getByRole("button", { name: "Retry · 2" }));
    await screen.findByText("1 job queued again · 1 failed (still selected)");
    expect(calls).toEqual(["failed retry j1", "retry j2"]);
    expect(
      (screen.getByRole("checkbox", { name: "Select « media.fetch_image »" }) as HTMLInputElement).checked,
    ).toBe(true);
  });

  it("offers no box without the right to retry", async () => {
    show(false);
    const table = await screen.findByRole("table", { name: "Failed jobs" });
    expect(within(table).queryAllByRole("checkbox")).toEqual([]);
  });
});
