import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  PolarAngleAxis,
  PolarGrid,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  AdminEmpty,
  AdminGrid,
  AdminPage,
  AdminSection,
  AdminTable,
  AdminTabs,
  SearchBox,
  StatusBadge,
  type Tone,
} from "../../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useRequestActions } from "../api";
import type { RequestQuota } from "../discover/api";
import { useMeasures } from "../insights/api";
import {
  GROUP_OF,
  type RequestCard,
  type RequestInsights,
  useRequestInsights,
  useRequestList,
  useSoon,
} from "./api";
import { RequestsSummary } from "./RequestsSummary";
import "../../admin/admin.css";
import "../media.css";
import "../insights/insights.css"; // 027: the poster rows are the statistics' own
import "./requests.css";
import { uiLocale } from "../../../i18n/format/uiLocale";
import { LockedStat } from "../insights/LockedStat";
import { AcquisitionView } from "./Acquisition";
import { AudienceSummary, AudienceTitles, Leaders } from "./Audience";
import { AudienceDepth } from "./AudienceDepth";
import { Poster, SoonList } from "./SoonList";

/**
 * My requests (027 — after Telemetra's « Demandes » tab). Overview: the funnel of my requests (ring), how many
 * I actually watched, films vs series, my rank among requesters (anonymous), requests over time against the
 * previous period, the community's most watched requested titles, the genres I request against the genres I
 * watch. List: every request with its poster, state and dates (cancel while pending) — as cards or (issue 601)
 * a compact list, where ticked pending requests are cancelled together. Coming soon: what is downloading or
 * importing (with progress), and what has a release date.
 */
const TABS = ["list", "soon"] as const;
const PERIODS = ["30d", "90d", "365d", "all"] as const;
const GROUPS = ["available", "approved", "pending", "declined"] as const;
const TONE: Record<string, Tone> = { available: "ok", approved: "info", pending: "warn", declined: "bad" };

function Funnel({ data }: { data: RequestInsights }) {
  const t = useT();
  const format = useFormat();
  const rows = GROUPS.map((g) => ({
    key: g,
    name: t(`media:myRequests.group.${g}`),
    value: data.summary[g],
  })).filter((r) => r.value > 0);
  return (
    <div className="requests-funnel">
      <div className="requests-funnel__ring">
        <ResponsiveContainer width="100%" height={180}>
          <PieChart>
            <Pie
              data={rows}
              dataKey="value"
              nameKey="name"
              innerRadius="62%"
              outerRadius="95%"
              isAnimationActive={false}
            >
              {rows.map((row) => (
                <Cell key={row.key} fill={`var(--req-${row.key})`} stroke="var(--color-surface)" />
              ))}
            </Pie>
            <Tooltip />
          </PieChart>
        </ResponsiveContainer>
        <span className="requests-funnel__center">
          <strong>{format.number(data.summary.total)}</strong>
          <span>{t("media:myRequests.requests", { count: data.summary.total })}</span>
        </span>
      </div>
      <ul className="requests-funnel__legend">
        {GROUPS.map((g) => (
          <li key={g} data-group={g}>
            <span className="requests-swatch" />
            {t(`media:myRequests.group.${g}`)}
            <strong>{format.number(data.summary[g])}</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}

function Watched({ data }: { data: RequestInsights }) {
  const t = useT();
  const format = useFormat();
  const rate = data.watched.rate ?? 0;
  const total = data.by_kind.movie + data.by_kind.series || 1;
  return (
    <div className="requests-cards">
      <div className="requests-card">
        <span className="requests-card__label">{t("media:myRequests.watched")}</span>
        <span className="requests-card__value" data-tone="ok">
          {format.percent(rate)}
        </span>
        <span className="admin-muted">
          {t("media:myRequests.watchedOf", { watched: data.watched.watched, count: data.watched.requested })}
        </span>
        <span className="requests-meter">
          <span style={{ inlineSize: `${Math.round(rate * 100)}%` }} />
        </span>
      </div>
      <div className="requests-card">
        <span className="requests-card__label">{t("media:myRequests.split")}</span>
        <span className="requests-split" aria-hidden="true">
          <span data-kind="movie" style={{ inlineSize: `${(data.by_kind.movie / total) * 100}%` }} />
          <span data-kind="series" style={{ inlineSize: `${(data.by_kind.series / total) * 100}%` }} />
        </span>
        <span className="requests-split__legend">
          <span data-kind="movie">
            {t("media:insights.categories.movies")} {format.number(data.by_kind.movie)}
          </span>
          <span data-kind="series">
            {t("media:insights.categories.series")} {format.number(data.by_kind.series)}
          </span>
        </span>
      </div>
    </div>
  );
}

function Rank({ data }: { data: RequestInsights }) {
  const t = useT();
  const { position, total, count, delta } = data.ranking;
  return (
    <div className="requests-rank">
      <p className="requests-rank__position">
        <strong>{position ?? "—"}</strong>
        <span>/{total}</span>
      </p>
      <div className="requests-rank__text">
        <p>
          {position
            ? t("media:myRequests.rankText", { position, total })
            : t("media:myRequests.rankNone", { total })}
        </p>
        <p className="requests-rank__figures">
          <span>
            <span className="admin-muted">{t("media:myRequests.yourRequests")}</span>
            <strong>{count}</strong>
          </span>
          <span data-trend={delta === null ? undefined : delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>
            <span className="admin-muted">{t("media:myRequests.vsPrevious")}</span>
            <strong>
              {delta === null ? "—" : delta > 0 ? `▲ +${delta}` : delta < 0 ? `▼ ${delta}` : "= 0"}
            </strong>
          </span>
        </p>
      </div>
    </div>
  );
}

function OverTime({ data }: { data: RequestInsights }) {
  const t = useT();
  const format = useFormat();
  if (!data.timeline.points.some((p) => p.count || p.previous)) {
    return <AdminEmpty icon="chart" title={t("media:insights.none")} />;
  }
  const label = (iso: string) =>
    data.timeline.unit === "month"
      ? new Date(iso).toLocaleDateString(uiLocale(), { month: "short", year: "2-digit" })
      : format.date(iso, "short");
  return (
    <ResponsiveContainer width="100%" height={220}>
      <LineChart data={data.timeline.points} margin={{ top: 8, right: 8, bottom: 0, left: -20 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickFormatter={label} fontSize={12} minTickGap={24} />
        <YAxis allowDecimals={false} fontSize={12} />
        <Tooltip labelFormatter={(v) => label(String(v))} />
        <Line
          type="monotone"
          dataKey="previous"
          name={t("media:myRequests.previous")}
          strokeDasharray="4 4"
          dot={false}
          isAnimationActive={false}
        />
        <Line
          type="monotone"
          dataKey="count"
          name={t("media:myRequests.current")}
          stroke="var(--color-accent)"
          strokeWidth={2.5}
          dot={false}
          isAnimationActive={false}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

function Genres({ data }: { data: RequestInsights }) {
  const t = useT();
  const requested = new Map(data.genres.requested.map((g) => [g.name, g.value]));
  const watched = new Map(data.genres.watched.map((g) => [g.name, g.value]));
  const names = [...new Set([...requested.keys(), ...watched.keys()])].slice(0, 8);
  if (names.length < 3) return <AdminEmpty icon="palette" title={t("media:myRequests.genresFew")} />;
  const rmax = Math.max(1, ...requested.values());
  const wmax = Math.max(1, ...watched.values());
  const rows = names.map((n) => ({
    genre: n,
    requested: Math.round(((requested.get(n) ?? 0) / rmax) * 100),
    watched: Math.round(((watched.get(n) ?? 0) / wmax) * 100),
  }));
  return (
    <ResponsiveContainer width="100%" height={260}>
      <RadarChart data={rows} outerRadius="72%">
        <PolarGrid stroke="var(--color-border)" />
        <PolarAngleAxis dataKey="genre" tick={{ fill: "var(--color-text-muted)", fontSize: 12 }} />
        <Radar
          name={t("media:myRequests.requested")}
          dataKey="requested"
          stroke="var(--color-accent)"
          fill="var(--color-accent)"
          fillOpacity={0.3}
          isAnimationActive={false}
        />
        <Radar
          name={t("media:myRequests.watchedGenres")}
          dataKey="watched"
          stroke="var(--chart-2)"
          fill="var(--chart-2)"
          fillOpacity={0.2}
          isAnimationActive={false}
        />
        <Tooltip />
      </RadarChart>
    </ResponsiveContainer>
  );
}

export function Overview({ data }: { data: RequestInsights }) {
  const t = useT();
  const locked = (name: string) => Boolean(data.locked?.includes(name)); // 061: sold in the shop
  const measures = useMeasures();
  // the app's statistics: my household's or the server's requests — my rank and my titles' audience stay mine
  const others = data.scope === "household" || data.scope === "all" ? data.scope : null;
  if (!data.summary.total) {
    return (
      <AdminEmpty
        icon="inbox"
        title={t(others ? "media:myRequests.emptyOthers" : "media:myRequests.empty")}
        action={<Link to="/media/browse">{t("media:home.browse")}</Link>}
      />
    );
  }
  return (
    <AdminGrid>
      <AdminSection
        title={t(others ? `media:myRequests.statusOf.${others}` : "media:myRequests.status")}
        icon="target"
      >
        <Funnel data={data} />
      </AdminSection>
      {locked("watched") ? (
        <LockedStat name="req_watched" icon="check" />
      ) : (
        <AdminSection title={t("media:myRequests.whatBecame")} icon="check">
          <Watched data={data} />
        </AdminSection>
      )}
      {others ? null : locked("ranking") ? (
        <LockedStat name="req_ranking" icon="trophy" span="full" />
      ) : (
        <AdminSection
          title={t("media:myRequests.rank")}
          description={t("media:myRequests.rankHint")}
          icon="trophy"
          span="full"
        >
          <Rank data={data} />
        </AdminSection>
      )}
      <AdminSection
        title={t("media:myRequests.overTime")}
        description={t("media:myRequests.overTimeHint")}
        icon="chart"
        span="full"
      >
        <OverTime data={data} />
      </AdminSection>
      {locked("acquisition") ? <LockedStat name="req_acquisition" icon="clock" span="full" /> : null}
      {data.acquisition ? (
        <AdminSection
          title={t("media:myRequests.acquisition")}
          description={t(
            others ? "media:myRequests.acquisitionHintOthers" : "media:myRequests.acquisitionHint",
          )}
          icon="clock"
          span="full"
        >
          <AcquisitionView data={data.acquisition} />
        </AdminSection>
      ) : null}
      {locked("top_watched") ? <LockedStat name="req_top_watched" icon="star" span="full" /> : null}
      {locked("top_watched") ? null : (
        <AdminSection
          title={t("media:myRequests.topWatched")}
          description={t("media:myRequests.topWatchedHint")}
          icon="star"
          span="full"
          flush
        >
          {data.top_watched.length ? (
            <ol className="insights-posters">
              {data.top_watched.map((work, index) => (
                <li key={work.id} className="insights-poster">
                  <Link to={work.route ?? `/media/${work.id}`}>
                    <span className="insights-poster__art">
                      {work.image_id ? (
                        <img src={`/api/v1/media/images/${work.image_id}`} alt="" loading="lazy" />
                      ) : (
                        <Icon name="film" size={28} />
                      )}
                      <span className="insights-poster__rank">{index + 1}</span>
                    </span>
                    <span className="insights-poster__title">{work.title}</span>
                    <span className="insights-poster__meta">
                      {t("media:insights.plays", { count: work.plays })} · {measures.duration(work.seconds)}
                    </span>
                  </Link>
                </li>
              ))}
            </ol>
          ) : (
            <AdminEmpty icon="star" title={t("media:insights.none")} />
          )}
        </AdminSection>
      )}
      {data.audience ? (
        <AdminSection
          title={t("media:myRequests.audience.title")}
          description={t("media:myRequests.audience.hint")}
          icon="eye"
          span="full"
        >
          <AudienceSummary data={data.audience} />
        </AdminSection>
      ) : null}
      {data.audience_titles ? (
        <AdminSection
          title={t("media:myRequests.audience.titles")}
          description={t("media:myRequests.audience.titlesHint")}
          icon="users"
          span="full"
          flush
        >
          <AudienceTitles data={data.audience_titles} />
        </AdminSection>
      ) : !others && locked("audience_titles") ? (
        <LockedStat name="req_audience_titles" icon="users" span="full" />
      ) : null}
      {data.audience_depth ? (
        <AdminSection
          title={t("media:myRequests.depth.title")}
          description={t("media:myRequests.depth.hint")}
          icon="activity"
          span="full"
        >
          <AudienceDepth data={data.audience_depth} />
        </AdminSection>
      ) : !others && locked("audience_depth") ? (
        <LockedStat name="req_audience_depth" icon="activity" span="full" />
      ) : null}
      {data.leaders ? (
        <AdminSection
          title={t("media:myRequests.leaders.title")}
          description={t("media:myRequests.leaders.hint")}
          icon="medal"
          span="full"
        >
          <Leaders data={data.leaders} />
        </AdminSection>
      ) : others !== "household" && locked("leaders") ? (
        <LockedStat name="req_leaders" icon="medal" span="full" />
      ) : null}
      {locked("genres") ? (
        <LockedStat name="req_genres" icon="palette" span="full" />
      ) : (
        <AdminSection
          title={t("media:myRequests.genres")}
          description={t(others ? "media:myRequests.genresHintOthers" : "media:myRequests.genresHint")}
          icon="palette"
          span="full"
        >
          <Genres data={data} />
        </AdminSection>
      )}
    </AdminGrid>
  );
}

// 027: the request's stage, in the words of the title's journey
const STAGE_TONE: Record<string, "ok" | "info" | "warn" | "bad" | "neutral"> = {
  available: "ok",
  downloading: "info",
  importing: "info",
  import_blocked: "warn",
  awaiting_release: "neutral",
  searching: "neutral",
  pending: "neutral",
  declined: "bad",
  failed: "bad",
  cancelled: "neutral",
};

/** Where the request stands, in the words of the title's journey (else its state). */
function StageBadge({ card }: { card: RequestCard }) {
  const t = useT();
  const format = useFormat();
  const group = GROUP_OF[card.state] ?? "pending";
  return (
    <StatusBadge tone={STAGE_TONE[card.stage ?? ""] ?? TONE[group] ?? "neutral"}>
      {card.stage
        ? t(`media:myRequests.stage.${card.stage}`, {
            percent: Math.round((card.progress ?? 0) * 100),
            date: card.at ? format.date(card.at.slice(0, 10), "medium") : "",
          })
        : t(`media:requests.state.${card.state}`)}
    </StatusBadge>
  );
}

function RequestRow({ card }: { card: RequestCard }) {
  const t = useT();
  const format = useFormat();
  const { cancel } = useRequestActions();
  const body = (
    <>
      <Poster card={card} size="sm" />
      <span className="requests-row__main">
        <strong>{card.title}</strong>
        <span className="admin-muted">
          {/* issue 498: the platform (else the edition) asked for */}
          {[
            t(`media:kind.${card.kind}`),
            card.details?.platform ?? card.details?.edition,
            t("media:myRequests.requestedOn", { date: format.date(card.requested_at) }),
          ]
            .filter(Boolean)
            .join(" · ")}
          {card.state === "available" && card.updated_at
            ? ` · ${t("media:myRequests.availableOn", { date: format.date(card.updated_at) })}`
            : ""}
        </span>
      </span>
    </>
  );
  return (
    <li className="requests-row">
      {card.route || card.sheet ? (
        // issue 378: a book, a game the library lacks — its sheet
        <Link to={(card.route ?? card.sheet) as string}>{body}</Link>
      ) : (
        <span className="requests-row__link">{body}</span>
      )}
      <StageBadge card={card} />
      {card.state === "pending" ? (
        <Button variant="ghost" onClick={() => cancel.mutate(card.request_id)}>
          {t("media:requests.cancel")}
          <span className="visually-hidden">: {card.title}</span>
        </Button>
      ) : null}
    </li>
  );
}

const requestKey = (card: RequestCard) => card.request_id;

/** Issue 601: my requests as a compact list — tick the pending ones to cancel them together. */
function RequestTable({ cards }: { cards: RequestCard[] }) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const { cancel } = useRequestActions();
  const selection = useSelection(cards, requestKey);
  const actions: BulkAction<RequestCard>[] = [
    {
      key: "cancel",
      icon: "blocked",
      label: t("media:requests.cancel"),
      applies: (card) => card.state === "pending",
      run: (card) => cancel.mutateAsync(card.request_id),
      confirm: {
        title: (count) => t("media:myRequests.bulk.cancelTitle", { count }),
        description: t("media:myRequests.bulk.cancelHint"),
        action: t("media:myRequests.bulk.cancelConfirm"),
      },
      done: (count) => t("media:myRequests.bulk.done.cancel", { count }),
    },
  ];
  return (
    <div className="admin-list requests-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("media:myRequests.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: ["media"] })}
      />
      <AdminTable
        label={t("media:myRequests.list")}
        rows={cards}
        rowKey={requestKey}
        selection={selection}
        pickLabel={(card) => t("media:myRequests.bulk.pick", { title: card.title })}
        dense
        columns={[
          {
            key: "title",
            header: t("media:myRequests.column.title"),
            primary: true,
            render: (card) =>
              card.route || card.sheet ? (
                <Link className="requests-table__title" to={(card.route ?? card.sheet) as string}>
                  {card.title}
                </Link>
              ) : (
                <span className="requests-table__title">{card.title}</span>
              ),
          },
          {
            key: "kind",
            header: t("media:myRequests.column.kind"),
            meta: true,
            render: (card) => (
              <span className="requests-table__kind">
                {[t(`media:kind.${card.kind}`), card.details?.platform ?? card.details?.edition]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ),
          },
          {
            key: "requested",
            header: t("media:myRequests.column.requested"),
            meta: true,
            render: (card) => (
              <time className="requests-table__date" dateTime={card.requested_at}>
                {format.date(card.requested_at)}
              </time>
            ),
          },
          {
            key: "state",
            header: t("media:myRequests.column.state"),
            meta: true,
            render: (card) => <StageBadge card={card} />,
          },
        ]}
        actions={(card) =>
          card.state === "pending" ? (
            <Button
              variant="ghost"
              title={t("media:requests.cancel")}
              disabled={cancel.isPending && cancel.variables === card.request_id}
              onClick={() => cancel.mutate(card.request_id)}
            >
              <Icon name="blocked" size={16} />
              <span className="visually-hidden">
                {t("media:requests.cancel")}: {card.title}
              </span>
            </Button>
          ) : null
        }
      />
    </div>
  );
}

function List() {
  const t = useT();
  const list = useRequestList();
  const [layout, setLayout] = useLayoutPreference("media.requests");
  const [group, setGroup] = useState("all");
  const [query, setQuery] = useState("");
  if (list.isPending) return <FunctionalState state="loading" />;
  if (list.isError) return <FunctionalState state="error" onRetry={() => list.refetch()} />;
  const all = list.data ?? [];
  const count = (g: string) => all.filter((r) => GROUP_OF[r.state] === g).length;
  const needle = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (group === "all" || GROUP_OF[r.state] === group) && (!needle || r.title.toLowerCase().includes(needle)),
  );
  return (
    <AdminSection title={t("media:myRequests.list")} icon="list" flush>
      <div className="config-toolbar">
        <SearchBox label={t("media:myRequests.search")} value={query} onChange={setQuery} />
        <div className="requests-filters">
          <AdminTabs
            label={t("media:myRequests.list")}
            current={group}
            onChange={setGroup}
            tabs={[
              { key: "all", label: t("media:insights.categories.all"), count: all.length },
              ...GROUPS.map((g) => ({ key: g, label: t(`media:myRequests.group.${g}`), count: count(g) })),
            ]}
          />
          <LayoutSwitch value={layout} onChange={setLayout} />
        </div>
      </div>
      {shown.length && layout === "list" ? (
        <RequestTable cards={shown} />
      ) : shown.length ? (
        <ul className="requests-rows">
          {shown.map((card) => (
            <RequestRow key={card.request_id} card={card} />
          ))}
        </ul>
      ) : (
        <AdminEmpty icon="inbox" title={t("media:myRequests.noneMatch")} />
      )}
    </AdminSection>
  );
}

function Soon() {
  const t = useT();
  const soon = useSoon();
  if (soon.isPending) return <FunctionalState state="loading" />;
  if (soon.isError) return <FunctionalState state="error" onRetry={() => soon.refetch()} />;
  return (
    <AdminSection
      title={t("media:myRequests.soonTitle")}
      description={t("media:myRequests.soonHint")}
      icon="clock"
    >
      {soon.data?.length ? (
        <SoonList items={soon.data} />
      ) : (
        <AdminEmpty icon="clock" title={t("media:myRequests.soonNone")} />
      )}
    </AdminSection>
  );
}

/** issue 298: « My requests » lists them (and what comes soon); their figures are among the statistics (``stats``). */
export function RequestsPage({ stats = false }: { stats?: boolean }) {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = stats
    ? "overview"
    : (TABS as readonly string[]).includes(params.get("tab") ?? "")
      ? (params.get("tab") as string)
      : "list";
  const [period, setPeriod] = useState("365d");
  const insights = useRequestInsights(period);
  const data = insights.data;
  const quota = data?.quota;
  return (
    <AdminPage
      icon="inbox"
      title={t("media:requests.title")}
      description={t("media:myRequests.subtitle")}
      tabs={
        stats ? undefined : (
          <AdminTabs
            label={t("media:requests.title")}
            current={tab}
            onChange={(next) => setParams(next === "list" ? {} : { tab: next }, { replace: true })}
            tabs={TABS.map((key) => ({ key, label: t(`media:myRequests.tabs.${key}`) }))}
          />
        )
      }
    >
      {tab === "overview" ? (
        <div className="requests-toolbar">
          <label className="requests-toolbar__period">
            <span>{t("media:insights.period")}</span>
            <select value={period} onChange={(e) => setPeriod(e.target.value)}>
              {PERIODS.map((p) => (
                <option key={p} value={p}>
                  {t(`media:insights.periods.${p}`)}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
      {/* the period's count, where my requests stand, and #3 what I may still ask for */}
      {tab === "overview" && data ? (
        <RequestsSummary data={data} quota={quota as RequestQuota | undefined} />
      ) : null}
      {stats && insights.isPending ? <FunctionalState state="loading" /> : null}
      {stats && insights.isError ? (
        <FunctionalState state="error" onRetry={() => insights.refetch()} />
      ) : null}
      {tab === "overview" && data ? <Overview data={data} /> : null}
      {tab === "list" ? <List /> : null}
      {tab === "soon" ? <Soon /> : null}
    </AdminPage>
  );
}

export default RequestsPage;
