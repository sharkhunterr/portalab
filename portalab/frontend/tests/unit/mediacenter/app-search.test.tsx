import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 620: the app's search — the titles the library lacks (to ask for) wear their poster through the portal:
// the search gives a TMDB reference, never an address the browser could open.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { SearchView } from "../../../src/features/mediacenter/app/SearchView";
import { json } from "../../support/fake-api";

afterEach(cleanup);

describe("the app's search", () => {
  it("shows the posters of the titles the library lacks through the portal", async () => {
    fake.handler = async (request) => {
      const url = new URL(request.url);
      if (url.pathname === "/api/v1/media/discover/search") {
        return json(200, {
          configured: true,
          items: [
            {
              tmdb_id: "1",
              kind: "series",
              title: "Wizards of Baking",
              year: 2024,
              poster: "/wz5mPvGj9L93bA4Rvmau9fh1GNS.jpg",
              object_id: null,
              route: "/media/discover/series/1",
            },
          ],
        });
      }
      if (url.pathname === "/api/v1/media") return json(200, { items: [], next: null, total: 0 });
      return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    };
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter initialEntries={["/app/search?q=wizards"]}>
          <Routes>
            <Route path="/app/search" element={<SearchView scrolled={false} />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    const row = await screen.findByRole("button", { name: /Wizards of Baking/ });
    const img = within(row).getByRole("presentation", { hidden: true }) as HTMLImageElement;
    expect(img.getAttribute("src")).toBe(
      "/api/v1/media/metadata-images?ref=%2Fwz5mPvGj9L93bA4Rvmau9fh1GNS.jpg&size=w185",
    );
  });
});
