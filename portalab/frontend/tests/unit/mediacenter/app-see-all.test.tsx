import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 620: the app's rows of a kind — « Continue » of films only under « Films » — and each row's « See all »
// at its top right, the library filtered as the row is (its kind, its order, what I started); none where the
// library has no such view (what is recommended), none on the TV.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  asked: [] as URL[],
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import {
  kindRows,
  libraryOf,
  type Row,
  RowView,
  type Variant,
} from "../../../src/features/mediacenter/shared";
import { json } from "../../support/fake-api";

function Where() {
  const location = useLocation();
  return <output data-testid="where">{`${location.pathname}${location.search}`}</output>;
}

function show(row: Row, variant: Variant = "app") {
  fake.asked = [];
  fake.handler = (request) => {
    const url = new URL(request.url);
    fake.asked.push(url);
    if (url.pathname.startsWith("/api/v1/media/discovery/"))
      return json(200, {
        shelf: row.shelf,
        next_action: null,
        items: [{ id: "m-1", kind: "movie", title: "Alien", year: 1979, available: true, image_id: null }],
      });
    return json(200, []);
  };
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/app/media"]}>
        <Routes>
          <Route
            path="*"
            element={<RowView row={row} variant={variant} onFocus={() => {}} onOpen={() => {}} />}
          />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(cleanup);

describe("issue 620 — a kind's rows and their « See all »", () => {
  it("opens each kind with what I started of that kind", () => {
    expect(kindRows("movie")[0]).toEqual({ key: "continue", shelf: "continue", kind: "movie" });
  });

  it("maps each row to the library's filters", () => {
    expect(libraryOf({ key: "continue", shelf: "continue", kind: "series" })).toBe(
      "/app/library?seen=started&kind=series",
    );
    expect(libraryOf({ key: "new", shelf: "new" })).toBe("/app/library");
    expect(libraryOf({ key: "new", shelf: "new", kind: "book" })).toBe("/app/library?kind=book");
    expect(libraryOf({ key: "released", shelf: "released", kind: "movie" })).toBe(
      "/app/library?sort=year&kind=movie",
    );
    expect(libraryOf({ key: "library", catalog: "game" })).toBe("/app/library?kind=game");
    expect(libraryOf({ key: "recommended", shelf: "recommended" })).toBeNull();
  });

  it("asks « Continue » of the row's kind and goes to the library filtered from « See all »", async () => {
    show({ key: "continue", shelf: "continue", kind: "movie" });
    const row = await screen.findByRole("region", { name: "Continue" });
    const shelf = fake.asked.find((url) => url.pathname === "/api/v1/media/discovery/continue");
    expect(shelf?.searchParams.get("kind")).toBe("movie");
    fireEvent.click(within(row).getByRole("button", { name: /See all/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/library?seen=started&kind=movie");
  });

  it("offers none where the library has no such view", async () => {
    show({ key: "recommended", shelf: "recommended" });
    expect(await screen.findByText("Alien")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /See all/ })).toBeNull();
  });

  // issue 672: a remote finds it at the end of the row, as one more card
  it("puts it at the row's end on the TV, opening the TV's own library", async () => {
    show({ key: "new", shelf: "new", kind: "movie" }, "tv");
    const cards = (await screen.findByText("Alien"))
      .closest(".mc-row__track")
      ?.querySelectorAll("[data-nav]");
    const all = screen.getByRole("button", { name: /See all/ });
    expect(cards?.[cards.length - 1]).toBe(all);
    fireEvent.click(all);
    expect(screen.getByTestId("where").textContent).toBe("/tv/library?kind=movie");
  });
});
