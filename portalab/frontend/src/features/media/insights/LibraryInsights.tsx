import { Link } from "react-router";
import { AdminEmpty, AdminGrid, AdminSection, AdminStats } from "../../../design-system/admin/AdminKit";
import { BarsChart } from "../../../design-system/charts/Charts";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { uiLocale } from "../../../i18n/format/uiLocale";
import { useBytes } from "../../../i18n/format/useBytes";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../api";
import { useStorage } from "../connections/api";
import { DiskBar } from "../connections/Storage";
import { KIND_ICONS } from "../MediaGrid";
import { type Category, type LibraryStats, useLibraryInsights } from "./api";
import { Bars, Trend } from "./InsightBars";

/**
 * The « Serveur » statistics of the portal's page (issue 652, as in the app): the libraries themselves — their
 * titles by kind, what came in over the period against the one before, the genres and consoles they hold, the
 * years their titles came out, how much of them the member, their household and the community discovered,
 * and the latest arrivals. The charts have their figures in words for those who do not see them.
 */
const KIND_ORDER = ["movie", "series", "book", "audiobook", "game", "album"];
// a library's kinds take the colours and names of what is played of them (a series' episodes, an album's tracks)
const SHOWN_AS: Record<string, string> = { series: "episode", album: "track" };
const shownAs = (kind: string) => SHOWN_AS[kind] ?? (KIND_ORDER.includes(kind) ? kind : "other");
const rank = (kind: string) => {
  const at = KIND_ORDER.indexOf(kind);
  return at < 0 ? KIND_ORDER.length : at;
};
const WHO = ["me", "household", "community"] as const;

/** Issue 682 — what the library takes on the server's disk, kind by kind. */
function LibraryDisk({ period }: { period: string }) {
  const t = useT();
  const bytes = useBytes();
  const data = useStorage("me", period).data;
  if (!data?.library.bytes) return null;
  return (
    <AdminSection title={t("media:connections.disk.library_title")} icon="hard-drive">
      <DiskBar data={data} whose="me" />
      <Bars
        rows={data.library.by_kind.map((k) => ({
          key: k.kind,
          label: t(`media:insights.kind.${shownAs(k.kind)}`),
          amount: k.bytes,
          hint: t("media:insights.titlesCount", { count: k.titles }),
        }))}
        value={(n) => bytes(n)}
      />
    </AdminSection>
  );
}

export function LibraryInsights({ category, period }: { category: Category; period: string }) {
  const t = useT();
  const format = useFormat();
  const query = useLibraryInsights(category, period);
  const data = query.data;
  if (query.isPending) return <FunctionalState state="loading" />;
  if (query.isError || !data) return <FunctionalState state="error" onRetry={() => query.refetch()} />;
  if (data.totals.titles === 0) return <AdminEmpty icon="chart" title={t("media:insights.library.empty")} />;
  const { titles, added, added_before: before, played } = data.totals;
  const mine = data.coverage.reduce((sum, row) => sum + row.me, 0);
  const kinds = [...data.by_kind].filter((k) => k.titles > 0).sort((a, b) => rank(a.kind) - rank(b.kind));
  const decades = new Map<number, number>();
  for (const y of data.years) {
    const decade = Math.floor(y.year / 10) * 10;
    decades.set(decade, (decades.get(decade) ?? 0) + y.titles);
  }
  const busiest = data.years.length ? data.years.reduce((a, b) => (b.titles > a.titles ? b : a)) : null;
  const titlesOf = (count: number) => t("media:insights.titlesCount", { count });
  return (
    <>
      <AdminStats
        label={t("media:insights.scope.library")}
        stats={[
          {
            key: "titles",
            label: t("media:insights.library.stat.titles"),
            value: format.number(titles),
            hint: t("media:insights.library.genresCount", { count: data.totals.genres }),
            icon: "layers",
            tone: "info",
          },
          {
            key: "added",
            label: t("media:insights.library.stat.added"),
            value: format.number(added),
            hint: before !== null ? <Trend now={added} before={before} /> : undefined,
            icon: "plus",
            tone: "info",
          },
          {
            key: "mine",
            label: t("media:insights.library.stat.mine"),
            value: format.percent(mine / titles),
            hint: t("media:insights.library.outOf", {
              done: format.number(mine),
              total: format.number(titles),
            }),
            icon: "user",
            tone: "neutral",
          },
          {
            key: "community",
            label: t("media:insights.library.stat.community"),
            value: format.percent(played / titles),
            hint: t("media:insights.library.outOf", {
              done: format.number(played),
              total: format.number(titles),
            }),
            icon: "users",
            tone: "neutral",
          },
        ]}
      />
      <AdminGrid>
        <AdminSection title={t("media:insights.library.added")} icon="chart" span="full">
          <Additions data={data} />
        </AdminSection>
        {kinds.length > 1 ? (
          <AdminSection title={t("media:insights.library.kinds")} icon="list">
            <Bars
              rows={kinds.map((k) => ({
                key: k.kind,
                label: t(`media:insights.kind.${shownAs(k.kind)}`),
                amount: k.titles,
                hint: format.percent(k.titles / titles),
              }))}
              value={format.number}
            />
          </AdminSection>
        ) : null}
        {category === "all" ? <LibraryDisk period={period} /> : null}
        <AdminSection
          title={t("media:insights.library.discovered")}
          description={t("media:insights.library.discoveredHint")}
          icon="eye"
        >
          <Discovered data={data} />
        </AdminSection>
        {data.genres.length ? (
          <AdminSection title={t("media:insights.library.genres")} icon="palette">
            <Bars
              rows={data.genres.map((g) => ({
                key: g.name,
                label: g.name,
                amount: g.titles,
                ...(g.added && data.period.start
                  ? { hint: t("media:insights.library.new", { count: g.added }) }
                  : {}),
              }))}
              value={format.number}
            />
          </AdminSection>
        ) : null}
        {data.platforms.length > 1 ? (
          <AdminSection title={t("media:insights.library.platforms")} icon="gamepad">
            <Bars
              rows={data.platforms.map((p) => ({ key: p.name, label: p.name, amount: p.titles }))}
              value={format.number}
            />
          </AdminSection>
        ) : null}
        {busiest ? (
          <AdminSection
            title={t("media:insights.library.years")}
            description={t("media:insights.library.busiestYear", {
              year: busiest.year,
              amount: titlesOf(busiest.titles),
            })}
            icon="calendar"
          >
            <Bars
              rows={[...decades.entries()]
                .sort(([a], [b]) => a - b)
                .map(([decade, n]) => ({
                  key: String(decade),
                  label: t("media:insights.decade", { decade }),
                  amount: n,
                }))}
              value={format.number}
            />
          </AdminSection>
        ) : null}
        {data.recent.length ? (
          <AdminSection title={t("media:insights.library.recent")} icon="sparkles" span="full" flush>
            <ol className="insights-posters">
              {data.recent.map((work) => {
                const poster = imageUrl(work.image_id ?? null);
                return (
                  <li key={work.id} className="insights-poster">
                    <Link to={`/media/${work.id}`}>
                      <span className="insights-poster__art">
                        {poster ? (
                          <img src={poster} alt="" loading="lazy" />
                        ) : (
                          <Icon name={KIND_ICONS[work.kind] ?? "film"} size={28} />
                        )}
                      </span>
                      <span className="insights-poster__title">{work.title}</span>
                      <span className="insights-poster__meta">{format.date(work.at)}</span>
                    </Link>
                  </li>
                );
              })}
            </ol>
          </AdminSection>
        ) : null}
      </AdminGrid>
    </>
  );
}

/** What came in, by day (or week, month), stacked by kind. */
function Additions({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const { unit, points } = data.added;
  const present = KIND_ORDER.filter((kind) => points.some((p) => (p.by_kind[kind] ?? 0) > 0));
  if (!present.length) return <AdminEmpty icon="chart" title={t("media:insights.library.none")} />;
  const series = present.map((kind) => ({
    key: kind,
    label: t(`media:insights.kind.${shownAs(kind)}`),
    color: `var(--kind-${shownAs(kind)})`,
  }));
  const rows = points.map((p) => ({
    label: p.date,
    ...Object.fromEntries(present.map((kind) => [kind, p.by_kind[kind] ?? 0])),
  }));
  const label = (iso: string) =>
    unit === "month"
      ? new Date(iso).toLocaleDateString(uiLocale(), { month: "short", year: "2-digit", timeZone: "UTC" })
      : format.date(iso, "short");
  return (
    <figure className="insights-chart">
      <BarsChart
        data={rows}
        x="label"
        stacked
        height={240}
        legend={false}
        xFormat={label}
        format={(value) => t("media:insights.titlesCount", { count: value })}
        series={series}
      />
      <figcaption className="insights-legend">
        {series.map((s) => (
          <span key={s.key} className="insights-legend__item" data-kind={shownAs(s.key)}>
            {s.label}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}

/** Per kind, the share the member, their household and the community played at least once. */
function Discovered({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const rows = [...data.coverage].filter((r) => r.titles > 0).sort((a, b) => rank(a.kind) - rank(b.kind));
  if (!rows.length) return <AdminEmpty icon="eye" title={t("media:insights.none")} />;
  return (
    <div className="insights-discovered">
      {rows.map((row) => (
        <div key={row.kind}>
          <h3 className="insights-discovered__kind">
            {t(`media:insights.kind.${shownAs(row.kind)}`)}
            <span className="admin-muted"> · {t("media:insights.titlesCount", { count: row.titles })}</span>
          </h3>
          <Bars
            max={1}
            rows={WHO.filter((who) => who !== "household" || row.household !== null).map((who) => {
              const done = row[who] ?? 0;
              return {
                key: who,
                label: t(`media:insights.library.who.${who}`),
                amount: done / row.titles,
                hint: t("media:insights.library.outOf", {
                  done: format.number(done),
                  total: format.number(row.titles),
                }),
              };
            })}
            value={format.percent}
          />
        </div>
      ))}
    </div>
  );
}
