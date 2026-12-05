/**
 * Issue 538 — the e-mails' icons: Portalab's own (lucide, as the interface draws them) rendered as small PNG
 * pictures, since mail clients show neither inline SVG nor icon fonts. They travel in each e-mail (embedded
 * by the notifications module), so a mail client that cannot reach the portal still shows them.
 *
 *     node scripts/render_email_icons.mjs   (from portalab/)
 *
 * Writes backend/src/portalab/capabilities/notifications/icons/<name>.png — never edit those by hand.
 */
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../frontend/package.json"));
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const lucide = require("lucide-react");
const { chromium } = require("@playwright/test");

// the e-mail layout's palette (capabilities/notifications/layout.py)
const TEXT = "#eef1f8";
const ACCENT = "#7f9cff";
const AMBER = "#ffb547";
const GREEN = "#4fd18b";

const ICONS = {
  // what a level unlocked, the verdicts, the saving
  gift: ["Gift", AMBER],
  trophy: ["Trophy", AMBER],
  shop: ["ShoppingBag", ACCENT],
  check: ["Check", GREEN],
  faster: ["Zap", GREEN],
  slower: ["Hourglass", AMBER],
  same: ["Equal", AMBER],
  // a product's kind, on its rarity's tile
  "kind-theme": ["Palette", TEXT],
  "kind-widget": ["Puzzle", TEXT],
  "kind-badge": ["Award", TEXT],
  "kind-title": ["Tag", TEXT],
  "kind-level": ["Medal", TEXT],
  "kind-celebration": ["PartyPopper", TEXT],
  "kind-effect": ["Sparkles", TEXT],
  "kind-picture": ["Image", TEXT],
  "kind-frame": ["Frame", TEXT],
  "kind-name": ["PenLine", TEXT],
  "kind-notification": ["Bell", TEXT],
  "kind-cards": ["Layers", TEXT],
  "kind-bundle": ["Package", TEXT],
  "kind-quota": ["Ticket", TEXT],
  "kind-boost": ["Rocket", TEXT],
  "kind-freeze": ["Snowflake", TEXT],
  "kind-request": ["Mail", TEXT],
  "kind-access": ["KeyRound", TEXT],
  "kind-other": ["ShoppingBag", TEXT],
};
const SIZE = 96; // shown at 18–40 px: sharp on high-density screens

const out = join(here, "../backend/src/portalab/capabilities/notifications/icons");
mkdirSync(out, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: SIZE, height: SIZE } });
for (const [name, [component, color]] of Object.entries(ICONS)) {
  const Icon = lucide[component];
  if (!Icon) throw new Error(`no lucide icon ${component}`);
  const svg = renderToStaticMarkup(React.createElement(Icon, { size: SIZE, color, strokeWidth: 2 }));
  await page.setContent(
    `<html><body style="margin:0;background:transparent">${svg}</body></html>`,
  );
  await page.locator("svg").screenshot({ path: join(out, `${name}.png`), omitBackground: true });
  console.log("icon", name);
}
await browser.close();
