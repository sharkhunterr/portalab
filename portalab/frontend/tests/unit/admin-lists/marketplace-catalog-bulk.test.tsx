import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Issue 601: the catalogue's loaded products as a compact list — ticked and published (confirmed once, each
// product's own confirmation then given), made unavailable or archived (for good, confirmed) together.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { CatalogTab } from "../../../src/features/marketplace/admin/console/CatalogTab";
import { json } from "../../support/fake-api";

function product(key: string, name: string, state: string) {
  return {
    key,
    name,
    names: {},
    descriptions: {},
    type: "badge",
    state,
    rarity: "common",
    version: 1,
    price_coins: 100,
    featured: false,
    owned: false,
    locked: false,
    repeatable: false,
    config_required: false,
    conditions: [],
    eligibility: [],
    refund_policy: {},
    poster_effect: "none",
  };
}

const PRODUCTS = [
  product("draft", "Brouillon", "draft"),
  product("live", "En vente", "available"),
  product("off", "Retiré", "unavailable"),
  product("old", "Ancien", "archived"),
];

function show(failing: string[] = []) {
  const calls: string[] = [];
  fake.handler = async (req) => {
    const path = new URL(req.url).pathname;
    if (path === "/api/v1/admin/marketplace/catalog")
      return json(200, { items: PRODUCTS, total: 90, types: { badge: 90 } });
    if (req.method === "POST") {
      const [, key, what] = /\/products\/([^/]+)\/([a-z]+)$/.exec(path) ?? [];
      const body = (await req.json()) as { confirmation: string | null };
      if (failing.includes(key ?? "")) {
        calls.push(`failed ${what} ${key}`);
        return json(409, { title: "No", status: 409, code: "marketplace.invalid_state" });
      }
      if (what === "publish" && !body.confirmation) {
        calls.push(`asked ${key}`);
        return json(428, {
          title: "Confirm",
          status: 428,
          code: "authz.confirmation_required",
          confirmation: `c-${key}`,
        });
      }
      calls.push(`${what} ${key}${body.confirmation ? ` ${body.confirmation}` : ""}`);
      return json(
        200,
        PRODUCTS.find((p) => p.key === key),
      );
    }
    return json(200, []);
  };
  window.localStorage.setItem("portalab.marketplace.catalog.layout", "list");
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <CatalogTab categories={[]} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return calls;
}

const all = async () =>
  fireEvent.click(await screen.findByRole("checkbox", { name: "Select all the items shown" }));

describe("the catalogue's bulk moves", () => {
  beforeEach(() => window.localStorage.clear());

  it("says the selection is among the products loaded", async () => {
    show();
    expect(await screen.findByText(/among the 4 products loaded here/)).toBeTruthy();
  });

  it("counts, per move, the ticked products it applies to — as the cards' buttons", async () => {
    show();
    await all();
    expect(screen.getByRole("button", { name: "Publish · 2" })).toBeTruthy(); // the draft, the withdrawn
    expect(screen.getByRole("button", { name: "Make unavailable · 1" })).toBeTruthy(); // the one on sale
    expect(screen.getByRole("button", { name: "Archive · 3" })).toBeTruthy(); // all but the archived
  });

  it("publishes once confirmed, each product's own confirmation given as it comes", async () => {
    const calls = show();
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Publish · 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Publish 2 items?" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Publish" }));
    await screen.findByText("2 items published");
    expect(calls).toEqual(["asked draft", "publish draft c-draft", "asked off", "publish off c-off"]);
  });

  it("makes unavailable at once (it can be published again)", async () => {
    const calls = show();
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Make unavailable · 1" }));
    await screen.findByText("1 item made unavailable");
    expect(calls).toEqual(["unavailable live"]);
  });

  it("archives only once confirmed, and keeps what failed ticked", async () => {
    const calls = show(["live"]);
    await all();
    fireEvent.click(screen.getByRole("button", { name: "Archive · 3" }));
    const dialog = await screen.findByRole("dialog", { name: "Archive 3 items?" });
    expect(calls).toEqual([]);
    fireEvent.click(within(dialog).getByRole("button", { name: "Archive" }));
    await screen.findByText("2 items archived · 1 failed (still selected)");
    expect(calls).toEqual(["archive draft", "failed archive live", "archive off"]);
    const ticked = (name: string) =>
      (screen.getByRole("checkbox", { name: `Select « ${name} »` }) as HTMLInputElement).checked;
    expect([ticked("Brouillon"), ticked("En vente"), ticked("Retiré")]).toEqual([false, true, false]);
  });
});
