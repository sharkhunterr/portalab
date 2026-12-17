import { lazy, Suspense } from "react";
import { createBrowserRouter, type RouteObject, redirect } from "react-router";
import { ADMIN_PAGES, ADMIN_REDIRECTS } from "./adminRoutes";
import type { RouteHandle } from "./handle";
import { RouteErrorElement } from "./RouteBoundary";
import { LoadingPage } from "./StatusPages";

/**
 * Route table (spec 004 T002/T019): every page is lazy-loaded (one chunk per area) inside the persistent
 * shell. Handles carry breadcrumb labels and existence sensitivity; permissions stay a UI hint (the API
 * decides). Unknown paths render "not available".
 */
const Home = lazy(() => import("../../features/dashboard/DashboardPage"));
const Account = lazy(() => import("../../pages/AccountRoute"));
const Guide = lazy(() => import("../../features/onboarding/GuidePage"));
const Appearance = lazy(() => import("../../pages/AppearanceRoute"));
const Privacy = lazy(() => import("../../pages/PrivacyRoute"));
const Services = lazy(() => import("../../pages/ServicesRoute"));
const ServiceDetail = lazy(() => import("../../pages/ServiceDetailRoute"));
const ArrivalContinue = lazy(() => import("../../features/admin/arrival/ArrivalContinue")); // issue 249
const Incidents = lazy(() => import("../../features/support/incidents/IncidentsPage"));
const Statistics = lazy(() => import("../../features/statistics/StatisticsPage"));
const Wrapped = lazy(() => import("../../features/statistics/wrapped/WrappedStory"));
const Notifications = lazy(() => import("../../features/notifications/bell/OpenNotifications")); // issue 112
const NotificationSettings = lazy(
  () => import("../../features/notifications/preferences/NotificationPreferences"),
);
const MediaHome = lazy(() => import("../../features/media/home/MediaHome"));
// POC « Media Center »: the library as a TV screen or a phone app, over the whole window
const MediaCenter = lazy(() => import("../../features/mediacenter/MediaCenter"));
const MediaCatalog = lazy(() => import("../../features/media/catalog/CatalogPage"));
const MediaDetail = lazy(() => import("../../features/media/detail/DetailPage"));
const MediaPlayer = lazy(() => import("../../features/media/player/PlayerPage"));
const MediaReader = lazy(() => import("../../features/media/reader/ReaderPage"));
const RetroPlay = lazy(() => import("../../features/retro/RetroPage"));
const MediaRequests = lazy(() => import("../../features/media/requests/RequestsPage"));
const MediaDiscover = lazy(() => import("../../features/media/discover/DiscoverPage"));
const MediaDiscoverTitle = lazy(() => import("../../features/media/discover/DiscoverTitlePage"));
const MediaPerson = lazy(() => import("../../features/media/people/PersonPage"));
const MediaBook = lazy(() => import("../../features/media/book/BookSheetPage")); // issue 367: a book's sheet
const MediaGame = lazy(() => import("../../features/media/game/GameSheetPage")); // issue 368: a game's sheet
const MediaCollection = lazy(() => import("../../features/media/collections/CollectionPage")); // issue 361
const MediaInsights = lazy(() => import("../../features/media/insights/InsightsPage"));
const MediaFeed = lazy(() => import("../../features/media/feed/FeedPage")); // issue 299
const MediaTaste = lazy(() => import("../../features/media/taste/TastePage")); // issue 190
const MediaLive = lazy(() => import("../../features/media/live/LivePage")); // issue 553
const MediaLiveWatch = lazy(() =>
  import("../../features/media/live/LivePage").then((m) => ({ default: m.LiveWatchPage })),
);
// spec 033: « What are we watching? » — choosing together, by swiping
const WatchParties = lazy(() => import("../../features/media/watchparty/WatchPartiesPage"));
const WatchPartyNew = lazy(() => import("../../features/media/watchparty/CreateParty"));
const WatchParty = lazy(() => import("../../features/media/watchparty/PartyPage"));
const MediaAccounts = lazy(() => import("../../features/media/links/LinksSettings"));
const NewsPage = lazy(() => import("../../features/news/NewsPage"));
const Article = lazy(() => import("../../features/news/ArticlePage"));
const Edition = lazy(() =>
  import("../../features/news/editions/EditionsPage").then((m) => ({ default: m.EditionPage })),
);
const WikiHome = lazy(() => import("../../features/wiki/WikiHome"));
const WikiPage = lazy(() => import("../../features/wiki/PageView"));
const WikiEditor = lazy(() => import("../../features/wiki/PageEditor"));
const WikiHistory = lazy(() => import("../../features/wiki/History"));
const CalendarPage = lazy(() => import("../../features/calendar/CalendarPage"));
const MyTickets = lazy(() => import("../../features/support/tickets/MyTickets"));
const NewTicket = lazy(() => import("../../features/support/tickets/NewTicket"));
const TicketPage = lazy(() => import("../../features/support/tickets/TicketPage"));
const SupportQueue = lazy(() => import("../../features/support/staff/Queue"));
const FeedbackReview = lazy(() => import("../../features/support/feedback/ReviewQueue"));
const FeedbackPage = lazy(() => import("../../features/support/feedback/FeedbackPage"));
const Campaigns = lazy(() => import("../../features/campaigns/CampaignsPage"));
const Progression = lazy(() => import("../../features/gamification/progression/ProgressionPage"));
const Cards = lazy(() => import("../../features/cards/CollectionPage")); // issue 229
// issue 265: the games page — alone, the day's title, the parties, and its administration
const Games = lazy(() => import("../../features/games/GamesPage"));
const GameSolo = lazy(() => import("../../features/games/SoloPage"));
const GameCinemot = lazy(() => import("../../features/games/CinemotPage"));
const GameParties = lazy(() => import("../../features/games/PartyHomePage"));
const GameParty = lazy(() => import("../../features/games/PartyPage"));
// issue 363: the members' requests for titles no service asks for, and the team's queue
const Requests = lazy(() => import("../../features/requests/RequestsPage"));
const Household = lazy(() => import("../../features/household/HouseholdPage"));
const CardSet = lazy(() => import("../../features/cards/SetPage"));
const CardPerson = lazy(() => import("../../features/cards/PersonPage"));
const Community = lazy(() => import("../../features/community/CommunityPage"));
const Projects = lazy(() => import("../../features/marketplace/projects/ProjectsPage"));
const Project = lazy(() => import("../../features/marketplace/projects/ProjectRoute"));
const ProductRoute = lazy(() => import("../../features/marketplace/product/ProductRoute"));
const Owned = lazy(() => import("../../features/marketplace/owned/OwnedPage"));
const Reserve = lazy(() => import("../../features/marketplace/reserve/ReservePage"));
const Shop = lazy(() => import("../../features/marketplace/vitrine/VitrinePage")); // issue 244: the showcase is the shop
// admin reorganisation (trial): pages of their own for what was tucked in a tab or a dialog, a member's card
const PluginPage = lazy(() => import("../../features/plugins/pages/PageRenderer"));
const Search = lazy(() => import("../../features/search/SearchPage"));
const Language = lazy(() => import("../../features/settings/LanguageSettings"));
const SettingsLayout = lazy(() => import("../../features/settings/SettingsLayout"));
const SettingsHome = lazy(() =>
  import("../../features/settings/SettingsLayout").then((m) => ({ default: m.SettingsHome })),
);
const PlaySettings = lazy(() => import("../../features/settings/PlaySettings"));
const NotAvailable = lazy(() => import("../../pages/NotAvailablePage"));

const h = (handle: RouteHandle) => handle;

export function routes(shell: RouteObject["element"]): RouteObject[] {
  return [
    {
      // issue 249: the arrival wizard, signed in — a page of its own, never inside the portal's shell
      path: "/setup",
      errorElement: <RouteErrorElement />,
      element: (
        <Suspense fallback={<LoadingPage />}>
          <ArrivalContinue />
        </Suspense>
      ),
    },
    {
      path: "/",
      element: shell,
      errorElement: <RouteErrorElement />,
      handle: h({ crumb: "Home" }),
      children: [
        { index: true, element: <Home /> },
        {
          path: "tv/*", // issue 548: and its players (/tv/watch|read|game/<id>)
          element: <MediaCenter variant="tv" />,
          handle: h({ crumb: "TV", requiredPermission: "media.read" }),
        },
        {
          path: "app/*",
          element: <MediaCenter variant="app" />,
          handle: h({ crumb: "App", requiredPermission: "media.read" }),
        },
        {
          path: "incidents",
          handle: h({ crumb: "Incidents", requiredPermission: "incidents.read" }),
          children: [
            { index: true, element: <Incidents /> },
            {
              path: ":incidentId",
              element: <Incidents />,
              handle: h({ crumb: "Incident", existenceSensitive: true }),
            },
          ],
        },
        {
          // issue 299: « Mon fil » — what the library brings for what I follow
          path: "feed",
          element: <MediaFeed />,
          handle: h({ crumb: "My feed", requiredPermission: "media.read" }),
        },
        { path: "progression", element: <Progression />, handle: h({ crumb: "My progression" }) },
        { path: "cards", element: <Cards />, handle: h({ crumb: "My cards" }) },
        {
          path: "games",
          handle: h({ crumb: "Games", requiredPermission: "games.play" }),
          children: [
            { index: true, element: <Games /> },
            { path: "play/:game", element: <GameSolo />, handle: h({ crumb: "A game" }) },
            { path: "cinemot", element: <GameCinemot />, handle: h({ crumb: "The day's title" }) },
            // issue 310: the quests — reading, playing, asking — among the games
            {
              path: "quests",
              element: <Community view="quests" />,
              handle: h({ crumb: "Quests", requiredPermission: "community.read" }),
            },
            { path: "party", element: <GameParties />, handle: h({ crumb: "Play together" }) },
            { path: "party/:code", element: <GameParty />, handle: h({ crumb: "A party" }) },
          ],
        },
        {
          path: "requests",
          element: <Requests />,
          handle: h({ crumb: "Ask the team", requiredPermission: "requests.ask" }),
        },
        { path: "cards/sets/:key", element: <CardSet />, handle: h({ crumb: "A card set" }) },
        { path: "cards/people", element: <CardPerson />, handle: h({ crumb: "A person's cards" }) },
        {
          path: "plugins/:pluginKey/:pageKey",
          element: <PluginPage />,
          handle: h({ existenceSensitive: true }), // 030: named by its navigation entry (Breadcrumbs)
        },
        {
          path: "marketplace",
          handle: h({ crumb: "Marketplace", requiredPermission: "marketplace.read" }),
          children: [
            { index: true, element: <Shop /> },
            { path: "owned", element: <Owned />, handle: h({ crumb: "My products" }) },
            { path: "reserve", element: <Reserve />, handle: h({ crumb: "My reserve" }) },
            // issue 244: the trial's address, kept for the links already shared
            {
              path: "vitrine",
              loader: ({ request }) => redirect(`/marketplace${new URL(request.url).search}`),
            },
            {
              path: "products/:key",
              element: <ProductRoute />,
              handle: h({ crumb: "Product", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "projects",
          handle: h({ crumb: "Projects", requiredPermission: "marketplace.read" }),
          children: [
            { index: true, element: <Projects /> },
            {
              path: ":projectId",
              element: <Project />,
              handle: h({ crumb: "Project", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "community",
          handle: h({ crumb: "Community", requiredPermission: "community.read" }),
          children: [
            { index: true, element: <Community view="discover" /> },
            { path: "members", element: <Community view="members" />, handle: h({ crumb: "Members" }) },
            {
              path: "members/:memberId",
              element: <Community view="profile" />,
              handle: h({ crumb: "Member", existenceSensitive: true }),
            },
            { path: "feed", element: <Community view="feed" />, handle: h({ crumb: "Activity" }) },
            {
              path: "leaderboards",
              element: <Community view="leaderboards" />,
              handle: h({ crumb: "Leaderboards" }),
            },
            {
              path: "achievements",
              element: <Community view="achievements" />,
              handle: h({ crumb: "Achievements" }),
            },
            // issue 310: the quests moved to the games; the links already shared still lead there
            { path: "quests", loader: () => redirect("/games/quests") },
            { path: "events", element: <Community view="events" />, handle: h({ crumb: "Events" }) },
            { path: "proposals", element: <Community view="proposals" />, handle: h({ crumb: "Proposals" }) },
            {
              path: "proposals/:proposalId",
              element: <Community view="proposal" />,
              handle: h({ crumb: "Proposal", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "campaigns",
          handle: h({ crumb: "Campaigns", requiredPermission: "campaigns.read" }),
          children: [
            { index: true, element: <Campaigns /> },
            { path: ":key", element: <Campaigns />, handle: h({ crumb: (params) => params.key ?? "" }) },
          ],
        },
        {
          path: "statistics",
          handle: h({ crumb: "Statistics", requiredPermission: "statistics.read" }),
          children: [
            { index: true, element: <Statistics /> },
            { path: "me", element: <Statistics mine />, handle: h({ crumb: "Mine" }) },
            { path: "wrapped", element: <Wrapped />, handle: h({ crumb: "Recap" }) },
            {
              path: "wrapped/:snapshotId",
              element: <Wrapped />,
              handle: h({ crumb: "Recap", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "media",
          handle: h({ crumb: "Media", requiredPermission: "media.read" }),
          children: [
            { index: true, element: <MediaHome /> },
            { path: "browse", element: <MediaCatalog />, handle: h({ crumb: "Catalog" }) },
            { path: "book", element: <MediaBook />, handle: h({ crumb: "A book" }) },
            { path: "game", element: <MediaGame />, handle: h({ crumb: "A game" }) },
            {
              path: "requests",
              element: <MediaRequests />,
              handle: h({ crumb: "My requests", requiredPermission: "media.request" }),
            },
            {
              // issue 298: my requests in figures, among the statistics
              path: "requests/stats",
              element: <MediaRequests stats />,
              handle: h({ crumb: "Statistics", requiredPermission: "media.request" }),
            },
            { path: "insights", element: <MediaInsights />, handle: h({ crumb: "Statistics" }) },
            { path: "taste", element: <MediaTaste />, handle: h({ crumb: "My taste" }) },
            // issue 553: the media server's live TV channels, and one over the whole screen
            {
              path: "live",
              element: <MediaLive />,
              handle: h({ crumb: "TV guide", requiredPermission: "media.play" }),
            },
            {
              path: "live/:channel",
              element: <MediaLiveWatch />,
              handle: h({ crumb: "TV guide", requiredPermission: "media.play" }),
            },
            {
              path: "watch-parties",
              element: <WatchParties />,
              handle: h({ crumb: "What are we watching?", requiredPermission: "media.watchparty.use" }),
            },
            {
              path: "watch-parties/new",
              element: <WatchPartyNew />,
              handle: h({ crumb: "New", requiredPermission: "media.watchparty.use" }),
            },
            {
              path: "watch-parties/:partyId",
              element: <WatchParty />,
              handle: h({
                crumb: "A watch party",
                requiredPermission: "media.watchparty.use",
                existenceSensitive: true,
              }),
            },
            {
              // #4: asking for a film or a series — the search and shelves, then a title's page
              path: "discover",
              element: <MediaDiscover />,
              handle: h({ crumb: "Ask for a title", requiredPermission: "media.request" }),
            },
            {
              path: "discover/:kind/:tmdb",
              element: <MediaDiscoverTitle />,
              handle: h({ crumb: "Ask for a title", requiredPermission: "media.request" }),
            },
            {
              // #92: an actor's, a director's, an author's, a narrator's page
              path: "people/:name",
              element: <MediaPerson />,
              handle: h({ crumb: "Person" }),
            },
            {
              // issue 361: a saga's, a series', a franchise's page
              path: "collection",
              element: <MediaCollection />,
              handle: h({ crumb: "Collection" }),
            },
            {
              path: ":objectId",
              element: <MediaDetail />,
              handle: h({ crumb: "Media", existenceSensitive: true }),
            },
            {
              // 027 (#2): the portal's own player, over the whole window
              path: ":objectId/watch",
              element: <MediaPlayer />,
              handle: h({ crumb: "Watch", requiredPermission: "media.play", existenceSensitive: true }),
            },
            {
              // #21: the book reader, over the whole window (a page of its own, entered by a full load)
              path: ":objectId/read",
              element: <MediaReader />,
              handle: h({ crumb: "Read", requiredPermission: "media.play", existenceSensitive: true }),
            },
            {
              // 419: a library's game in its emulator, over the whole window (a page of its own, full load)
              path: ":objectId/play",
              element: <RetroPlay />,
              handle: h({ crumb: "Play", requiredPermission: "retro.play", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "news",
          handle: h({ crumb: "News", requiredPermission: "news.read" }),
          children: [
            { index: true, element: <NewsPage /> },
            // issue 335: no list of letters of its own — a letter published in the portal is a news
            { path: "editions", loader: () => redirect("/news") },
            {
              path: "editions/:editionId",
              element: <Edition />,
              handle: h({ crumb: "Newsletter", existenceSensitive: true }),
            },
            {
              path: ":slug",
              element: <Article />,
              handle: h({ crumb: "Article", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "wiki",
          handle: h({ crumb: "Wiki", requiredPermission: "wiki.read" }),
          children: [
            { index: true, element: <WikiHome /> },
            {
              path: "new",
              element: <WikiEditor />,
              handle: h({ crumb: "New page", requiredPermission: "wiki.edit" }),
            },
            { path: ":slug", element: <WikiPage />, handle: h({ crumb: "Page", existenceSensitive: true }) },
            {
              path: ":slug/edit",
              element: <WikiEditor />,
              handle: h({ crumb: "Edit", existenceSensitive: true }),
            },
            {
              path: ":slug/history",
              element: <WikiHistory />,
              handle: h({ crumb: "History", existenceSensitive: true }),
            },
          ],
        },
        {
          path: "calendar",
          element: <CalendarPage />,
          handle: h({ crumb: "Calendar", requiredPermission: "calendar.read" }),
        },
        {
          path: "support",
          handle: h({ crumb: "Support", requiredPermission: "tickets.create" }),
          children: [
            { index: true, element: <MyTickets /> },
            { path: "new", element: <NewTicket />, handle: h({ crumb: "New ticket" }) },
            {
              path: "tickets/:ticketId",
              element: <TicketPage />,
              handle: h({ crumb: "Ticket", existenceSensitive: true }),
            },
            {
              path: "queue",
              element: <SupportQueue />,
              handle: h({ crumb: "Queue", requiredPermission: "tickets.manage" }),
            },
            {
              // the team's page of a ticket, inside the administration's support hub
              path: "queue/:ticketId",
              element: <TicketPage team />,
              handle: h({ crumb: "Ticket", requiredPermission: "tickets.manage", existenceSensitive: true }),
            },
            {
              path: "feedback",
              element: <FeedbackReview />,
              handle: h({ crumb: "Feedback", requiredPermission: "feedback.read" }),
            },
          ],
        },
        {
          path: "feedback",
          element: <FeedbackPage />,
          handle: h({ crumb: "Feedback", requiredPermission: "feedback.submit" }),
        },
        {
          path: "search",
          element: <Search />,
          handle: h({ crumb: "Search", requiredPermission: "search.use" }),
        },
        { path: "notifications", element: <Notifications />, handle: h({ crumb: "Notifications" }) },
        { path: "guide", element: <Guide />, handle: h({ crumb: "Guided tours" }) },
        { path: "household", element: <Household />, handle: h({ crumb: "My household" }) }, // 032
        // issue 428: the household's hub — its dashboard, its profiles, its requests
        {
          path: "household/profiles",
          element: <Household view="profiles" />,
          handle: h({ crumb: "Profiles" }),
        },
        {
          path: "household/schedule", // issue 436: the profiles' screen time as a calendar, the time left
          element: <Household view="schedule" />,
          handle: h({ crumb: "Schedule" }),
        },
        {
          path: "household/requests",
          element: <Household view="requests" />,
          handle: h({ crumb: "Requests" }),
        },
        // issue 14: « My settings » — every page a member sets things in, around one list and one search
        {
          element: <SettingsLayout />,
          children: [
            { path: "settings", element: <SettingsHome />, handle: h({ crumb: "My settings" }) },
            { path: "account", element: <Account />, handle: h({ crumb: "Account" }) },
            { path: "settings/appearance", element: <Appearance />, handle: h({ crumb: "Appearance" }) },
            {
              path: "settings/language",
              element: <Language />,
              handle: h({ crumb: "Language & region" }),
            },
            {
              path: "settings/notifications",
              element: <NotificationSettings />,
              handle: h({ crumb: "Notification preferences" }),
            },
            {
              path: "settings/media-accounts",
              element: <MediaAccounts />,
              handle: h({ crumb: "Media accounts" }),
            },
            { path: "settings/play", element: <PlaySettings />, handle: h({ crumb: "Play" }) },
            { path: "privacy", element: <Privacy />, handle: h({ crumb: "Privacy" }) },
          ],
        },
        {
          path: "services",
          handle: h({ crumb: "Services", requiredPermission: "services.read" }),
          children: [
            { index: true, element: <Services /> },
            {
              path: ":serviceId",
              element: <ServiceDetail />,
              handle: h({ crumb: (params) => `Service ${params.serviceId ?? ""}`, existenceSensitive: true }),
            },
          ],
        },
        {
          path: "admin",
          handle: h({ crumb: "Administration" }),
          children: [
            ...ADMIN_PAGES,
            ...Object.entries(ADMIN_REDIRECTS).map(([path, to]) => ({ path, loader: () => redirect(to) })),
          ],
        },
        { path: "*", element: <NotAvailable /> },
      ],
    },
  ];
}

export function createRouter(shell: RouteObject["element"]) {
  return createBrowserRouter(routes(shell));
}
