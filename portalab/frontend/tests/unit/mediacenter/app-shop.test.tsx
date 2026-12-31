import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 676: the shop of the phone app turns its pages (an endless list of animated previews made a phone lag),
// and each row of its front opens the whole of what it shows.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});

import { ShopView } from "../../../src/features/mediacenter/app/shop";
import { json } from "../../support/fake-api";

const product = (n: number) => ({
  key: `badge-${n}`,
  name: `Badge ${n}`,
  names: {},
  descriptions: {},
  type: "badge",
  rarity: "common",
  price_coins: 100,
  price_now: null,
  owned: false,
  locked: false,
  repeatable: false,
});
const TOTAL = 60;

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.search}</output>;
}

function mount(at: string) {
  const asked: URLSearchParams[] = [];
  fake.handler = (request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/products/page")) {
      asked.push(url.searchParams);
      const offset = Number(url.searchParams.get("offset"));
      const limit = Number(url.searchParams.get("limit"));
      const count = Math.max(0, Math.min(limit, TOTAL - offset));
      return json(200, {
        total: TOTAL,
        items: Array.from({ length: count }, (_, i) => product(offset + i + 1)),
      });
    }
    if (url.pathname.endsWith("/products/counts"))
      return json(200, [
        { type: "badge", category: null, count: 40 },
        { type: "avatar_frame", category: null, count: 20 },
      ]);
    return json(200, []);
  };
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[at]}>
        <ShopView scrolled={false} />
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { asked, where: () => screen.getByTestId("where").textContent };
}

const card = (name: string) => screen.findByText(name, { selector: ".mc-shop-card__name" });

afterEach(() => localStorage.clear());

describe("the shop of the phone app", () => {
  it("shows a page at a time and turns to the others, back to the first for another choice", async () => {
    const { asked, where } = mount("/app/shop?d=profile");
    await card("Badge 1");
    expect(document.querySelectorAll(".mc-shop-card")).toHaveLength(24);
    const pages = screen.getByRole("navigation", { name: "Pages" });
    fireEvent.click(within(pages).getByRole("button", { name: "Page 3" }));
    await card("Badge 49");
    expect(document.querySelectorAll(".mc-shop-card")).toHaveLength(12); // the last page, not 60 cards
    expect(where()).toBe("?d=profile&p=3");
    expect(asked.at(-1)?.get("offset")).toBe("48");

    fireEvent.click(screen.getByRole("button", { name: /Badges · 40/ }));
    await card("Badge 1");
    expect(where()).not.toContain("p=");
  });

  it("opens the last page when the address asks for one past the end", async () => {
    const { where } = mount("/app/shop?d=profile&p=9");
    await card("Badge 60");
    expect(where()).toBe("?d=profile&p=3");
  });

  it("opens the whole of a row of its front with « see all »", async () => {
    const { asked, where } = mount("/app/shop");
    const row = await screen.findByRole("region", { name: "On sale" });
    fireEvent.click(within(row).getByRole("button", { name: "See all" }));
    expect(await screen.findByRole("heading", { name: "On sale" })).toBeTruthy();
    expect(where()).toBe("?pick=deal");
    await waitFor(() => expect(asked.at(-1)?.get("limit")).toBe("24"));
    expect(asked.at(-1)?.get("pick")).toBe("deal");
    expect(screen.getByRole("navigation", { name: "Pages" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Spotlight" }));
    await waitFor(() => expect(where()).toBe(""));
  });

  it("opens on one kind of product, asked for from elsewhere", async () => {
    const { asked } = mount("/app/shop?type=media_rescue");
    await card("Badge 1");
    expect(asked.at(-1)?.get("types")).toBe("media_rescue");
  });

  it("holds the previews still when asked in the filters", async () => {
    mount("/app/shop?d=profile");
    await card("Badge 1");
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    fireEvent.click(await screen.findByRole("button", { name: /^Still/ }));
    expect(localStorage.getItem("portalab.marketplace.stillPreviews")).toBe("1");
    fireEvent.click(screen.getByRole("button", { name: "Animated" }));
    expect(localStorage.getItem("portalab.marketplace.stillPreviews")).toBeNull();
  });
});
