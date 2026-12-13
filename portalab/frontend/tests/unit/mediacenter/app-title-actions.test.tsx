import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 620: a title's page reports a problem once — among its actions, under « Play », with a warning sign —
// not again in the bar at its top.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { TitlePage } from "../../../src/features/mediacenter/app/TitlePage";
import { json } from "../../support/fake-api";

afterEach(cleanup);

describe("a title's page", () => {
  it("offers to report a problem once, among its actions", async () => {
    fake.handler = (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/m-1")
        return json(200, {
          id: "m-1",
          kind: "movie",
          title: "Alien",
          year: 1979,
          available: true,
          fields: {},
          sources: [],
          parent_id: null,
        });
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <MemoryRouter initialEntries={["/app/title/m-1"]}>
          <Routes>
            <Route path="/app/title/:id" element={<TitlePage scrolled={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const actions = await screen.findByRole("group", { name: /Alien/ });
    expect(within(actions).getByRole("button", { name: "Report" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /report/i })).toHaveLength(1);
  });
});
