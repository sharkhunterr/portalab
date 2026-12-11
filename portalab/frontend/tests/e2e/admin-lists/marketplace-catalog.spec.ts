import { describeQueuePage, fulfill } from "./moderation-queues";

// Issue 601: /admin/marketplace/catalog — the shop's catalogue a page at a time, as cards or a compact list.

function product(key: string, name: string, type: string, state: string, rarity: string, extra = {}) {
  return {
    key,
    name,
    names: {},
    descriptions: {},
    type,
    state,
    rarity,
    version: 2,
    price_coins: 120,
    featured: false,
    owned: false,
    locked: false,
    repeatable: false,
    config_required: false,
    conditions: [],
    eligibility: [],
    refund_policy: {},
    poster_effect: "none",
    icon: null,
    supply: null,
    remaining: null,
    min_level: null,
    ...extra,
  };
}

const PRODUCTS = [
  product(
    "theme.aurora",
    "Aurore boréale — thème animé pour l'interface du portail",
    "theme",
    "available",
    "legendary",
    {
      featured: true,
      price_coins: 2400,
    },
  ),
  product("badge.night_owl", "Oiseau de nuit", "badge", "available", "rare", { price_coins: 300 }),
  product("title.cinephile", "Cinéphile averti", "title", "draft", "common", { price_coins: null }),
  product("frame.gold", "Cadre doré", "avatar_frame", "unavailable", "epic", {
    price_coins: 900,
    supply: 50,
    remaining: 12,
  }),
  product("booster.winter", "Booster d'hiver", "booster", "available", "rare", { price_coins: 450 }),
  product("theme.paper", "Papier recyclé", "theme", "archived", "common", { price_coins: 80 }),
  product("badge.first_request", "Première demande", "badge", "draft", "common", { price_coins: 50 }),
  product("title.marathon", "Marathonien des séries", "title", "available", "epic", {
    price_coins: 1200,
    min_level: 10,
  }),
  product("frame.neon", "Cadre néon", "avatar_frame", "unavailable", "rare", { price_coins: 600 }),
];

describeQueuePage({
  name: "marketplace-catalog",
  path: "/admin/marketplace/catalog",
  storageKey: "marketplace.catalog",
  shown: "Oiseau de nuit",
  tick: [/Oiseau de nuit/, /Cinéphile averti/],
  stub: async (page) => {
    await page.route("**/api/v1/admin/marketplace/catalog**", (route) =>
      route.fulfill(
        fulfill({
          items: PRODUCTS,
          total: 132,
          types: { theme: 40, badge: 52, title: 22, avatar_frame: 12, booster: 6 },
        }),
      ),
    );
    await page.route("**/api/v1/admin/marketplace/products", (route) => route.fulfill(fulfill(PRODUCTS)));
    await page.route("**/api/v1/admin/marketplace/seasons", (route) => route.fulfill(fulfill([])));
    await page.route("**/api/v1/admin/marketplace/rarities", (route) => route.fulfill(fulfill({})));
    await page.route("**/api/v1/marketplace/categories", (route) => route.fulfill(fulfill([])));
    await page.route("**/api/v1/plugins/shelves", (route) => route.fulfill(fulfill([])));
  },
});
