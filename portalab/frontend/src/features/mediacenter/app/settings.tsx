import { type ComponentType, type LazyExoticComponent, lazy, type MouseEvent, Suspense } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { useT } from "../../../i18n/hooks/useT";
import { Ghosts, Screen } from "./kit";
import { appPath } from "./links";
import "./settings.css";

/**
 * « My settings » inside the phone app (issue 548): the portal's own settings pages — my profile, the appearance,
 * the language, the notifications, the linked media accounts, play, privacy, and the list of them all — shown in an
 * app screen (its title, its back) instead of leaving for the portal. A link inside one of them opens the app's
 * screen for it when there is one.
 */
type Page = LazyExoticComponent<ComponentType>;

const PAGES: Record<string, { page: Page; title: string }> = {
  "": {
    page: lazy(() => import("../../settings/SettingsLayout").then((m) => ({ default: m.SettingsHome }))),
    title: "media:center.me.allSettings",
  },
  account: { page: lazy(() => import("../../../pages/AccountRoute")), title: "media:center.me.editProfile" },
  appearance: {
    page: lazy(() => import("../../../pages/AppearanceRoute")),
    title: "media:center.me.display",
  },
  language: {
    page: lazy(() => import("../../settings/LanguageSettings")),
    title: "media:center.me.language",
  },
  notifications: {
    page: lazy(() => import("../../notifications/preferences/NotificationPreferences")),
    title: "media:center.me.notifications",
  },
  "media-accounts": {
    page: lazy(() => import("../../media/links/LinksSettings")),
    title: "media:center.me.accounts",
  },
  play: { page: lazy(() => import("../../settings/PlaySettings")), title: "media:center.settings.play" },
  privacy: { page: lazy(() => import("../../../pages/PrivacyRoute")), title: "media:center.me.privacy" },
};

export function SettingsScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const key = (useParams()["*"] ?? "").replace(/\/$/, "");
  const found = PAGES[key] ?? PAGES[""];
  if (!found) return null;
  const Page = found.page;
  // a portal link inside the page (« Appearance », « my profile »…): the app's own screen when it has one
  const stayInside = (event: MouseEvent<HTMLElement>) => {
    const link = (event.target as HTMLElement).closest<HTMLAnchorElement>("a[href]");
    const href = link?.getAttribute("href");
    if (!link || !href || link.target === "_blank" || event.defaultPrevented) return;
    const inside = appPath(href);
    if (!inside || inside === location.pathname + location.search) return;
    event.preventDefault();
    navigate(inside, { viewTransition: true });
  };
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
