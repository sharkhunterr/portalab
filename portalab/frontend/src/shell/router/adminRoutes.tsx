import { type ComponentType, lazy as page } from "react";
import type { RouteObject } from "react-router";
import { adminTexts } from "../../i18n/bundled";
import type { RouteHandle } from "./handle";

/** An administration page, with the administration's texts. */
// biome-ignore lint/suspicious/noExplicitAny: as ``lazy`` itself, whatever the page's props
const lazy = <T extends ComponentType<any>>(load: () => Promise<{ default: T }>) =>
  page(async () => (await Promise.all([load(), adminTexts()]))[0]);

/**
 * The administration's pages (issue 640): one table for the portal's /admin and the phone app's /app/admin, so a
 * page added here shows in both. Paths are relative to « admin ».
 */
const ControlCenter = lazy(() => import("../../pages/admin/ControlCenterRoute"));
const Board = lazy(() => import("../../features/admin/board/BoardPage")); // issue 671
const Configuration = lazy(() => import("../../pages/admin/ConfigurationRoute"));
const ServicesAdmin = lazy(() => import("../../pages/admin/ServicesAdminRoute"));
const Roles = lazy(() => import("../../pages/admin/RolesRoute"));
const PrivacyAdmin = lazy(() => import("../../pages/admin/PrivacyAdminRoute"));
const TermsAdmin = lazy(() => import("../../features/terms/TermsAdmin"));
const Audit = lazy(() => import("../../pages/admin/AuditRoute"));
const Events = lazy(() => import("../../pages/admin/EventsRoute"));
const Observability = lazy(() => import("../../pages/admin/ObservabilityRoute"));
const Logs = lazy(() => import("../../pages/admin/LogsRoute"));
const RuntimeAdmin = lazy(() => import("../../features/admin/observability/RuntimeAdmin"));
const Site = lazy(() => import("../../pages/admin/SiteRoute")); // issue 159
const SetupAssistant = lazy(() => import("../../features/admin/setup/SetupAssistant"));
const BackupsAdmin = lazy(() => import("../../features/admin/backup/BackupsAdmin"));
const SystemVersion = lazy(() => import("../../features/admin/backup/SystemVersion"));
const IncidentConsole = lazy(() => import("../../features/support/incidents/IncidentConsole"));
const StatisticsAdmin = lazy(() => import("../../features/statistics/admin/DefinitionsAdmin"));
const MediaAdmin = lazy(() => import("../../features/media/admin/MatchingScreen"));
const MediaOverviewAdmin = lazy(() => import("../../features/admin/media/MediaOverviewAdmin"));
const MediaQuotasAdmin = lazy(() => import("../../features/admin/media/RequestQuotasAdmin"));
const MediaRequestsAdmin = lazy(() => import("../../features/admin/media/RequestsAdmin"));
const NewsAdmin = lazy(() => import("../../features/news/NewsAdmin"));
const DashboardAdmin = lazy(() => import("../../features/dashboard/admin/DashboardAdmin"));
const SupportDefinitions = lazy(() => import("../../features/support/admin/Definitions"));
const AiAdmin = lazy(() => import("../../features/ai/admin/AiAdminPage"));
const Automations = lazy(() => import("../../features/automations/AutomationsPage"));
const CampaignConsole = lazy(() => import("../../features/campaigns/console/CampaignConsole"));
const GamificationAdmin = lazy(() => import("../../features/gamification/admin/GamificationAdmin"));
const GamesAdmin = lazy(() => import("../../features/games/AdminGames"));
const ModerationQueue = lazy(() => import("../../features/community/projects/ModerationQueue"));
const ProjectConsole = lazy(() => import("../../features/marketplace/admin/ProjectConsole"));
const MarketplaceAdmin = lazy(() => import("../../features/marketplace/admin/MarketplaceAdmin"));
const ThemeStudio = lazy(() => import("../../features/appearance/studio/ThemeStudio"));
const ChartGallery = lazy(() => import("../../features/appearance/charts/ChartGallery")); // issue 117
const MembersAdmin = lazy(() => import("../../features/admin/members/MembersAdmin"));
const AnnouncementsAdmin = lazy(() => import("../../features/admin/communication/AnnouncementsAdmin"));
const MaintenanceAdmin = lazy(() => import("../../features/admin/communication/MaintenanceAdmin"));
const NewslettersAdmin = lazy(() => import("../../features/admin/communication/NewslettersAdmin"));
const BannersAdmin = lazy(() => import("../../features/admin/communication/BannersAdmin"));
const AlertRulesPage = lazy(() => import("../../features/admin/services/AlertRulesPage"));
const AbuseAdmin = lazy(() => import("../../features/gamification/admin/AbuseAdmin"));
const MemberCard = lazy(() => import("../../features/admin/members/MemberCard"));
const WikiAdmin = lazy(() => import("../../features/wiki/WikiAdmin"));
const PluginsAdmin = lazy(() => import("../../features/plugins/manager/PluginsAdmin"));
const VisualsAdmin = lazy(() => import("../../features/visuals/VisualsAdmin")); // 028
const VersionWorkflow = lazy(() => import("../../features/visuals/VersionWorkflow")); // 028
const WidgetPacksAdmin = lazy(() => import("../../features/visuals/WidgetPacksAdmin")); // 028
const SecurityBlocks = lazy(() => import("../../features/security/SecurityBlocks")); // issue 1 (POC)
const ModulesAdmin = lazy(() => import("../../features/plugins/manager/ModulesAdmin"));

const h = (handle: RouteHandle) => handle;

export const ADMIN_PAGES: RouteObject[] = [
  { index: true, element: <ControlCenter /> },
  { path: "board", element: <Board />, handle: h({ crumb: "Admin dashboard" }) }, // issue 671
  { path: "setup", element: <SetupAssistant />, handle: h({ crumb: "Setup assistant" }) }, // issue 6
  { path: "backups", element: <BackupsAdmin />, handle: h({ crumb: "Backups" }) }, // issue 247
  { path: "version", element: <SystemVersion />, handle: h({ crumb: "Version" }) }, // issue 247
  {
    path: "statistics",
    element: <StatisticsAdmin />,
    handle: h({ crumb: "Statistic definitions" }),
  },
  { path: "support", element: <SupportDefinitions />, handle: h({ crumb: "Support settings" }) },
  { path: "ai", element: <AiAdmin />, handle: h({ crumb: "Assistant" }) },
  // issue 176: the assistant's hub — its model, its identity, its tools
  ...(["model", "identity", "tools", "shop"] as const).map((view) => ({
    path: `ai/${view}`,
    element: <AiAdmin view={view} />,
    handle: h({ crumb: "Assistant" }),
  })),
  { path: "gamification", element: <GamificationAdmin />, handle: h({ crumb: "Gamification" }) },
  { path: "games", element: <GamesAdmin />, handle: h({ crumb: "Games" }) },
  { path: "campaigns", element: <CampaignConsole />, handle: h({ crumb: "Campaigns" }) },
  { path: "automations", element: <Automations />, handle: h({ crumb: "Automations" }) },
  { path: "projects", element: <ProjectConsole />, handle: h({ crumb: "Projects" }) },
  { path: "marketplace", element: <MarketplaceAdmin />, handle: h({ crumb: "Marketplace" }) },
  // #98: the shop's console, one page each in the Shop hub
  ...["members", "requests", "catalog", "boosters"].map((view) => ({
    path: `marketplace/${view}`,
    element: <MarketplaceAdmin />,
    handle: h({ crumb: "Marketplace" }),
  })),
  { path: "themes", element: <ThemeStudio />, handle: h({ crumb: "Theme studio" }) },
  { path: "charts", element: <ChartGallery />, handle: h({ crumb: "Charts" }) },
  { path: "members", element: <MembersAdmin />, handle: h({ crumb: "Members" }) },
  { path: "announcements", element: <AnnouncementsAdmin />, handle: h({ crumb: "Announcements" }) },
  { path: "terms", element: <TermsAdmin />, handle: h({ crumb: "Terms of use" }) },
  { path: "dashboard", element: <DashboardAdmin />, handle: h({ crumb: "Members' dashboard" }) },
  { path: "maintenance", element: <MaintenanceAdmin />, handle: h({ crumb: "Maintenance" }) },
  {
    path: "newsletters",
    element: <NewslettersAdmin />,
    handle: h({ crumb: "Newsletters & e-mail" }),
  },
  { path: "banners", element: <BannersAdmin />, handle: h({ crumb: "Banners showing" }) },
  { path: "services/alerts", element: <AlertRulesPage />, handle: h({ crumb: "Alert rules" }) },
  { path: "gamification/abuse", element: <AbuseAdmin />, handle: h({ crumb: "Abuse control" }) },
  {
    path: "members/:userId",
    element: <MemberCard />,
    handle: h({ crumb: "Member", existenceSensitive: true }),
  },
  { path: "wiki", element: <WikiAdmin />, handle: h({ crumb: "Wiki" }) },
  { path: "plugins", element: <PluginsAdmin />, handle: h({ crumb: "Plugins" }) },
  { path: "visuals", element: <VisualsAdmin />, handle: h({ crumb: "Visual packs" }) },
  { path: "widgets", element: <WidgetPacksAdmin />, handle: h({ crumb: "Widgets" }) },
  {
    path: "visuals/:pack/:version",
    element: <VersionWorkflow />,
    handle: h({ crumb: "Pack version" }),
  },
  { path: "security-blocks", element: <SecurityBlocks />, handle: h({ crumb: "Security blocks" }) },
  { path: "modules", element: <ModulesAdmin />, handle: h({ crumb: "Modules" }) },
  {
    path: "community/moderation",
    element: <ModerationQueue />,
    handle: h({ crumb: "Moderation" }),
  },
  { path: "automations/new", element: <Automations />, handle: h({ crumb: "New automation" }) },
  { path: "automations/history", element: <Automations />, handle: h({ crumb: "Run history" }) },
  { path: "automations/templates", element: <Automations />, handle: h({ crumb: "Templates" }) },
  { path: "automations/approvals", element: <Automations />, handle: h({ crumb: "Approvals" }) },
  { path: "automations/:id", element: <Automations />, handle: h({ crumb: "Automation" }) },
  { path: "automations/:id/edit", element: <Automations />, handle: h({ crumb: "Edit" }) },
  { path: "news", element: <NewsAdmin />, handle: h({ crumb: "News desk" }) },
  { path: "media", element: <MediaAdmin />, handle: h({ crumb: "Media identity" }) },
  { path: "media-quotas", element: <MediaQuotasAdmin />, handle: h({ crumb: "Request quotas" }) },
  { path: "media-requests", element: <MediaRequestsAdmin />, handle: h({ crumb: "Requests" }) },
  {
    path: "media-overview",
    element: <MediaOverviewAdmin />,
    handle: h({ crumb: "Media overview" }),
  },
  { path: "incidents", element: <IncidentConsole />, handle: h({ crumb: "Incident console" }) },
  { path: "configuration", element: <Configuration />, handle: h({ crumb: "Configuration" }) },
  { path: "services", element: <ServicesAdmin />, handle: h({ crumb: "Services" }) },
  { path: "roles", element: <Roles />, handle: h({ crumb: "Roles & permissions" }) },
  { path: "privacy", element: <PrivacyAdmin />, handle: h({ crumb: "Privacy policies" }) },
  { path: "audit", element: <Audit />, handle: h({ crumb: "Audit" }) },
  { path: "events", element: <Events />, handle: h({ crumb: "Events" }) },
  { path: "observability", element: <Observability />, handle: h({ crumb: "Observability" }) },
  { path: "observability/logs", element: <Logs />, handle: h({ crumb: "Logs" }) },
  { path: "observability/runtime", element: <RuntimeAdmin />, handle: h({ crumb: "Runtime" }) },
  { path: "site", element: <Site />, handle: h({ crumb: "Site identity" }) },
];

/** Pages folded into others: where their old address now leads (issue 375: the title requests are tabs of the
 * media's « Requests » page; issue 580: the play history sits in the media overview). */
export const ADMIN_REDIRECTS: Record<string, string> = {
  requests: "/admin/media-requests?tab=titleSettings",
  "media-sources": "/admin/media-overview",
};
