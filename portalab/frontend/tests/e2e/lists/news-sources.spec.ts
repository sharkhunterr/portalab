import { expect, test } from "@playwright/test";
import { signIn, stubPortal } from "../support/portal";
import { check, choose, reply, WIDTHS } from "./check";

// Issue 601: the news desk's external sources — cards or a compact list where ticked sources are read now or
// removed together.

const source = (
  id: string,
  name: string,
  url: string,
  status: string,
  extra: Partial<Record<string, unknown>> = {},
) => ({
  id,
  name,
  url,
  kind: "rss",
  status,
  enabled: true,
  items: 12,
  category_id: null,
  include_words: [],
  exclude_words: [],
  refresh_minutes: 60,
  last_error: status === "error" ? "HTTP 503 Service Unavailable" : null,
  last_run_at: status === "never" ? null : "2026-12-11T08:00:00Z",
  next_run_at: null,
  site_url: null,
  ...extra,
});

const SOURCES = [
  source(
    "s1",
    "AlloCiné — Les actus ciné et séries de la semaine",
    "https://www.allocine.fr/rss/news.xml",
    "ok",
  ),
  source("s2", "Écran Large", "https://www.ecranlarge.com/rss", "ok", { items: 148 }),
  source("s3", "Gamekult", "https://www.gamekult.com/feed.xml", "error", { items: 0 }),
  source("s4", "Numerama — Pop culture", "https://www.numerama.com/pop-culture/feed/", "ok", { kind: "rss" }),
  source(
    "s5",
    "Le Fossoyeur de Films",
    "https://www.youtube.com/feeds/videos.xml?channel_id=UCwNsXWj9yYeuzjj2s3Oxjeg",
    "ok",
    { kind: "youtube", items: 3 },
  ),
  source("s6", "r/france", "https://www.reddit.com/r/france/.rss", "never", { kind: "reddit", items: 0 }),
  source(
    "s7",
    "Podcast Le Cercle (Canal+) — l'émission critique de cinéma",
    "https://feeds.acast.com/public/shows/lecercle",
    "ok",
    {
      kind: "podcast",
      enabled: false,
      items: 27,
    },
  ),
];

for (const layout of ["cards", "list"] as const) {
  for (const width of WIDTHS) {
    test(`the external sources as ${layout} at ${width} px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await stubPortal(page, { admin: true });
      await page.route("**/api/v1/admin/news/articles**", (route) => reply(route, []));
      await page.route("**/api/v1/admin/news/categories**", (route) => reply(route, []));
      await page.route("**/api/v1/admin/news/sources**", (route) =>
        reply(route, { items: new URL(route.request().url()).pathname.endsWith("/items") ? [] : SOURCES }),
      );
      await signIn(page);
      await choose(page, "news.sources", layout);
      await page.goto("/admin/news?tab=sources");
      await expect(page.getByText("Écran Large", { exact: true })).toBeVisible();
      if (layout === "list") {
        await page.getByRole("checkbox", { name: /AlloCiné/ }).check();
        await page.getByRole("checkbox", { name: /Gamekult/ }).check();
        await expect(page.getByText("2 selected")).toBeVisible();
        await expect(page.getByRole("button", { name: "Read now · 2" })).toBeEnabled();
        await expect(page.getByRole("button", { name: "Delete · 2" })).toBeEnabled();
      }
      await check(page, "news-sources", layout, width);
    });
  }
}
