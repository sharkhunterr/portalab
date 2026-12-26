import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, useId, useMemo, useRef, useState } from "react";
import { Navigate, type RouteObject, useLocation, useNavigate, useRoutes } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { adminTexts } from "../../../i18n/bundled";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useAttention } from "../../../shell/nav/attention";
import { type NavEntry, type NavTopic, useNavigationView } from "../../../shell/nav/NavigationProvider";
import { ADMIN_PAGES, ADMIN_REDIRECTS } from "../../../shell/router/adminRoutes";
import { useShellStrings } from "../../../shell/strings";
import { QueueBody } from "./adminSupport";
import { useAppTables } from "./adminTables";
import { Ghosts, Group, Item, Pill, Screen } from "./kit";
import { appPath } from "./links";
import { useStayInside } from "./stayInside";
import { TicketView } from "./support";
import { Chips } from "./ui";
import "./admin.css";

/**
 * The administration inside the phone app (issue 640): its hubs as the app's own list (server-filtered by the
 * member's rights, searchable), each page of the portal's administration in an app screen — its title, its back,
 * the hub's other pages as chips — instead of leaving for the portal. The pages are the portal's own (one table,
 * {@link ADMIN_PAGES}); a link or a redirect inside one of them stays in the app.
 */

const FeedbackReview = lazy(() => import("../../support/feedback/ReviewQueue"));

/** Where the control center (the portal's /admin) sits in the app: /app/admin is the hubs' list. */
const CENTER = "center";

const ROUTES: RouteObject[] = [
  ...ADMIN_PAGES.map((route) => (route.index ? { path: CENTER, element: route.element } : route)),
  ...Object.entries(ADMIN_REDIRECTS).map(([path, to]) => ({
    path,
    element: <Navigate replace to={`/app${to}`} />,
  })),
  // the support hub's team pages live under /support in the portal
  // the support team's queue: the app's own screen (its tickets open the app's ticket, the team's way)
  { path: "support/queue", element: <QueueBody /> },
  { path: "support/feedback", element: <FeedbackReview /> },
  { path: "*", element: <Navigate replace to="/app/admin" /> },
];

/** The app's screen for an administration address (the control center has its own, the list being /app/admin). */
export function adminScreen(route: string): string {
  if (/^\/admin\/?(?:[?#]|$)/.test(route)) return `/app/admin/${CENTER}${route.replace(/^\/admin\/?/, "")}`;
  return appPath(route) ?? route;
}

/** The portal's address of an app screen of the administration (the reverse of {@link adminScreen}). */
export function portalOf(pathname: string): string {
  const rest = pathname.replace(/^\/app\/admin\/?/, "").replace(/\/$/, "");
  if (rest === CENTER) return "/admin";
  if (/^support\/(queue|feedback)(\/|$)/.test(rest)) return `/${rest}`;
  return rest ? `/admin/${rest}` : "/admin";
}

type Page = { topic: NavTopic; entry: NavEntry };

/** The administration's hubs the member may open, as the server lists them. */
export function useHubs(): NavTopic[] {
  const { view } = useNavigationView();
  return useMemo(
    () =>
      (view.sections ?? [])
        .filter((section) => section.audience === "administration")
        .flatMap((section) => section.topics)
        .filter((topic) => topic.entries.some((entry) => entry.route)),
    [view.sections],
  );
}

/** The page of a hub an address shows: the exact one, else the longest one it sits under (a member's card is
 * under « Members »); the control center only for itself. */
function pageOf(hubs: NavTopic[], path: string): Page | null {
  let found: Page | null = null;
  let length = -1;
  for (const topic of hubs) {
    for (const entry of topic.entries) {
      const route = entry.route?.split(/[?#]/)[0]?.replace(/\/$/, "");
      if (!route) continue;
      const under = route === "/admin" ? path === route : path === route || path.startsWith(`${route}/`);
      if (under && route.length > length) {
        found = { topic, entry };
        length = route.length;
      }
    }
  }
  return found;
}

export function AdminScreen({ scrolled }: { scrolled: boolean }) {
  const location = useLocation();
  const [, setTexts] = useState(false); // issue 671: the administration's English base, then drawn again
  useEffect(() => {
    void adminTexts().then(() => setTexts(true));
  }, []);
  const rest = location.pathname.replace(/^\/app\/admin\/?/, "").replace(/\/$/, "");
  if (!rest) return <AdminHome scrolled={scrolled} />;
  // a ticket of the queue: the app's ticket screen, the team's way (its own title, its composer)
  const ticket = /^support\/queue\/([^/]+)$/.exec(rest)?.[1];
  if (ticket) return <TicketView scrolled={scrolled} team ticketId={decodeURIComponent(ticket)} />;
  const native = NATIVE.has(rest);
  return <AdminPage key={native ? "native" : "portal"} scrolled={scrolled} native={native} />;
}

/** The pages the app draws itself (no portal page inside). */
const NATIVE = new Set(["support/queue"]);

/** One page of the administration, in an app screen. */
function AdminPage({ scrolled, native }: { scrolled: boolean; native: boolean }) {
  const strings = useShellStrings();
  const navigate = useNavigate();
  const location = useLocation();
  const stayInside = useStayInside();
  const body = useRef<HTMLDivElement>(null);
  useAppTables(body);
  const hubs = useHubs();
  const page = pageOf(hubs, portalOf(location.pathname));
  const element = useRoutes(ROUTES);
  const siblings = page?.topic.entries.filter((entry) => entry.route) ?? [];
  const title = page ? strings.label(page.entry.label_key) : strings.label("nav.section.admin");
  return (
    <Screen
      title={title}
      scrolled={scrolled}
      back="/app/admin"
      className={native ? "mc-admin" : "mc-portal mc-admin"}
      top={
        page && siblings.length > 1 ? (
          <Chips
            label={strings.label(page.topic.label_key)}
            value={page.entry.key}
            options={siblings.map((entry) => ({ value: entry.key, label: strings.label(entry.label_key) }))}
            onChange={(key) => {
              const route = siblings.find((entry) => entry.key === key)?.route;
              // a sibling replaces the page: « back » leads to the hubs, not through every tab seen
              if (route) navigate(adminScreen(route), { replace: true, viewTransition: true });
            }}
          />
        ) : null
      }
    >
      {native ? (
        element
      ) : (
        <div ref={body} className="mc-portal__page mc-admin__page" onClickCapture={stayInside}>
          <Suspense fallback={<Ghosts count={4} />}>{element}</Suspense>
        </div>
      )}
    </Screen>
  );
}

type Panel = { panel: string; state: string; data: Record<string, unknown> };
type Overview = { panels: Panel[]; required_actions: unknown[] };
const STATUS_TONE: Record<string, string> = { ok: "success", degraded: "warning", failing: "critical" };
/** The health in the app's short words (« Opérationnel », « Dégradé », « Indisponible »). */
const STATE_WORD: Record<string, string> = {
  ok: "operational",
  degraded: "degraded",
  failing: "unavailable",
};

/** The portal at a glance (the control center's figures, as « my last 30 days »): its health, what waits, its
 * services; a tap opens the control center. Nothing when the member may not read the overview. */
function Pulse({ waiting, onOpen }: { waiting: number; onOpen: () => void }) {
  const t = useT();
  const strings = useShellStrings();
  const format = useFormat();
  const overview = useQuery({
    queryKey: ["admin", "overview"],
    retry: false,
    staleTime: 30_000,
    queryFn: async () => (await api.GET("/api/v1/admin/overview")).data as unknown as Overview,
  }).data;
  if (!overview?.panels) return null;
  const panel = (name: string) => overview.panels.find((p) => p.panel === name);
  const health = panel("observability");
  const status = health?.state === "available" ? String(health.data.status ?? "unknown") : "unknown";
  const services = panel("services");
  const total = Number(services?.data.total ?? 0);
  const troubled = Number(services?.data.troubled ?? 0);
  const todo = overview.required_actions.length + waiting;
  return (
    <button type="button" className="mc-me__month mc-admin__pulse" onClick={onOpen}>
      <span className="mc-me__month-head">
        <strong>{t("media:center.admin.pulse")}</strong>
        <span className="mc-link">
          {strings.label("nav.admin.control_center")}
          <Icon name="chevron-right" size={16} />
        </span>
      </span>
      <span className="mc-me__figures">
        <span>
          <strong>
            <Pill tone={STATUS_TONE[status] ?? "info"}>
              {t(`media:center.status.state.${STATE_WORD[status] ?? "unknown"}`)}
            </Pill>
          </strong>
          <small>{t("admin:cc.panel.observability")}</small>
        </span>
        <span>
          <strong>{format.number(todo)}</strong>
          <small>{t("admin:cc.attention")}</small>
        </span>
        <span>
          <strong>
            {format.number(total - troubled)}
            <small className="mc-admin__of">/{format.number(total)}</small>
          </strong>
          <small>{t("admin:cc.panel.services")}</small>
        </span>
      </span>
    </button>
  );
}

/** The administration's hubs, the app's own list: the portal at a glance, a search through every page, what
 * waits for the team (each page its count), then one row per hub. */
function AdminHome({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const id = useId();
  const strings = useShellStrings();
  const navigate = useNavigate();
  const hubs = useHubs();
  const attention = useAttention();
  const [query, setQuery] = useState("");
  const open = (route: string | null | undefined) => {
    if (route) navigate(adminScreen(route), { viewTransition: true });
  };
  const pages = hubs.flatMap((topic) =>
    topic.entries.filter((entry) => entry.route).map((entry) => ({ topic, entry })),
  );
  const waiting = pages
    .filter(
      ({ entry }, index) =>
        attention.of(entry) > 0 && pages.findIndex((p) => p.entry.key === entry.key) === index,
    )
    .sort((a, b) => attention.of(b.entry) - attention.of(a.entry));
  const needle = query.trim().toLocaleLowerCase();
  const results = needle
    ? pages.filter(({ topic, entry }) =>
        [strings.label(entry.label_key), strings.label(topic.label_key), ...(entry.keywords ?? [])].some(
          (text) => text.toLocaleLowerCase().includes(needle),
        ),
      )
    : [];
  const count = (n: number) => (n > 0 ? <Pill tone="warning">{n}</Pill> : null);
  const row = ({ topic, entry }: { topic: NavTopic; entry: NavEntry }) => (
    <Item
      key={entry.key}
      icon={entry.icon ?? topic.icon ?? "settings"}
      title={strings.label(entry.label_key)}
      subtitle={strings.label(topic.label_key)}
      trailing={count(attention.of(entry))}
      onClick={() => open(entry.route)}
    />
  );
  return (
    <Screen
      title={strings.label("nav.section.admin")}
      scrolled={scrolled}
      back="/app/me"
      className="mc-set mc-admin"
    >
      <Pulse
        waiting={waiting.reduce((sum, { entry }) => sum + attention.of(entry), 0)}
        onOpen={() => open("/admin")}
      />
      <search className="mc-search mc-set__search">
        <label htmlFor={id} className="mc-sr">
          {t("media:center.admin.search")}
        </label>
        <Icon name="search" size={16} />
        <input
          id={id}
          type="search"
          value={query}
          placeholder={t("media:center.admin.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
      </search>
      {!hubs.length ? (
        <Ghosts count={6} />
      ) : needle ? (
        results.length ? (
          <Group title={t("account:settings.results", { count: results.length })}>{results.map(row)}</Group>
        ) : (
          <p className="mc-muted mc-set__none">{t("media:center.admin.none")}</p>
        )
      ) : (
        <>
          {waiting.length ? <Group title={t("media:center.admin.waiting")}>{waiting.map(row)}</Group> : null}
          <Group title={t("media:center.admin.hubs")}>
            {hubs.map((topic) => {
              const shown = topic.entries.filter((entry) => entry.route);
              return (
                <Item
                  key={topic.key}
                  icon={topic.icon ?? "settings"}
                  title={strings.label(topic.label_key)}
                  subtitle={shown
                    .slice(0, 3)
                    .map((entry) => strings.label(entry.label_key))
                    .join(" · ")}
                  trailing={count(attention.ofEntries(shown))}
                  onClick={() => open(topic.route ?? shown[0]?.route)}
                />
              );
            })}
          </Group>
        </>
      )}
    </Screen>
  );
}
