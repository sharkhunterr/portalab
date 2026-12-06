import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { afterEach, describe, expect, it, vi } from "vitest";

// Issue 548: « play » in the phone app — the hub (only what my menu holds), the quests, a card pack opened, a
// product bought (once only: its idempotency key), a project funded.

const fake = vi.hoisted(() => ({
  handler: (_: Request): Response | Promise<Response> => new Response(null),
  entries: [] as string[],
}));
vi.mock("../../../src/api/client", async (importOriginal) => {
  const { installFakeApi } = await import("../../support/fake-api");
  const installed = installFakeApi();
  Object.defineProperty(installed, "handler", { get: () => fake.handler });
  return importOriginal();
});
vi.mock("../../../src/shell/nav/NavigationProvider", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    useNavigationView: () => ({
      view: { groups: [{ key: "main", label_key: "", entries: fake.entries.map((key) => ({ key })) }] },
    }),
  };
});

import { CardsView, PlayView, QuestsView } from "../../../src/features/mediacenter/app/play";
import { ProductView, ProjectView } from "../../../src/features/mediacenter/app/shop";
import { json } from "../../support/fake-api";

type Answers = Record<string, unknown>;

function serve(routes: Answers) {
  const sent: Array<{ path: string; body: unknown; headers: Headers }> = [];
  fake.handler = async (request) => {
    const url = new URL(request.url);
    if (request.method !== "GET") {
      sent.push({
        path: url.pathname,
        body: await request.json().catch(() => null),
        headers: request.headers,
      });
      const answer = routes[`${request.method} ${url.pathname}`];
      return json(200, answer ?? {});
    }
    const answer = routes[url.pathname];
    if (answer === undefined) return json(200, url.pathname.endsWith("/list") ? { items: [] } : []);
    return json(200, answer);
  };
  return { sent };
}

function Where() {
  const location = useLocation();
  return <output data-testid="where">{location.pathname + location.search}</output>;
}

function mount(children: ReactNode, at = "/app/play", path = "*") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[at]}>
        <Routes>
          <Route path={path} element={children} />
        </Routes>
        <Where />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  fake.entries = [];
});

const PROGRESSION = {
  user_id: "u-1",
  level: 4,
  xp: 350,
  level_floor: 300,
  next_level_at: 400,
  coins: 120,
  reserved_coins: 0,
  contribution: 3,
  achievements: 2,
};
const QUEST = {
  key: "watch-3",
  kind: "daily",
  label: "Watch three episodes",
  period: "day",
  steps: [{ current: 2, target: 3 }],
  rewards: [{ value: "xp", amount: 10 }],
  completed_at: null,
};

describe("the play hub", () => {
  it("shows only the ways in my menu holds, my level and today's quests", async () => {
    fake.entries = ["community.quests", "marketplace.catalog"];
    serve({
      "/api/v1/me/progression": PROGRESSION,
      "/api/v1/me/quests": [QUEST],
      "/api/v1/me/streak": { enabled: true, days: 3, best: 5 },
    });
    mount(<PlayView scrolled={false} />);
    const ways = await screen.findByRole("navigation", { name: "Play and collect" });
    expect(within(ways).getByRole("button", { name: /Quests/ })).toBeTruthy();
    expect(within(ways).getByRole("button", { name: /Marketplace/ })).toBeTruthy();
    expect(within(ways).queryByRole("button", { name: /Games/ })).toBeNull();
    expect(within(ways).queryByRole("button", { name: /Mediacards/ })).toBeNull();
    expect(await screen.findByText("50 XP to level 5")).toBeTruthy();
    expect(await screen.findByText("Watch three episodes")).toBeTruthy();
    fireEvent.click(within(ways).getByRole("button", { name: /Quests/ }));
    expect(screen.getByTestId("where").textContent).toBe("/app/play/quests");
  });
});

describe("the quests", () => {
  it("tell how far each one is and what it gives", async () => {
    fake.entries = ["community.quests"];
    serve({
      "/api/v1/me/quests": [
        QUEST,
        { ...QUEST, key: "done", label: "Read a book", completed_at: "2026-12-01T10:00:00Z" },
      ],
    });
    mount(<QuestsView scrolled={false} />, "/app/play/quests");
    expect(await screen.findByText("Watch three episodes")).toBeTruthy();
    expect(screen.getByText("2 / 3")).toBeTruthy();
    expect(screen.getAllByText("+10 XP").length).toBeGreaterThan(0);
    // the done ones come after, under their own heading
    expect(screen.getByRole("region", { name: "1 done" })).toBeTruthy();
  });
});

describe("the cards", () => {
  it("open a pack and turn its cards over", async () => {
    fake.entries = ["cards.collection"];
    const pack = {
      id: "p-1",
      source: "quest",
      set: null,
      set_name: "Alien",
      given_at: "2026-12-01T10:00:00Z",
      opened_at: null,
      cards: [],
      count: 2,
    };
    const { sent } = serve({
      "/api/v1/me/preferences": { preferences: [] },
      "/api/v1/me/cards": { unique: 4, copies: 5, sets_started: 1, cards: 40, sets: 3, unopened: 1 },
      "/api/v1/me/cards/packs": [pack],
      "/api/v1/cards/sets": { total: 0, items: [] },
      "POST /api/v1/me/cards/packs/p-1/open": {
        ...pack,
        opened_at: "2026-12-06T10:00:00Z",
        cards: [
          { id: "c-1", name: "Ellen Ripley", rarity: "legendary", new: true, owned: {} },
          { id: "c-2", name: "Nostromo", rarity: "common", owned: {} },
        ],
      },
    });
    mount(<CardsView scrolled={false} />, "/app/play/cards");
    fireEvent.click(await screen.findByRole("button", { name: "Open" }));
    const sheet = await screen.findByRole("dialog", { name: "Alien" });
    expect(sent.some((s) => s.path === "/api/v1/me/cards/packs/p-1/open")).toBe(true);
    expect(within(sheet).getByText("Ellen Ripley")).toBeTruthy();
    expect(within(sheet).getByText("Nostromo")).toBeTruthy();
  });
});

describe("the shop", () => {
  it("buys a product after a confirmation, once only", async () => {
    const product = {
      key: "frame-gold",
      name: "Golden frame",
      names: {},
      descriptions: { en: "A golden frame round your face." },
      type: "avatar_frame",
      rarity: "epic",
      price_coins: 80,
      price_now: null,
      owned: false,
      locked: false,
      eligibility: [{ name: "min_level", value: 3, met: true, reason: "met" }],
      repeatable: false,
      featured: true,
      state: "published",
      config_required: false,
      conditions: [],
      poster_effect: "",
      refund_policy: {},
      version: 1,
    };
    const { sent } = serve({
      "/api/v1/marketplace/products/frame-gold": product,
      "/api/v1/me/progression": PROGRESSION,
      "POST /api/v1/marketplace/products/frame-gold/acquire": { id: "o-1", product_key: "frame-gold" },
    });
    mount(<ProductView scrolled={false} />, "/app/shop/product/frame-gold", "/app/shop/product/:key");
    expect(await screen.findByText("A golden frame round your face.")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: /Buy · 80 Coins/ }));
    const sheet = await screen.findByRole("dialog", { name: "Confirm purchase" });
    expect(within(sheet).getByText(/40 Coins left/)).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Confirm purchase" }));
    expect(await screen.findByText("Golden frame is yours!")).toBeTruthy();
    const buy = sent.find((s) => s.path === "/api/v1/marketplace/products/frame-gold/acquire");
    expect(buy?.headers.get("Idempotency-Key")).toBeTruthy();
  });
});

describe("a project", () => {
  it("is funded right there", async () => {
    const { sent } = serve({
      "/api/v1/projects/pr-1": {
        id: "pr-1",
        title: "Subtitles everywhere",
        state: "open",
        proposal_ref: "prop-1",
        accepts_funding: true,
        accepts_votes: true,
        funding_rules: { min_funding: 10, max_funding_per_user: 300 },
        totals: { goal_amount: 1000, reserved: 250, consumed: 0, funders: 3 },
        history: [],
        notes: [],
        updated_at: "2026-12-05T10:00:00Z",
        version: 1,
        rules_frozen_at: null,
      },
      "/api/v1/projects/pr-1/funders": [
        { amount: 100, me: false, name: "Bob", since: "2026-12-01T10:00:00Z" },
      ],
      "/api/v1/me/permissions": { permissions: ["marketplace.purchase"], roles: [] },
      "/api/v1/me": { id: "u-1", login: "alice", profile_of: null },
    });
    mount(<ProjectView scrolled={false} />, "/app/projects/pr-1", "/app/projects/:id");
    expect(await screen.findByText("250 of 1,000")).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "50" }));
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Reserve Coins" }));
    await vi.waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          path: "/api/v1/projects/pr-1/fund",
          body: { amount: 50, acknowledged: true },
        }),
      ),
    );
    expect(await screen.findByText("Your Coins are reserved for this project.")).toBeTruthy();
  });
});
