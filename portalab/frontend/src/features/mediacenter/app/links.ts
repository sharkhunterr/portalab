import { useCallback } from "react";
import { useLocation } from "react-router";

/**
 * The portal's addresses inside the phone app (issue 548): a link found in a notification, a news, a wiki page, a
 * search result or the calendar points at a portal page; when the app has its own screen for it, the link opens
 * that screen (the member stays in the app), otherwise it leads to the portal's page.
 */
const MEDIA_WORDS = new Set([
  "browse",
  "book",
  "game",
  "requests",
  "insights",
  "taste",
  "watch-parties",
  "discover",
  "people",
  "collection",
]);

type Rule = [RegExp, (match: RegExpMatchArray) => string];

const RULES: Rule[] = [
  [/^\/$/, () => "/app"],
  [/^\/media\/?$/, () => "/app/media"],
  [/^\/media\/browse\/?$/, () => "/app/library"],
  [/^\/media\/discover\/?$/, () => "/app/discover"],
  // a film or a series the library lacks: its page in the app, to ask for it there
  [/^\/media\/discover\/(movie|series)\/([^/?#]+)\/?$/, (m) => `/app/discover/${m[1]}/${m[2]}`],
  [/^\/media\/requests\/?$/, () => "/app/requests"],
  [/^\/media\/insights\/?$/, () => "/app/me/stats"],
  [/^\/media\/requests\/stats\/?$/, () => "/app/me/stats?category=requests"],
  [/^\/statistics\/me\/?$/, () => "/app/me/stats?category=activity"],
  [/^\/feed\/?$/, () => "/app/feed"],
  [/^\/marketplace\/reserve\/?$/, () => "/app/shop/reserve"],
  [/^\/media\/people\/([^/?#]+)\/?$/, (m) => `/app/person/${m[1]}`], // issue 620: a person's page
  [/^\/media\/([^/?#]+)\/?$/, (m) => (MEDIA_WORDS.has(m[1] ?? "") ? "" : `/app/title/${m[1]}`)],
  [/^\/notifications\/?$/, () => "/app/notifications"],
  [/^\/news\/?$/, () => "/app/news"],
  [/^\/news\/(?!editions)([^/?#]+)\/?$/, (m) => `/app/news/${m[1]}`],
  [/^\/calendar\/?$/, () => "/app/agenda"],
  [/^\/campaigns\/?$/, () => "/app/campaigns"],
  [/^\/campaigns\/([^/?#]+)\/?$/, (m) => `/app/campaigns/${m[1]}`],
  [/^\/support\/?$/, () => "/app/support"],
  [/^\/support\/new\/?$/, () => "/app/support/new"],
  [/^\/support\/tickets\/([^/?#]+)\/?$/, (m) => `/app/support/${m[1]}`],
  [/^\/feedback\/?$/, () => "/app/feedback"],
  [/^\/incidents\/?$/, () => "/app/incidents"],
  [/^\/incidents\/([^/?#]+)\/?$/, (m) => `/app/incidents/${m[1]}`],
  [/^\/wiki\/?$/, () => "/app/wiki"],
  [/^\/wiki\/([^/?#]+)\/?$/, (m) => (m[1] === "admin" ? "" : `/app/wiki/${m[1]}`)],
  [/^\/search\/?$/, () => "/app/search"],
  [/^\/household\/?$/, () => "/app/household"],
  // my household's pages inside the app: the profiles, the screen-time schedule, the access requests
  [/^\/household\/(profiles|schedule|requests)\/?$/, (m) => `/app/household/${m[1]}`],
  [/^\/community\/?$/, () => "/app/community"],
  [/^\/community\/feed\/?$/, () => "/app/community"],
  [/^\/community\/members\/?$/, () => "/app/community/members"],
  [/^\/community\/members\/([^/?#]+)\/?$/, (m) => `/app/community/members/${m[1]}`],
  // a member found by the search (the directory's address): their card in the app
  [/^\/users\/([0-9a-f-]{36})\/?$/, (m) => `/app/community/members/${m[1]}`],
  [/^\/community\/leaderboards\/?$/, () => "/app/community/leaderboards"],
  [/^\/community\/events\/?$/, () => "/app/community/events"],
  [/^\/community\/proposals\/?$/, () => "/app/community/proposals"],
  [/^\/community\/proposals\/([^/?#]+)\/?$/, (m) => `/app/community/proposals/${m[1]}`],
  [/^\/community\/achievements\/?$/, () => "/app/play/achievements"],
  [/^\/(community|games)\/quests\/?$/, () => "/app/play/quests"],
  [/^\/games\/?$/, () => "/app/play/games"],
  // issue 620: the games themselves, played inside the app
  [/^\/games\/play\/([^/?#]+)\/?$/, (m) => `/app/play/games/play/${m[1]}`],
  [/^\/games\/cinemot\/?$/, () => "/app/play/games/cinemot"],
  [/^\/games\/party\/?$/, () => "/app/play/games/party"],
  [/^\/games\/party\/([^/?#]+)\/?$/, (m) => `/app/play/games/party/${m[1]}`],
  [/^\/progression\/?$/, () => "/app/play/progression"],
  [/^\/cards\/?$/, () => "/app/play/cards"],
  [/^\/marketplace\/?$/, () => "/app/shop"],
  [/^\/marketplace\/owned\/?$/, () => "/app/shop/owned"],
  [/^\/marketplace\/products\/([^/?#]+)\/?$/, (m) => `/app/shop/product/${m[1]}`],
  // issue 548: my settings, inside the app
  [/^\/settings\/?$/, () => "/app/me/settings"],
  [
    /^\/settings\/(appearance|language|notifications|media-accounts|play)\/?$/,
    (m) => `/app/me/settings/${m[1]}`,
  ],
  [/^\/account\/?$/, () => "/app/me/settings/account"],
  [/^\/privacy\/?$/, () => "/app/me/settings/privacy"],
  [/^\/projects\/?$/, () => "/app/projects"],
  [/^\/projects\/([^/?#]+)\/?$/, (m) => `/app/projects/${m[1]}`],
  // issue 640: the administration, inside the app (the support team's pages with it)
  [/^\/admin\/?$/, () => "/app/admin"],
  [/^\/admin\/(.+?)\/?$/, (m) => `/app/admin/${m[1]}`],
  [/^\/support\/(queue|feedback)\/?$/, (m) => `/app/admin/support/${m[1]}`],
  [/^\/support\/queue\/([^/?#]+)\/?$/, (m) => `/app/admin/support/queue/${m[1]}`],
];

/** The app's screen for a portal address (its query kept), or ``null`` when the app has none. */
export function appPath(url: string | null | undefined): string | null {
  if (!url?.startsWith("/") || url.startsWith("//")) return null;
  if (url.startsWith("/app/") || url === "/app") return url;
  const cut = url.search(/[?#]/);
  const path = cut < 0 ? url : url.slice(0, cut);
  const rest = cut < 0 ? "" : url.slice(cut);
  for (const [pattern, build] of RULES) {
    const match = path.match(pattern);
    if (match) {
      const target = build(match);
      return target ? target + rest : null;
    }
  }
  return null;
}

/**
 * A portal address as the frame showing the page wants it (issue 640): inside the phone app, the app's screen for
 * it when there is one — for a page's own redirects and navigations, which no click of a link carries.
 */
export function useInApp(): (to: string) => string {
  const { pathname } = useLocation();
  const app = pathname === "/app" || pathname.startsWith("/app/");
  return useCallback((to: string) => (app ? (appPath(to) ?? to) : to), [app]);
}
