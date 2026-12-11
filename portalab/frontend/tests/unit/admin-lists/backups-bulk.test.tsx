import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 601: the backups' archives ticked and deleted together once confirmed, each through its own route.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { BackupsAdmin } from "../../../src/features/admin/backup/BackupsAdmin";
import { json } from "../../support/fake-api";

const archive = (name: string) => ({ name, bytes: 1024, modified_at: "2026-12-01T03:00:00Z" });

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = (request) => {
    const path = new URL(request.url).pathname;
    if (request.method === "DELETE") {
      const name = decodeURIComponent(path.split("/").at(-1) ?? "");
      calls.push(`${failing.includes(name) ? "failed " : ""}delete ${name}`);
      return failing.includes(name)
        ? json(404, { title: "No", status: 404 })
        : new Response(null, { status: 204 });
    }
    if (path.endsWith("/admin/backups"))
      return json(200, { archives: [archive("a.tar"), archive("b.tar"), archive("c.tar")], run: null });
    return json(200, { members: 0, backup: true, words: { en: "RESET" }, counts: {} });
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BackupsAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const tick = async (name: string) =>
  fireEvent.click(await screen.findByRole("checkbox", { name: `Select « ${name} »` }));

describe("the archives' bulk deletion", () => {
  it("deletes the ticked archives once confirmed, and keeps a failure ticked", async () => {
    const calls = show(["a.tar"]);
    await tick("a.tar");
    await tick("c.tar");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Delete 2 archives?" });
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete for good" }));
    await screen.findByText("1 archive deleted · 1 failed (still selected)");
    expect(calls).toEqual(["failed delete a.tar", "delete c.tar"]);
    expect((screen.getByRole("checkbox", { name: "Select « a.tar »" }) as HTMLInputElement).checked).toBe(
      true,
    );
    expect((screen.getByRole("checkbox", { name: "Select « b.tar »" }) as HTMLInputElement).checked).toBe(
      false,
    );
  });

  it("changes nothing when cancelled", async () => {
    const calls = show();
    await tick("b.tar");
    fireEvent.click(screen.getByRole("button", { name: "Delete · 1" }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(calls).toEqual([]);
  });
});
