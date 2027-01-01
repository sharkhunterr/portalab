import { type ComponentType, type LazyExoticComponent, lazy, Suspense, useId, useState } from "react";
import { useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useDevicesWaiting } from "../../media/connections/api";
import { usePages, useResults } from "../../settings/SettingsLayout";
import { Ghosts, Group, Item, Pill, Screen, useGo } from "./kit";
import { useStayInside } from "./stayInside";
import "./settings.css";

/**
 * « My settings » inside the phone app (issue 548): the portal's own settings pages — my profile, the appearance,
 * the language, the notifications, the linked media accounts, play, privacy, and the list of them all — shown in an
 * app screen (its title, its back) instead of leaving for the portal. A link inside one of them opens the app's
 * screen for it when there is one.
 */
type Page = LazyExoticComponent<ComponentType>;

const PAGES: Record<string, { page: Page; title: string }> = {
  account: {
    page: lazy(() => import("../../../pages/AccountRoute")),
    title: "account:settings.page.profile",
  },
  appearance: {
    page: lazy(() => import("../../../pages/AppearanceRoute")),
    title: "account:settings.page.appearance",
  },
  language: {
    page: lazy(() => import("../../settings/LanguageSettings")),
    title: "account:settings.page.language",
  },
  notifications: {
    page: lazy(() => import("../../notifications/preferences/NotificationPreferences")),
    title: "account:settings.page.notifications",
  },
  "media-accounts": {
    page: lazy(() => import("../../media/links/LinksSettings")),
    title: "account:settings.page.accounts",
  },
  play: { page: lazy(() => import("../../settings/PlaySettings")), title: "account:settings.page.play" },
  privacy: {
    page: lazy(() => import("../../../pages/PrivacyRoute")),
    title: "account:settings.page.privacy",
  },
};

export function SettingsScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  // a portal link inside the page (« Appearance », « my profile »…): the app's own screen when it has one
  const stayInside = useStayInside();
  const key = (useParams()["*"] ?? "").replace(/\/$/, "");
  const found = PAGES[key];
  if (!found) return <SettingsHome scrolled={scrolled} />;
  const Page = found.page;
  return (
    <Screen
      title={t(found.title)}
      scrolled={scrolled}
      back={key ? "/app/me/settings" : "/app/me"}
      className="mc-portal"
    >
      <div className="mc-portal__page" onClickCapture={stayInside}>
        <Suspense fallback={<Ghosts count={4} />}>
          <Page />
        </Suspense>
      </div>
    </Screen>
  );
}

/** Issue 633: the settings pages in two groups — me and my data; how the portal looks and speaks to me. */
const GROUPS: readonly (readonly string[])[] = [
  ["profile", "accounts", "privacy"],
  ["appearance", "language", "notifications", "play"],
];

/**
 * « All my settings », the app's own screen (issue 633): a search through every setting, then the pages in two
 * groups (me and my data; how the portal looks and speaks to me) — each its icon, its name and what it holds.
 */
function SettingsHome({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const id = useId();
  const go = useGo();
  const pages = usePages();
  const waiting = useDevicesWaiting();
  const [query, setQuery] = useState("");
  const results = useResults(query);
  const holds = (page: (typeof pages)[number]) =>
    page.items
      .slice(0, 2)
      .map((item) => t(`account:settings.item.${page.key}.${item}`))
      .join(" · ");
  return (
    <Screen title={t("media:center.me.allSettings")} scrolled={scrolled} back="/app/me" className="mc-set">
      <search className="mc-search mc-set__search">
        <label htmlFor={id} className="mc-sr">
          {t("account:settings.search")}
        </label>
        <Icon name="search" size={16} />
        <input
          id={id}
          type="search"
          value={query}
          placeholder={t("account:settings.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </search>
      {query.trim() ? (
        results.length ? (
          <Group title={t("account:settings.results", { count: results.length })}>
            {results.map((result) => (
              <Item
                key={`${result.page.key}:${result.item ?? ""}`}
                icon={result.page.icon}
                title={result.title}
                subtitle={result.hint}
                onClick={() => go(result.page.to)}
              />
            ))}
          </Group>
        ) : (
          <p className="mc-muted mc-set__none">{t("account:settings.none")}</p>
        )
      ) : (
        GROUPS.map((keys) => {
          const shown = pages.filter((page) => keys.includes(page.key));
          return shown.length ? (
            <Group key={keys[0]}>
              {shown.map((page) => (
                <Item
                  key={page.key}
                  icon={page.icon}
                  title={t(`account:settings.page.${page.key}`)}
                  subtitle={holds(page)}
                  meta={
                    page.key === "accounts" && waiting ? (
                      <Pill tone="critical">
                        <span aria-hidden="true">{waiting}</span>
                        <span className="mc-sr">
                          {t("media:connections.device.waiting", { count: waiting })}
                        </span>
                      </Pill>
                    ) : undefined
                  }
                  onClick={() => go(page.to)}
                />
              ))}
            </Group>
          ) : null;
        })
      )}
    </Screen>
  );
}
