import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";

// Issue 585 — an administrator's API tokens: created (shown once), listed without their value, revoked;
// hidden from a member without the members' permission; accessible.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));

vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ApiTokensSection } from "../../../src/features/auth/ApiTokensSection";
import { json } from "../../support/fake-api";

const TOKEN = {
  id: "t1",
  name: "Diagnostic",
  prefix: "plb_abcdef",
  scope: "read",
  created_at: "2026-12-09T10:00:00Z",
  expires_at: "2027-01-08T10:00:00Z",
  last_used_at: null,
};

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <main>
        <ApiTokensSection />
      </main>
    </QueryClientProvider>,
  );
}

describe("API tokens", () => {
  it("creates a token shown once, lists and revokes", async () => {
    const sent: Array<{ method: string; path: string; body: unknown }> = [];
    let list = [TOKEN];
    fake.handler = async (request) => {
      const path = new URL(request.url).pathname;
      if (path.endsWith("/me/permissions")) return json(200, { permissions: ["users.manage"], roles: [] });
      if (request.method === "POST") {
        const body = await request.json();
        sent.push({ method: "POST", path, body });
        return json(201, { ...TOKEN, id: "t2", name: "Script", token: "plb_secretvalue1234567890" });
      }
      if (request.method === "DELETE") {
        sent.push({ method: "DELETE", path, body: null });
        list = [];
        return new Response(null, { status: 204 });
      }
      return json(200, list);
    };
    const { container } = renderSection();
    expect(await screen.findByText("Diagnostic")).toBeInTheDocument();
    expect(screen.getByText(/plb_abcdef… · Read only/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "Script" } });
    fireEvent.change(screen.getByLabelText("Access"), { target: { value: "full" } });
    fireEvent.click(screen.getByRole("button", { name: "Create a token" }));
    expect(await screen.findByLabelText("API token — Script")).toHaveValue("plb_secretvalue1234567890");
    expect(sent[0]?.body).toEqual({ name: "Script", scope: "full", days: 30 });
    const results = await axe.run(container, { rules: { "color-contrast": { enabled: false } } });
    expect(results.violations.map((v) => v.id)).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "I copied it" }));
    expect(screen.queryByLabelText("API token — Script")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Revoke — Diagnostic" }));
    await waitFor(() => expect(sent.map((s) => s.method)).toEqual(["POST", "DELETE"]));
    expect(sent[1]?.path).toBe("/api/v1/me/api-tokens/t1");
  });

  it("is not offered to a member without the members' permission", async () => {
    fake.handler = (request) =>
      new URL(request.url).pathname.endsWith("/me/permissions")
        ? json(200, { permissions: [], roles: [] })
        : json(200, []);
    const { container } = renderSection();
    await waitFor(() => expect(container.querySelector("main")?.childElementCount).toBe(0));
    expect(screen.queryByText("API tokens")).toBeNull();
  });
});
