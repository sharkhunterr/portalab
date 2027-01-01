import { useQueryClient } from "@tanstack/react-query";
import {
  type CSSProperties,
  Fragment,
  type TouchEvent,
  type UIEvent,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Navigate, Route, Routes, useLocation, useNavigate, useNavigationType } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import type { MediaCard } from "../../media/api";
import { useDevicesWaiting } from "../../media/connections/api";
import { useListen } from "../../media/listen/store";
import { useRadioPlayback } from "../../media/radio/store";
import { RowView, rowsOf, Sheet, useCategories } from "../shared";
import { AccountsScreen } from "./accounts";
import { AdminScreen, useHubs } from "./admin";
import { CardSetView, CardsView } from "./cards";
import { ChartView } from "./charts";
import {
  CommunityView,
  EventsView,
  LeaderboardsView,
  MembersView,
  MemberView,
  ProposalsView,
  ProposalView,
} from "./community";
import {
  AgendaView,
  ArticleView,
  CampaignsView,
  CampaignView,
  NewsView,
  WikiPageView,
  WikiView,
} from "./content";
import { DiscoverView } from "./DiscoverView";
import { DiscoverTitleView } from "./discoverTitle";
import { FeedView } from "./feed";
import { GameScreen, GamesView } from "./games";
import { AppHero, AppTop } from "./home";
import { HouseholdView } from "./household";
import {
  FamilyScreen,
  ProfileActivityScreen,
  ProfileEditScreen,
  ProfileScreen,
  ProfilesScreen,
  RequestsScreen,
  ScheduleScreen,
} from "./householdScreens";
import { NotificationsView } from "./inbox";
import { DockAssistant } from "./journey";
import { KindFilters, KindPicking, useTicked } from "./kindFilters";
import { useAllowed } from "./kit";
import { LibraryView } from "./LibraryView";
import { GuideView, LiveRow } from "./live";
import { MediaTabs, RequestsView } from "./mediaTabs";
import { MoodFinder } from "./mood";
import { TasteRail } from "./myLists";
import { ProfileView } from "./ProfileView";
import { PersonScreen } from "./person";
import { AchievementsView, PlayView, QuestsView } from "./play";
import { FullPlayer, NowPlaying, PLAYING, RadioCard } from "./players";
import { ProfileSheetHost } from "./profiles";
import { ProgressionView } from "./progression";
import { ReserveView } from "./reserve";
import { SearchView } from "./SearchView";
import { StatsView } from "./StatsView";
import { SettingsScreen } from "./settings";
import { OwnedView, ProductView, ProjectsView, ProjectView, ShopView } from "./shop";
import {
  FeedbackDetailView,
  FeedbackView,
  IncidentsView,
  IncidentView,
  NewTicketView,
  SupportView,
  TicketView,
} from "./support";
import { TitlePage } from "./TitlePage";
import { TodayView } from "./today";
import { type AppActions, AppContext, useApp, useOpenTitle, useProgress } from "./ui";
import "./app.css";
import "./me.css";
import "./kit.css";
import "./mood.css";

/**
 * The phone app (issue 548) — the portal for its members, as an app: its tabs — today (what is new for me), the
 * media (the shelves, discover, the library, my requests), the community (news, agenda, events, proposals,
 * leaderboards, members, projects), play (quests, achievements, progression, cards, games, the shop), me (my
 * profile, settings, statistics, household, help) and, for the members who hold some of it, the administration — the bell, the search and the portal's heart in every top
 * bar. Each screen is its own address under ``/app`` (the phone's back button goes back, a link opens the same
 * screen) and finds its scroll again when one comes back to it; a pull from the top refreshes what it shows.
 * A tab or a part of one shows only when the member's menu (made by the server) holds it.
 */
interface Tab {
  key: string;
  path: string;
  icon: string;
  /** the screens under this tab (its own included) */
  owns: string[];
  /** the menu entries that make it worth showing (any one) */
  needs?: string[];
  /** shown only to the members who hold some of the administration (issue 640) */
  admin?: boolean;
}
/**
 * Issue 659: « Today », the app's first screen, is turned off — the media tab is the app's home. Its code is
 * kept: ``true`` brings it back (its tab, its address).
 */
const TODAY = false;

const TABS: Tab[] = [
  ...(TODAY ? [{ key: "home", path: "/app", icon: "home", owns: ["/app/notifications"] }] : []),
  {
    key: "media",
    path: "/app/media",
    icon: "film",
    owns: [
      ...(TODAY ? [] : ["/app/notifications"]),
      "/app/media",
      "/app/live",
      "/app/discover",
      "/app/library",
      "/app/requests",
      "/app/title",
      "/app/search",
      "/app/person",
    ],
  },
  {
    key: "community",
    path: "/app/community",
    icon: "users",
    owns: ["/app/community", "/app/news", "/app/agenda", "/app/campaigns"],
    needs: [
      "community.page",
      "community.members",
      "community.events",
      "community.proposals",
      "community.leaderboards",
      "news.page",
      "calendar.page",
      "campaigns.list",
    ],
  },
  {
    key: "play",
    path: "/app/play",
    icon: "gamepad",
    owns: ["/app/play", "/app/shop", "/app/projects"],
    needs: [
      "games.page",
      "community.quests",
      "community.achievements",
      "gamification.progression",
      "cards.collection",
      "marketplace.catalog",
      "marketplace.projects",
    ],
  },
  {
    key: "me",
    path: "/app/me",
    icon: "user",
    owns: [
      "/app/me",
      "/app/feed",
      "/app/shop/reserve", // reached from « Me »
      "/app/shop/owned",
      "/app/support",
      "/app/feedback",
      "/app/incidents",
      "/app/wiki",
      "/app/household",
    ],
  },
  { key: "admin", path: "/app/admin", icon: "shield", owns: ["/app/admin"], admin: true },
];

export function AppShell() {
  const root = useRef<HTMLDivElement>(null);
  const location = useLocation();
  const navigation = useNavigationType();
  const [scrolled, setScrolled] = useState(false);
  const [peek, setPeek] = useState<MediaCard | null>(null);
  const scrolls = useRef(new Map<string, number>());
  const openTitle = useOpenTitle();
  const actions = useMemo<AppActions>(
    () => ({ open: (card, from) => openTitle(card, from), peek: (card) => setPeek(card) }),
    [openTitle],
  );
  const pull = usePullToRefresh(root);

  // a page found again (back) where it was left; a new one from its top
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const key = location.pathname + location.search;
    const saved = navigation === "POP" ? (scrolls.current.get(key) ?? 0) : 0;
    el.scrollTo?.({ top: saved });
    // its rows come from the cache a frame later: once more when they are there
    const frame = requestAnimationFrame(() => el.scrollTo?.({ top: saved }));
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

  const s = { scrolled };
  const book = useListen().objectId;
  const radio = useRadioPlayback().open;
  const listening = Boolean(book) || radio;
  // a film, a book or a game: over the whole screen, without the tabs
  if (PLAYING.test(location.pathname))
    return <FullPlayer watching={/^\/app\/(watch|live)\//.test(location.pathname)} />;
  return (
    <AppContext.Provider value={actions}>
      <KindPicking>
        <div
          ref={root}
          className="mc"
          data-variant="app"
          data-listening={listening || undefined}
          onScroll={onScroll}
          onTouchStart={pull.start}
          onTouchMove={pull.move}
          onTouchEnd={pull.end}
        >
          {pull.indicator}
          <Routes>
            <Route index element={TODAY ? <TodayView {...s} /> : <Navigate to="/app/media" replace />} />
            <Route path="media" element={<MediaHome scrolled={scrolled} />} />
            <Route path="discover" element={<DiscoverView {...s} />} />
            <Route path="discover/:chart" element={<ChartView {...s} />} />
            <Route path="discover/:kind/:tmdb" element={<DiscoverTitleView {...s} />} />
            <Route path="live" element={<GuideView {...s} />} />
            <Route path="library" element={<LibraryView {...s} />} />
            <Route path="requests" element={<RequestsView {...s} />} />
            <Route path="feed" element={<FeedView {...s} />} />
            <Route path="search" element={<SearchView {...s} />} />
            <Route path="title/:id" element={<TitlePage {...s} />} />
            <Route path="person/:name" element={<PersonScreen {...s} />} />
            <Route path="notifications" element={<NotificationsView {...s} />} />
            <Route path="news" element={<NewsView {...s} />} />
            <Route path="news/:slug" element={<ArticleView {...s} />} />
            <Route path="agenda" element={<AgendaView {...s} />} />
            <Route path="campaigns" element={<CampaignsView {...s} />} />
            <Route path="campaigns/:key" element={<CampaignView {...s} />} />
            <Route path="wiki" element={<WikiView {...s} />} />
            <Route path="wiki/:slug" element={<WikiPageView {...s} />} />
            <Route path="support" element={<SupportView {...s} />} />
            <Route path="support/new" element={<NewTicketView {...s} />} />
            <Route path="support/:id" element={<TicketView {...s} />} />
            <Route path="feedback" element={<FeedbackView {...s} />} />
            <Route path="feedback/:id" element={<FeedbackDetailView {...s} />} />
            <Route path="incidents" element={<IncidentsView {...s} />} />
            <Route path="incidents/:id" element={<IncidentView {...s} />} />
            <Route path="household" element={<HouseholdView {...s} />} />
            <Route path="household/profiles" element={<ProfilesScreen {...s} />} />
            <Route path="household/profile/new" element={<ProfileEditScreen {...s} />} />
            <Route path="household/profile/:id" element={<ProfileScreen {...s} />} />
            <Route path="household/profile/:id/edit/:subject" element={<ProfileEditScreen {...s} />} />
            <Route path="household/profile/:id/activity" element={<ProfileActivityScreen {...s} />} />
            <Route path="household/schedule" element={<ScheduleScreen {...s} />} />
            <Route path="household/requests" element={<RequestsScreen {...s} />} />
            <Route path="household/family" element={<FamilyScreen {...s} />} />
            <Route path="household/*" element={<Navigate to="/app/household" replace />} />
            <Route path="community" element={<CommunityView {...s} />} />
            <Route path="community/members" element={<MembersView {...s} />} />
            <Route path="community/members/:id" element={<MemberView {...s} />} />
            <Route path="community/leaderboards" element={<LeaderboardsView {...s} />} />
            <Route path="community/events" element={<EventsView {...s} />} />
            <Route path="community/proposals" element={<ProposalsView {...s} />} />
            <Route path="community/proposals/:id" element={<ProposalView {...s} />} />
            <Route path="play" element={<PlayView {...s} />} />
            <Route path="play/quests" element={<QuestsView {...s} />} />
            <Route path="play/achievements" element={<AchievementsView {...s} />} />
            <Route path="play/progression" element={<ProgressionView {...s} />} />
            <Route path="play/cards" element={<CardsView {...s} />} />
            <Route path="play/cards/sets/:key" element={<CardSetView {...s} />} />
            <Route path="play/games" element={<GamesView {...s} />} />
            <Route path="play/games/*" element={<GameScreen {...s} />} />
            <Route path="shop" element={<ShopView {...s} />} />
            <Route path="shop/owned" element={<OwnedView {...s} />} />
            <Route path="shop/reserve" element={<ReserveView {...s} />} />
            <Route path="shop/product/:key" element={<ProductView {...s} />} />
            <Route path="projects" element={<ProjectsView {...s} />} />
            <Route path="projects/:id" element={<ProjectView {...s} />} />
            <Route path="me" element={<ProfileView {...s} />} />
            {/* issue 640: the administration, inside the app */}
            <Route path="admin/*" element={<AdminScreen {...s} />} />
            <Route path="me/stats" element={<StatsView {...s} />} />
            <Route path="me/settings/media-accounts" element={<AccountsScreen {...s} />} />
            <Route path="me/settings/*" element={<SettingsScreen {...s} />} />
            <Route path="*" element={<Navigate to="/app" replace />} />
          </Routes>
          <NowPlaying />
          <Dock />
          {peek ? <Sheet card={peek} onClose={() => setPeek(null)} /> : null}
          <ProfileSheetHost />
        </div>
      </KindPicking>
    </AppContext.Provider>
  );
}

/** Which tab a screen belongs to: the one owning the longest prefix of its address. */
export function tabOf(pathname: string): string {
  let best = TODAY ? "home" : "media";
  let length = 0;
  for (const tab of TABS)
    for (const prefix of tab.owns)
      if ((pathname === prefix || pathname.startsWith(`${prefix}/`)) && prefix.length > length) {
        best = tab.key;
        length = prefix.length;
      }
  return best;
}

function Dock() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const allowed = useAllowed();
  const me = useMe().data;
  const waiting = useDevicesWaiting(); // issue 682: a new device to recognise
  const current = tabOf(pathname);
  const playing = allowed("games.page") || allowed("community.quests");
  const administers = useHubs().length > 0;
  const tabs = TABS.filter((tab) => (tab.admin ? administers : !tab.needs || tab.needs.some(allowed)));
  return (
    <nav className="mc-dock" aria-label={t("media:center.sections")}>
      {tabs.map((tab) => {
        const shop = tab.key === "play" && !playing;
        return (
          <button
            key={tab.key}
            type="button"
            className="mc-dock__tab"
            aria-current={tab.key === current ? "page" : undefined}
            onClick={() => {
              // the tab one is on: back to its top screen
              navigate(tab.path, { viewTransition: true });
            }}
          >
            {tab.key === "me" && me?.has_avatar ? (
              <img className="mc-dock__face" src={`/api/v1/users/${me.id}/avatar`} alt="" />
            ) : (
              <Icon name={shop ? "shop" : tab.icon} size={21} />
            )}
            <span>{t(`media:center.dock.${shop ? "shop" : tab.key}`)}</span>
            {tab.key === "me" && waiting ? (
              <i className="mc-dock__dot">
                <span className="mc-sr">{t("media:connections.device.waiting", { count: waiting })}</span>
              </i>
            ) : null}
          </button>
        );
      })}
      <DockAssistant />
    </nav>
  );
}

/** A finger pulling the screen down from its very top refreshes what it shows. */
function usePullToRefresh(root: React.RefObject<HTMLDivElement | null>) {
  const client = useQueryClient();
  const from = useRef<number | null>(null);
  const [distance, setDistance] = useState(0);
  const [busy, setBusy] = useState(false);
  const THRESHOLD = 72;
  const start = (event: TouchEvent) => {
    const el = root.current;
    const target = event.target as HTMLElement;
    if (!el || el.scrollTop > 0 || busy || target.closest(".mc-sheet, .mc-row__track, .mc-carousel")) return;
    from.current = event.touches[0]?.clientY ?? null;
  };
  const move = (event: TouchEvent) => {
    if (from.current === null) return;
    const y = (event.touches[0]?.clientY ?? 0) - from.current;
    if (y <= 0 || (root.current?.scrollTop ?? 0) > 0) {
      setDistance(0);
      return;
    }
    setDistance(Math.min(110, y * 0.5));
  };
  const end = () => {
    if (from.current === null) return;
    from.current = null;
    if (distance >= THRESHOLD * 0.75) {
      setBusy(true);
      setDistance(56);
      void client.invalidateQueries({ type: "active" }).finally(() => {
        setBusy(false);
        setDistance(0);
      });
    } else setDistance(0);
  };
  const indicator =
    distance > 0 || busy ? (
      <div
        className="mc-pull"
        data-busy={busy || undefined}
        aria-hidden="true"
        style={{ "--pull": `${distance}px`, "--pull-o": Math.min(1, distance / 56) } as CSSProperties}
      >
        <span>
          <Icon name="sync" size={20} />
        </span>
      </div>
    ) : null;
  return { start, move, end, indicator };
}

/** The media tab's own screen — the app's home (issue 659): the newest titles as a banner, the shelves, the kinds
 *  as filters one ticks (several at once), led by the button that sets them up. */
function MediaHome({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { open, peek } = useApp();
  const progress = useProgress().data;
  const { kinds, whole, kind } = useTicked();
  const every = useCategories()
    .map((c) => c.key as string)
    .filter((k) => k !== "home");
  const choose = (card: MediaCard, from: HTMLElement) => open(card, from);
  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.media")}>
        <MediaTabs />
        <KindFilters />
      </AppTop>
      <AppHero kind={kind} onOpen={choose} />
      {/* issue 647: « Une envie ? » — a wish in a sentence, up to five titles the assistant picks */}
      <MoodFinder />
      <main className="mc-rows" key={kind ?? "all"}>
        {rowsOf(kinds, every).map((row, index) => (
          <Fragment key={`${row.key}-${row.kind ?? ""}`}>
            <RowView
              row={row}
              variant="app"
              onFocus={() => {}}
              onOpen={choose}
              onPeek={(card) => peek(card)}
              progress={progress}
            />
            {/* issue 663: the live TV and the radio under where I stopped, whichever kinds are ticked */}
            {index === 0 ? (
              <>
                <LiveRow variant="app" />
                <RadioCard />
              </>
            ) : null}
            {/* my own lists of the kinds ticked, after what is new */}
            {index === 1 ? (
              <>
                <TasteRail
                  verdict="later"
                  title={t("media:center.discover.later")}
                  kinds={whole ? undefined : kinds}
                />
                <TasteRail
                  verdict="like"
                  title={t("media:center.me.liked")}
                  kinds={whole ? undefined : kinds}
                />
              </>
            ) : null}
          </Fragment>
        ))}
      </main>
    </>
  );
}
