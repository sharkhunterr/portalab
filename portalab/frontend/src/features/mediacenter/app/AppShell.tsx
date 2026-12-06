import { type UIEvent, useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import type { MediaCard } from "../../media/api";
import { CATEGORIES, type Category, ROWS, RowView, Sheet } from "../shared";
import { DiscoverView } from "./DiscoverView";
import { AppHero, AppTop } from "./home";
import { LibraryView } from "./LibraryView";
import { ProfileView } from "./ProfileView";
import { SearchView } from "./SearchView";
import { StatsView } from "./StatsView";
import { TitlePage } from "./TitlePage";
import { type AppActions, AppContext, Chips, useApp, useOpenTitle, useProgress } from "./ui";
import "./app.css";
import "./me.css";

/**
 * The phone app (issue 548): five tabs — home, discover, the library with its filters, search, me (my profile,
 * my settings, my statistics) — and a title's full page, each its own address under ``/app`` (the phone's back button goes back, a link opens the same
 * page). Each page finds its scroll again when one comes back to it.
 */
const TABS = [
  { key: "home", path: "/app", icon: "home" },
  { key: "discover", path: "/app/discover", icon: "compass" },
  { key: "library", path: "/app/library", icon: "library" },
  { key: "search", path: "/app/search", icon: "search" },
  { key: "me", path: "/app/me", icon: "user" },
] as const;

export function AppShell() {
  const root = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigation = useNavigationType();
  const [scrolled, setScrolled] = useState(false);
  const [peek, setPeek] = useState<MediaCard | null>(null);
  const [category, setCategory] = useState<Category>("home");
  const scrolls = useRef(new Map<string, number>());
  const openTitle = useOpenTitle();
  const actions = useMemo<AppActions>(
    () => ({ open: (card, from) => openTitle(card, from), peek: (card) => setPeek(card) }),
    [openTitle],
  );

  // a page found again (back) where it was left; a new one from its top
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const key = location.pathname + location.search;
    const saved = navigation === "POP" ? (scrolls.current.get(key) ?? 0) : 0;
    el.scrollTo({ top: saved });
    // its rows come from the cache a frame later: once more when they are there
    const frame = requestAnimationFrame(() => el.scrollTo({ top: saved }));
    setPeek(null);
    return () => cancelAnimationFrame(frame);
  }, [location.pathname, location.search, navigation]);

  const onScroll = useCallback(
    (event: UIEvent<HTMLDivElement>) => {
      const top = event.currentTarget.scrollTop;
      scrolls.current.set(location.pathname + location.search, top);
      setScrolled(top > 24);
    },
    [location.pathname, location.search],
  );

  return (
    <AppContext.Provider value={actions}>
      <div ref={root} className="mc" data-variant="app" onScroll={onScroll}>
        <Routes>
          <Route
            index
            element={<HomeView scrolled={scrolled} category={category} onCategory={setCategory} />}
          />
          <Route path="discover" element={<DiscoverView scrolled={scrolled} />} />
          <Route path="library" element={<LibraryView scrolled={scrolled} />} />
          <Route path="search" element={<SearchView scrolled={scrolled} />} />
          <Route path="title/:id" element={<TitlePage scrolled={scrolled} />} />
          <Route path="me" element={<ProfileView scrolled={scrolled} />} />
          <Route path="me/stats" element={<StatsView scrolled={scrolled} />} />
          <Route path="*" element={<Navigate to="/app" replace />} />
        </Routes>
        <Dock />
        {peek ? <Sheet card={peek} variant="app" onClose={() => setPeek(null)} /> : null}
      </div>
    </AppContext.Provider>
  );
}

function Dock() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const me = useMe().data;
  const current = TABS.find((tab) => tab.path !== "/app" && pathname.startsWith(tab.path))?.key ?? "home";
  return (
    <nav className="mc-dock" aria-label={t("media:center.sections")}>
      {TABS.map((tab) => (
        <button
          key={tab.key}
          type="button"
          className="mc-dock__tab"
          aria-current={tab.key === current && !pathname.startsWith("/app/title") ? "page" : undefined}
          onClick={() => navigate(tab.path, { viewTransition: true })}
        >
          {tab.key === "me" && me?.has_avatar ? (
            <img className="mc-dock__face" src={`/api/v1/users/${me.id}/avatar`} alt="" />
          ) : (
            <Icon name={tab.icon} size={21} />
          )}
          <span>{t(`media:center.dock.${tab.key}`)}</span>
        </button>
      ))}
    </nav>
  );
}

function HomeView({
  scrolled,
  category,
  onCategory,
}: {
  scrolled: boolean;
  category: Category;
  onCategory: (category: Category) => void;
}) {
  const t = useT();
  const { open, peek } = useApp();
  const progress = useProgress().data;
  const choose = (card: MediaCard, from: HTMLElement) => open(card, from);
  return (
    <>
      <AppTop scrolled={scrolled}>
        <Chips
          label={t("media:center.sections")}
          value={category}
          onChange={onCategory}
          options={CATEGORIES.map((c) => ({
            value: c.key,
            label: c.key === "home" ? t("media:center.chip.all") : t(`media:center.tab.${c.key}`),
          }))}
        />
      </AppTop>
      <AppHero category={category} onOpen={choose} />
      <main className="mc-rows" key={category}>
        {ROWS[category].map((row) => (
          <RowView
            key={`${row.key}-${row.kind ?? ""}`}
            row={row}
            variant="app"
            onFocus={() => {}}
            onOpen={choose}
            onPeek={(card) => peek(card)}
            progress={progress}
          />
        ))}
      </main>
    </>
  );
}
