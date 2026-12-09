import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../../api/client";
import {
  AdminEmpty,
  AdminGrid,
  AdminPage,
  AdminSection,
  AdminStats,
  AdminTable,
  LiveProgress,
  StatusBadge,
} from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { Progress } from "../../../design-system/components/Content";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type Source, useResync, useRunNow, useSources } from "../../media/insights/api";
import "../admin.css";

/**
 * Issue 579 — the media at a glance (Media hub, administration only): how many titles of each kind and
 * how many carry their cover, how well each kind is identified (TMDB, TheTVDB, IMDb, IGDB, Hardcover,
 * ISBN…), what each service brings, the synchronizations running and the latest ones (what they added,
 * changed, removed), the covers still to fetch and the media cards. Read only; refreshed while something
 * runs.
 */
interface KindRow {
  kind: string;
  total: number;
  available: number;
  posters: number;
  with_image: number;
}
interface MediaOverview {
  kinds: KindRow[];
  coverage: Array<{ kind: string; scheme: string; count: number }>;
  sources: Array<{ service_id: string; name: string; kinds: Record<string, number>; titles: number }>;
  enrichment: Array<{ provider: string; name: string; found: number; missing: number; error: number }>;
  images: { stored: number; with_image: number; queued: number; running: number };
  recent: { day: number; week: number; month: number };
}
interface SyncService {
  service_id: string;
  name: string;
  connector: string;
  state: string;
  sync: {
    status: "idle" | "running" | "failed";
    last_success_at: string | null;
    next_run_at: string | null;
    failures: number;
    progress: { capability?: string; done?: number; total?: number } | null;
  } | null;
}
interface SyncRun {
  id: string;
  service: string;
  kind: string;
  capability: string | null;
  status: string;
  started_at: string;
  finished_at: string;
  added: number;
  modified: number;
  removed: number;
  errored: number;
  last_error: string | null;
}
interface CardsOverview {
  sets: Array<{ kind: string; total: number; present: number; generated_at: string | null }>;
  cards: Array<{
    kind: string;
    total: number;
    pictured: number;
    looked_for: number;
    cut_out: number;
    retired: number;
  }>;
  copies: number;
  collectors: number;
  packs: { given: number; opened: number };
}

const WORKS = new Set([
  "movie",
  "series",
  "book",
  "audiobook",
  "comic",
  "manga",
  "magazine",
  "game",
  "album",
]);
/** The ids' own names (brands: never translated). */
const SCHEMES: Record<string, string> = {
  tmdb: "TMDB",
  tvdb: "TheTVDB",
  imdb: "IMDb",
  igdb: "IGDB",
  hardcover: "Hardcover",
  isbn: "ISBN",
  goodreads: "Goodreads",
  openlibrary: "Open Library",
  asin: "ASIN",
  musicbrainz: "MusicBrainz",
  anilist: "AniList",
  mal: "MyAnimeList",
};
const FAST = 10_000;
const SLOW = 60_000;

function useKind() {
  const t = useT();
  return (kind: string) => {
    const label = t(`media:kind.${kind}`);
    return label === `kind.${kind}` ? kind : label;
  };
}

function ratio(part: number, whole: number): number {
  return whole > 0 ? part / whole : 0;
}

function SyncState({ service }: { service: SyncService }) {
  const t = useT();
  const format = useFormat();
  const sync = service.sync;
  if (service.state !== "enabled" && service.state !== "error" && service.state !== "unavailable") {
    return <StatusBadge tone="neutral">{t("media:overview.sync.off")}</StatusBadge>;
  }
  if (sync?.status === "running") {
    const p = sync.progress;
    return (
      <LiveProgress
        label={t("media:overview.sync.running")}
        done={p?.done}
        total={p?.total}
        detail={p?.total ? `${format.number(p.done ?? 0)} / ${format.number(p.total)}` : null}
      />
    );
  }
  if (sync?.status === "failed" || (sync?.failures ?? 0) > 0) {
    return (
      <StatusBadge tone="bad">{t("media:overview.sync.failed", { count: sync?.failures ?? 0 })}</StatusBadge>
    );
  }
  return <StatusBadge tone="ok">{t("media:overview.sync.idle")}</StatusBadge>;
}

/** The play history of one service (moved from the former « History and metadata » page): catching up,
 * reading, failing, behind another source of the same server, paused, or live. */
function HistoryState({ source }: { source: Source }) {
  const t = useT();
  const format = useFormat();
  const p = source.progress;
  if (p.running) {
    return (
      <LiveProgress
        label={t(
          source.mode === "backfill" ? "media:insights.sources.catchingUp" : "media:insights.sources.reading",
        )}
        done={p.done}
        total={p.total}
        detail={p.total ? `${format.number(p.done ?? 0)} / ${format.number(p.total)}` : null}
      />
    );
  }
  if (source.last_error) {
    return (
      <span className="services-admin__name">
        <StatusBadge tone="bad">{t("media:insights.sources.error")}</StatusBadge>
        <span className="admin-muted">{source.last_error}</span>
      </span>
    );
  }
  if (source.behind_since) {
    return (
      <span className="services-admin__name">
        <StatusBadge tone="warn">{t("media:insights.sources.behind")}</StatusBadge>
        <span className="admin-muted">
          {t("media:insights.sources.behindSince", { date: format.dateTime(source.behind_since) })}
        </span>
      </span>
    );
  }
  if (source.mode === "backfill") {
    return (
      <span className="insights-source-state">
        <StatusBadge tone="info">{t("media:insights.sources.backfill")}</StatusBadge>
        {p.total ? (
          <span className="admin-muted">
            {t("media:insights.sources.paused", { percent: format.percent((p.done ?? 0) / p.total) })}
          </span>
        ) : null}
      </span>
    );
  }
  return <StatusBadge tone="ok">{t("media:insights.sources.live")}</StatusBadge>;
}

export default function MediaOverviewAdmin() {
  const t = useT();
  const format = useFormat();
  const kindLabel = useKind();
  const syncs = useQuery({
    queryKey: ["admin", "sync", "overview"],
    queryFn: () =>
      api
        .GET("/api/v1/admin/sync/overview", { params: { query: { family: "media" } } })
        .then((r) => r.data as unknown as { services: SyncService[]; runs: SyncRun[] }),
    refetchInterval: (q) => (q.state.data?.services.some((s) => s.sync?.status === "running") ? FAST : SLOW),
  });
  const media = useQuery({
    queryKey: ["admin", "media", "overview"],
    queryFn: () => api.GET("/api/v1/admin/media/overview").then((r) => r.data as unknown as MediaOverview),
    refetchInterval: (q) => {
      const images = q.state.data?.images;
      return images && images.queued + images.running > 0 ? FAST : SLOW;
    },
  });
  const cards = useQuery({
    queryKey: ["admin", "cards", "overview"],
    queryFn: () => api.GET("/api/v1/admin/cards/overview").then((r) => r.data as unknown as CardsOverview),
    refetchInterval: SLOW,
    retry: false,
  });
  const history = useSources(true);
  const resync = useResync();
  const run = useRunNow();
  const data = media.data;
  const works = (data?.kinds ?? []).filter((k) => WORKS.has(k.kind));
  const titles = works.reduce((n, k) => n + k.total, 0);
  const running = (syncs.data?.services ?? []).filter((s) => s.sync?.status === "running").length;
  const cardsTotal = (cards.data?.cards ?? []).reduce((n, c) => n + c.total, 0);
  const byKind = new Map(works.map((k) => [k.kind, k.total]));
  const coverage = new Map<string, Array<{ scheme: string; count: number }>>();
  for (const c of data?.coverage ?? []) coverage.set(c.kind, [...(coverage.get(c.kind) ?? []), c]);
  return (
    <AdminPage
      icon="chart"
      title={t("media:overview.title")}
      description={t("media:overview.subtitle")}
      primary={
        <Button disabled={run.isPending} onClick={() => run.mutate("history")}>
          <Icon name="sync" size={16} />
          {t("media:insights.sources.runNow")}
        </Button>
      }
      secondary={
        <Link className="ds-button ds-button--ghost" to="/media/insights?scope=all">
          <Icon name="chart" size={16} />
          {t("media:sources.openStatistics")}
        </Link>
      }
    >
      {run.isSuccess ? (
        <p role="status" className="services-admin__ok">
          {t("media:insights.sources.queued")}
        </p>
      ) : null}
      {media.isError ? <AdminEmpty icon="lock" title={t("media:overview.unavailable")} /> : null}
      {data ? (
        <AdminStats
          label={t("media:overview.title")}
          stats={[
            {
              key: "titles",
              label: t("media:overview.stat.titles"),
              value: format.number(titles),
              icon: "film",
              tone: "info",
            },
            {
              key: "posters",
              label: t("media:overview.stat.posters"),
              value: format.percent(ratio(data.images.stored, data.images.with_image)),
              icon: "image",
              tone: data.images.stored >= data.images.with_image ? "ok" : "warn",
            },
            {
              key: "recent",
              label: t("media:overview.stat.recent"),
              value: format.number(data.recent.week),
              icon: "sparkles",
              tone: "info",
            },
            {
              key: "syncs",
              label: t("media:overview.stat.syncs"),
              value: format.number(running),
              icon: "sync",
              tone: running ? "info" : "neutral",
            },
            {
              key: "cards",
              label: t("media:overview.stat.cards"),
              value: cards.data ? format.number(cardsTotal) : "—",
              icon: "layers",
              tone: "neutral",
            },
          ]}
        />
      ) : null}
      <AdminGrid>
        {data ? (
          <AdminSection title={t("media:overview.kinds.title")} icon="film" flush>
            <AdminTable<KindRow>
              label={t("media:overview.kinds.title")}
              rows={data.kinds}
              rowKey={(k) => k.kind}
              empty={<p className="admin-muted admin-pad">{t("media:overview.empty")}</p>}
              columns={[
                {
                  key: "kind",
                  header: t("media:overview.kinds.kind"),
                  primary: true,
                  render: (k) => kindLabel(k.kind),
                },
                {
                  key: "total",
                  header: t("media:overview.kinds.total"),
                  render: (k) => format.number(k.total),
                },
                {
                  key: "available",
                  header: t("media:overview.kinds.available"),
                  render: (k) => format.percent(ratio(k.available, k.total)),
                },
                {
                  key: "posters",
                  header: t("media:overview.kinds.posters"),
                  render: (k) =>
                    k.with_image
                      ? `${format.percent(ratio(k.posters, k.with_image))} (${format.number(k.posters)})`
                      : "—",
                },
              ]}
            />
          </AdminSection>
        ) : null}
        {data ? (
          <AdminSection
            title={t("media:overview.coverage.title")}
            description={t("media:overview.coverage.hint")}
            icon="sparkles"
            actions={
              history.data?.metadata?.provider ? (
                <Button variant="secondary" disabled={run.isPending} onClick={() => run.mutate("metadata")}>
                  <Icon name="sparkles" size={16} />
                  {t("media:insights.sources.enrichNow")}
                </Button>
              ) : null
            }
          >
            {[...coverage.entries()].length ? (
              [...coverage.entries()].map(([kind, schemes]) => (
                <div key={kind} className="media-overview__coverage">
                  <h4>
                    {kindLabel(kind)} · {format.number(byKind.get(kind) ?? 0)}
                  </h4>
                  {schemes.map((s) => (
                    <Progress
                      key={s.scheme}
                      label={t("media:overview.coverage.row", {
                        name: SCHEMES[s.scheme] ?? s.scheme,
                        percent: format.percent(ratio(s.count, byKind.get(kind) ?? 0)),
                        titles: format.number(s.count),
                      })}
                      value={s.count}
                      max={Math.max(byKind.get(kind) ?? 0, 1)}
                    />
                  ))}
                </div>
              ))
            ) : (
              <p className="admin-muted">{t("media:overview.empty")}</p>
            )}
            {data.enrichment.map((e) => {
              const tried = e.found + e.missing + e.error;
              return (
                <Progress
                  key={e.provider}
                  label={t("media:overview.coverage.enrichment", {
                    name: e.name,
                    found: format.number(e.found),
                    missing: format.number(e.missing),
                    error: format.number(e.error),
                  })}
                  value={e.found}
                  max={Math.max(tried, 1)}
                />
              );
            })}
          </AdminSection>
        ) : null}
        <AdminSection
          title={t("media:overview.sync.title")}
          icon="sync"
          flush
          actions={
            <Link className="ds-button ds-button--ghost" to="/admin/services">
              <Icon name="server" size={16} />
              {t("media:overview.sync.services")}
            </Link>
          }
        >
          <AdminTable<SyncService>
            label={t("media:overview.sync.title")}
            rows={(syncs.data?.services ?? []).filter((s) => s.sync)}
            rowKey={(s) => s.service_id}
            empty={<p className="admin-muted admin-pad">{t("media:overview.sync.none")}</p>}
            columns={[
              {
                key: "name",
                header: t("media:overview.sync.service"),
                primary: true,
                render: (s) => <strong>{s.name}</strong>,
              },
              {
                key: "state",
                header: t("media:overview.sync.state"),
                render: (s) => <SyncState service={s} />,
              },
              {
                key: "last",
                header: t("media:overview.sync.last"),
                render: (s) =>
                  s.sync?.last_success_at
                    ? format.relative((Date.parse(s.sync.last_success_at) - Date.now()) / 1000)
                    : "—",
              },
              {
                key: "next",
                header: t("media:overview.sync.next"),
                render: (s) =>
                  s.sync?.next_run_at && s.sync.status !== "running"
                    ? format.relative((Date.parse(s.sync.next_run_at) - Date.now()) / 1000)
                    : "—",
              },
            ]}
          />
        </AdminSection>
        {data ? (
          <AdminSection title={t("media:overview.sources.title")} icon="server" flush>
            <ul className="admin-list">
              {data.sources.length ? (
                data.sources.map((s) => (
                  <li key={s.service_id}>
                    <span className="admin-list__main">
                      <strong>{s.name}</strong>
                      <span className="admin-muted">
                        {Object.entries(s.kinds)
                          .map(([kind, n]) => `${format.number(n)} ${kindLabel(kind).toLowerCase()}`)
                          .join(" · ")}
                      </span>
                    </span>
                  </li>
                ))
              ) : (
                <li className="admin-muted">{t("media:overview.empty")}</li>
              )}
            </ul>
          </AdminSection>
        ) : null}
        {data ? (
          <AdminSection
            title={t("media:overview.images.title")}
            description={t("media:overview.images.hint")}
            icon="image"
          >
            <Progress
              label={t("media:overview.images.stored", {
                stored: format.number(data.images.stored),
                total: format.number(data.images.with_image),
              })}
              value={data.images.stored}
              max={Math.max(data.images.with_image, 1)}
            />
            <p className="admin-muted" aria-live="polite">
              {data.images.queued + data.images.running
                ? t("media:overview.images.pending", { count: data.images.queued + data.images.running })
                : t("media:overview.images.idle")}
            </p>
            <CoversCatchUp />
          </AdminSection>
        ) : null}
        <AdminSection title={t("media:overview.cards.title")} icon="layers">
          {cards.data ? (
            <>
              {cards.data.sets.map((s) => (
                <Progress
                  key={`set:${s.kind}`}
                  label={t("media:overview.cards.sets", {
                    kind: kindLabel(s.kind),
                    present: format.number(s.present),
                    total: format.number(s.total),
                  })}
                  value={s.present}
                  max={Math.max(s.total, 1)}
                />
              ))}
              {cards.data.cards.map((c) => (
                <Progress
                  key={`card:${c.kind}`}
                  label={t("media:overview.cards.cards", {
                    kind: t(`media:overview.cards.kind.${c.kind}`),
                    pictured: format.number(c.pictured),
                    total: format.number(c.total),
                  })}
                  value={c.pictured}
                  max={Math.max(c.total, 1)}
                />
              ))}
              <p className="admin-muted">
                {t("media:overview.cards.owned", {
                  copies: format.number(cards.data.copies),
                  collectors: cards.data.collectors,
                  opened: format.number(cards.data.packs.opened),
                  given: format.number(cards.data.packs.given),
                })}
              </p>
            </>
          ) : (
            <p className="admin-muted">
              {t(cards.isError ? "media:overview.cards.unavailable" : "media:overview.loading")}
            </p>
          )}
        </AdminSection>
        <AdminSection
          title={t("media:overview.history.title")}
          description={t("media:insights.sources.hint")}
          icon="activity"
          flush
          span="full"
          actions={
            history.data?.unattributed ? (
              <Link className="ds-button ds-button--ghost" to="/admin/members?tab=accounts">
                <Icon name="link" size={16} />
                {t("media:overview.history.unattributed", { count: history.data.unattributed })}
              </Link>
            ) : null
          }
        >
          <AdminTable<Source>
            label={t("media:overview.history.title")}
            rows={history.data?.sources ?? []}
            rowKey={(s) => s.service_id}
            empty={<p className="admin-muted admin-pad">{t("media:insights.sources.none")}</p>}
            columns={[
              {
                key: "name",
                header: t("media:insights.sources.service"),
                primary: true,
                render: (s) => <strong>{s.name}</strong>,
              },
              {
                key: "state",
                header: t("media:insights.sources.state"),
                render: (s) => <HistoryState source={s} />,
              },
              {
                key: "items",
                header: t("media:insights.sources.items"),
                render: (s) => format.number(s.items),
              },
              {
                key: "last",
                header: t("media:insights.sources.last"),
                render: (s) =>
                  s.last_run_at ? format.relative((Date.parse(s.last_run_at) - Date.now()) / 1000) : "—",
              },
            ]}
            actions={(s) =>
              s.source === "history" ? (
                <Button
                  variant="ghost"
                  disabled={resync.isPending}
                  onClick={() => resync.mutate(s.service_id)}
                  aria-label={`${t("media:insights.sources.resync")} ${s.name}`}
                >
                  <Icon name="sync" size={16} />
                  {t("media:insights.sources.resync")}
                </Button>
              ) : null
            }
          />
        </AdminSection>
        <AdminSection
          title={t("media:overview.runs.title")}
          description={t("media:overview.runs.hint")}
          icon="clock"
          flush
          span="full"
        >
          <AdminTable<SyncRun>
            label={t("media:overview.runs.title")}
            rows={syncs.data?.runs ?? []}
            rowKey={(r) => r.id}
            empty={<p className="admin-muted admin-pad">{t("media:overview.runs.none")}</p>}
            columns={[
              {
                key: "when",
                header: t("media:overview.runs.when"),
                primary: true,
                render: (r) => format.relative((Date.parse(r.finished_at) - Date.now()) / 1000),
              },
              { key: "service", header: t("media:overview.sync.service"), render: (r) => r.service },
              {
                key: "changes",
                header: t("media:overview.runs.changes"),
                render: (r) =>
                  t("media:overview.runs.counts", {
                    added: format.number(r.added),
                    modified: format.number(r.modified),
                    removed: format.number(r.removed),
                  }),
              },
              {
                key: "status",
                header: t("media:overview.sync.state"),
                render: (r) =>
                  r.status === "succeeded" ? (
                    <StatusBadge tone={r.errored ? "warn" : "ok"}>{t("media:overview.runs.ok")}</StatusBadge>
                  ) : (
                    <span className="services-admin__name">
                      <StatusBadge tone="bad">{t("media:overview.runs.failed")}</StatusBadge>
                      {r.last_error ? <span className="admin-muted">{r.last_error}</span> : null}
                    </span>
                  ),
              },
            ]}
          />
        </AdminSection>
      </AdminGrid>
    </AdminPage>
  );
}

/** Issue 576: every stored cover checked (a file gone is forgotten) and every missing one fetched again,
 * what the portal shows first — after a restore without the images, or whenever covers are missing. */
function CoversCatchUp() {
  const t = useT();
  const client = useQueryClient();
  const run = useMutation({
    mutationFn: async () => (await api.POST("/api/v1/admin/media/images/catch-up")).data,
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin", "media", "overview"] }),
  });
  return (
    <div className="covers-catch-up">
      <Button variant="secondary" disabled={run.isPending || run.isSuccess} onClick={() => run.mutate()}>
        <Icon name="sync" size={16} />
        {t("media:overview.images.catchUp")}
      </Button>
      <span className="admin-muted" role="status">
        {run.isSuccess ? t("media:overview.images.catchUpStarted") : t("media:overview.images.catchUpHint")}
      </span>
      {run.isError ? (
        <span role="alert" className="admin-muted">
          {t("media:overview.images.catchUpFailed")}
        </span>
      ) : null}
    </div>
  );
}
