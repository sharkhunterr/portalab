import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";

// Issue 568 — the portal's data in one place: the backups, then the danger zone with every member's
// progression back to zero (for whoever may manage the economy) and the whole portal erased.

const fake = vi.hoisted(() => ({
  permissions: [] as string[],
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi, json } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", {
    get: () => (request: Request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/admin/backups")) return json(200, { archives: [], run: null });
      if (path.endsWith("/me/permissions")) return json(200, { permissions: fake.permissions, roles: [] });
      if (path.endsWith("/progression-reset/preview"))
        return json(200, { members: 0, backup: true, words: { en: "RESET" }, counts: {} });
      if (path.endsWith("/auth/site")) return json(200, { name: "Portalab" });
      return json(404, {});
    },
  });
  return importOriginal();
});

import { BackupsAdmin } from "../../../src/features/admin/backup/BackupsAdmin";

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <BackupsAdmin />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe("data and backups", () => {
  it("gathers the backups, the progression reset and the portal reset", async () => {
    fake.permissions = ["configuration.manage", "economy.manage"];
    show();
    expect(screen.getByRole("heading", { name: /Data & backups/ })).toBeTruthy();
    expect(screen.getByRole("heading", { name: /Danger zone/, level: 2 })).toBeTruthy();
    expect(await screen.findByRole("button", { name: /Reset the progression/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Erase everything and start again/ })).toBeTruthy();
  });

  it("leaves the progression reset out without the economy's permission", async () => {
    fake.permissions = ["configuration.manage"];
    show();
    expect(await screen.findByRole("button", { name: /Erase everything and start again/ })).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole("button", { name: /Reset the progression/ })).toBeNull());
  });
});
