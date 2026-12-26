import account from "../../../backend/locales/en/account.json";
import ai from "../../../backend/locales/en/ai.json";
import automations from "../../../backend/locales/en/automations.json";
import calendar from "../../../backend/locales/en/calendar.json";
import campaigns from "../../../backend/locales/en/campaigns.json";
import community from "../../../backend/locales/en/community.json";
import content from "../../../backend/locales/en/content.json";
import core from "../../../backend/locales/en/core.json";
import dashboard from "../../../backend/locales/en/dashboard.json";
import gamification from "../../../backend/locales/en/gamification.json";
import household from "../../../backend/locales/en/household.json";
import i18n from "../../../backend/locales/en/i18n.json";
import marketplace from "../../../backend/locales/en/marketplace.json";
import media from "../../../backend/locales/en/media.json";
import nav from "../../../backend/locales/en/nav.json";
import news from "../../../backend/locales/en/news.json";
import notifications from "../../../backend/locales/en/notifications.json";
import onboarding from "../../../backend/locales/en/onboarding.json";
import plugins from "../../../backend/locales/en/plugins.json";
import retro from "../../../backend/locales/en/retro.json";
import search from "../../../backend/locales/en/search.json";
import shell from "../../../backend/locales/en/shell.json";
import statistics from "../../../backend/locales/en/statistics.json";
import support from "../../../backend/locales/en/support.json";
import wiki from "../../../backend/locales/en/wiki.json";

/**
 * English base bundles shipped with the SPA (spec 026): the last-resort fallback when a catalog cannot be
 * loaded, and the strings used before the user's catalogs arrive. Same files as the backend's base bundles.
 *
 * Issue 671: the administration's (the longest of them) is not part of what every visitor downloads first:
 * ``adminTexts`` brings it with the administration's pages.
 */
export const BUNDLED: Record<string, Record<string, string>> = {
  account,
  ai,
  automations,
  calendar,
  campaigns,
  community,
  content,
  core,
  dashboard,
  gamification,
  household,
  i18n,
  marketplace,
  media,
  nav,
  news,
  notifications,
  onboarding,
  plugins,
  retro,
  search,
  shell,
  statistics,
  support,
  wiki,
};
export const DEFAULT_NAMESPACES = [...Object.keys(BUNDLED), "admin"].sort();

export function flatten(namespace: string, messages: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(messages).map(([key, value]) => [`${namespace}:${key}`, value]));
}

export const BUNDLED_MESSAGES: Record<string, string> = Object.assign(
  {},
  ...Object.entries(BUNDLED).map(([namespace, messages]) => flatten(namespace, messages)),
);

/** A namespace's English base, added to those the entry carries. */
export function addBundle(namespace: string, messages: Record<string, string>): void {
  BUNDLED[namespace] = messages;
  Object.assign(BUNDLED_MESSAGES, flatten(namespace, messages));
}

let admin: Promise<void> | undefined;
/** The administration's English base, once: awaited by its lazy pages, so they never show a bare key. */
export function adminTexts(): Promise<void> {
  admin ??= import("../../../backend/locales/en/admin.json").then(
    (file) => addBundle("admin", file.default),
    () => {
      admin = undefined; // asked again with the next page; the user's own catalog has the same texts
    },
  );
  return admin;
}
