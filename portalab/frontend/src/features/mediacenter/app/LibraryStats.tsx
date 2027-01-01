import { useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useBytes } from "../../../i18n/format/useBytes";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { imageUrl } from "../../media/api";
import { useStorage } from "../../media/connections/api";
import { DiskBar } from "../../media/connections/Storage";
import { type Category, type LibraryStats, useLibraryInsights } from "../../media/insights/api";
import { useApp } from "./ui";

/**
 * The « Serveur » statistics (issue 652): the libraries themselves rather than what was played — how many
 * titles of each kind, what came in over the period (against the one before), the genres they hold, the years
 * they came out, how much of them the member, their household and the community discovered, and the last ones
 * in. Every chart tells its figures in words or a table for those who do not see it.
 */
const KIND_ORDER = ["movie", "series", "book", "audiobook", "game", "album"];
// a library's kinds take the colours and names of what is played of them (a series' episodes, an album's tracks)
const SHOWN_AS: Record<string, string> = { series: "episode", album: "track" };
const shownAs = (kind: string) => SHOWN_AS[kind] ?? (KIND_ORDER.includes(kind) ? kind : "other");
const rank = (kind: string) => {
  const at = KIND_ORDER.indexOf(kind);
  return at < 0 ? KIND_ORDER.length : at;
};

export function LibraryStatsView({ category, period }: { category: Category; period: string }) {
  const t = useT();
  const query = useLibraryInsights(category, period);
  const data = query.data;
  if (query.isPending)
    return (
      <div className="mc-stats__ghost" aria-busy="true">
        <span />
        <span />
        <span />
      </div>
    );
  if (!data || data.totals.titles === 0)
    return (
      <div className="mc-empty">
        <Icon name="chart" size={30} />
        <p>{t("media:center.library.empty")}</p>
      </div>
    );
  return (
    <>
      <Hero data={data} />
      <Kinds data={data} />
      <Additions data={data} />
      {category === "all" ? <Disk period={period} /> : null}
      <Discovered data={data} />
      <Genres data={data} />
      <Platforms data={data} />
      <Years data={data} />
      <Recent data={data} />
    </>
  );
}

function Hero({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const { titles, added, added_before: before, played } = data.totals;
  const delta = before ? (added - before) / before : null;
  const mine = data.coverage.reduce((sum, row) => sum + row.me, 0);
  return (
    <section className="mc-stats__hero">
      <small>{t("media:center.library.inLibrary")}</small>
      <strong className="mc-stats__big">{t("media:insights.titlesCount", { count: titles })}</strong>
      {delta !== null ? (
        <span className="mc-stats__delta" data-trend={delta >= 0 ? "up" : "down"}>
          <Icon name={delta >= 0 ? "arrow-up" : "arrow-down"} size={14} />
          {t("media:center.library.addedVsBefore", { percent: format.percent(Math.abs(delta)) })}
        </span>
      ) : null}
      <span className="mc-stats__facts">
        <span>
          <strong>{format.number(added)}</strong>
          <small>{t("media:center.library.added")}</small>
        </span>
        <span>
          <strong>{format.number(data.totals.genres)}</strong>
          <small>{t("media:center.library.genres")}</small>
        </span>
        <span>
          <strong>{format.percent(mine / titles)}</strong>
          <small>{t("media:center.library.byMe")}</small>
        </span>
        <span>
          <strong>{format.percent(played / titles)}</strong>
          <small>{t("media:center.library.byCommunity")}</small>
        </span>
      </span>
    </section>
  );
}

/** Issue 682 — what the library takes on the server's disk, kind by kind. */
function Disk({ period }: { period: string }) {
  const t = useT();
  const bytes = useBytes();
  const data = useStorage("me", period).data;
  if (!data?.library.bytes) return null;
  const max = Math.max(...data.library.by_kind.map((k) => k.bytes));
  return (
    <section className="mc-stats__card" aria-label={t("media:connections.disk.library_title")}>
      <h2 className="mc-row__title">{t("media:connections.disk.library_title")}</h2>
      <DiskBar data={data} whose="me" />
      <ol className="mc-ranked">
        {data.library.by_kind.map((k) => (
          <li key={k.kind}>
            <span className="mc-ranked__name">{t(`media:insights.kind.${shownAs(k.kind)}`)}</span>
            <span className="mc-ranked__value">{bytes(k.bytes)}</span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(k.bytes / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** What the libraries hold: one bar cut by kind, and its legend with the figures. */
function Kinds({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const rows = [...data.by_kind].filter((k) => k.titles > 0).sort((a, b) => rank(a.kind) - rank(b.kind));
  if (rows.length < 2) return null;
  return (
    <section className="mc-stats__card" aria-label={t("media:center.library.kinds")}>
      <h2 className="mc-row__title">{t("media:center.library.kinds")}</h2>
      <div className="mc-stats__stack" aria-hidden="true">
        {rows.map((k) => (
          <span key={k.kind} data-kind={shownAs(k.kind)} style={{ flexGrow: k.titles }} />
        ))}
      </div>
      <ul className="mc-stats__legend">
        {rows.map((k) => (
          <li key={k.kind} data-kind={shownAs(k.kind)}>
            <span className="mc-stats__swatch" aria-hidden="true" />
            <span>{t(`media:insights.kind.${shownAs(k.kind)}`)}</span>
            <strong>{format.number(k.titles)}</strong>
            <small>{format.percent(k.titles / data.totals.titles)}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What came in, day by day (or week, month), each column cut by kind; one touched tells its figures. */
function Additions({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const { locale } = useLocaleContext();
  const [picked, setPicked] = useState<number | null>(null);
  const { unit, points: raw } = data.added;
  if (raw.length < 2) return null;
  const points = raw.map((p) => ({
    date: p.date,
    total: p.titles,
    parts: Object.entries(p.by_kind)
      .filter(([, n]) => n > 0)
      .sort(([a], [b]) => rank(a) - rank(b))
      .map(([kind, n]) => ({ kind, value: n })),
  }));
  const max = Math.max(1, ...points.map((p) => p.total));
  const when = (date: string) =>
    unit === "month"
      ? new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" }).format(
          new Date(date),
        )
      : format.date(date, "medium");
  const count = (n: number) => t("media:insights.titlesCount", { count: n });
  const told = (p: (typeof points)[number]) =>
    p.parts
      .map((part) => `${t(`media:insights.kind.${shownAs(part.kind)}`)} ${format.number(part.value)}`)
      .join(" · ");
  const best = points.reduce((a, b) => (b.total > a.total ? b : a));
  const shown = picked !== null ? points[picked] : null;
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t(`media:center.library.course.${unit}`)}</h2>
      <p className="mc-stats__caption" aria-live="polite">
        {shown
          ? `${when(shown.date)} — ${count(shown.total)}${shown.parts.length > 1 ? ` (${told(shown)})` : ""}`
          : best.total
            ? t("media:center.library.peak", { when: when(best.date), amount: count(best.total) })
            : t("media:center.library.none")}
      </p>
      <div className="mc-stats__columns" aria-hidden="true" onPointerLeave={() => setPicked(null)}>
        {points.map((p, i) => (
          <button
            key={p.date}
            type="button"
            tabIndex={-1}
            data-picked={picked === i || undefined}
            onPointerEnter={() => setPicked(i)}
            onClick={() => setPicked(picked === i ? null : i)}
          >
            <span
              className="mc-stats__column"
              style={{ blockSize: `${Math.max(p.total ? 4 : 0, (p.total / max) * 100)}%` }}
            >
              {p.parts.map((part) => (
                <span key={part.kind} data-kind={shownAs(part.kind)} style={{ flexGrow: part.value }} />
              ))}
            </span>
          </button>
        ))}
      </div>
      <div className="mc-stats__axis" aria-hidden="true">
        <span>{when(points[0]?.date ?? "")}</span>
        <span>{when(points[points.length - 1]?.date ?? "")}</span>
      </div>
      <table className="mc-sr">
        <caption>{t(`media:center.library.course.${unit}`)}</caption>
        <tbody>
          {points
            .filter((p) => p.total > 0)
            .map((p) => (
              <tr key={p.date}>
                <th scope="row">{when(p.date)}</th>
                <td>
                  {count(p.total)}
                  {p.parts.length > 1 ? ` (${told(p)})` : ""}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </section>
  );
}

/** How much of each kind the member, their household and the community played at least once. */
function Discovered({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const rows = [...data.coverage].filter((r) => r.titles > 0).sort((a, b) => rank(a.kind) - rank(b.kind));
  if (!rows.length) return null;
  const household = rows.some((r) => r.household !== null);
  const who: Array<"me" | "household" | "community"> = [
    "me",
    ...(household ? (["household"] as const) : []),
    "community",
  ];
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t("media:center.library.discovered")}</h2>
      <p className="mc-stats__caption">{t("media:center.library.discoveredHint")}</p>
      <ul className="mc-library__shares">
        {rows.map((row) => (
          <li key={row.kind} data-kind={shownAs(row.kind)}>
            <span className="mc-library__kind">
              <span className="mc-stats__swatch" aria-hidden="true" />
              {t(`media:insights.kind.${shownAs(row.kind)}`)}
              <small>{t("media:insights.titlesCount", { count: row.titles })}</small>
            </span>
            {who.map((key) => {
              const done = row[key] ?? 0;
              const share = done / row.titles;
              return (
                <span key={key} className="mc-library__share" data-who={key}>
                  <span className="mc-library__who">{t(`media:center.library.who.${key}`)}</span>
                  <span className="mc-library__meter" aria-hidden="true">
                    <span style={{ inlineSize: `${Math.min(100, share * 100)}%` }} />
                  </span>
                  <strong>{format.percent(share)}</strong>
                  <span className="mc-sr">
                    {t("media:center.library.outOf", { done, total: row.titles })}
                  </span>
                </span>
              );
            })}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Genres({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  if (!data.genres.length) return null;
  const max = Math.max(1, ...data.genres.map((g) => g.titles));
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t("media:center.library.genresTitle")}</h2>
      <ol className="mc-ranked">
        {data.genres.map((g) => (
          <li key={g.name}>
            <span className="mc-ranked__name">{g.name}</span>
            <span className="mc-ranked__value">
              {format.number(g.titles)}
              {g.added && data.period.start ? (
                <small className="mc-library__new">{t("media:center.library.new", { count: g.added })}</small>
              ) : null}
            </span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(g.titles / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** When the titles came out: by decade, the busiest year told. */
function Years({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  if (!data.years.length) return null;
  const decades = new Map<number, number>();
  for (const y of data.years)
    decades.set(Math.floor(y.year / 10) * 10, (decades.get(Math.floor(y.year / 10) * 10) ?? 0) + y.titles);
  const rows = [...decades.entries()].sort(([a], [b]) => a - b);
  const max = Math.max(1, ...rows.map(([, n]) => n));
  const peak = data.years.reduce((a, b) => (b.titles > a.titles ? b : a));
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t("media:center.library.years")}</h2>
      <p className="mc-stats__caption">
        {t("media:center.library.busiestYear", {
          year: peak.year,
          amount: t("media:insights.titlesCount", { count: peak.titles }),
        })}
      </p>
      <ol className="mc-ranked">
        {rows.map(([decade, n]) => (
          <li key={decade}>
            <span className="mc-ranked__name">{t("media:center.stats.decade", { decade })}</span>
            <span className="mc-ranked__value">{format.number(n)}</span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(n / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Recent({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  const { open } = useApp();
  if (!data.recent.length) return null;
  return (
    <section className="mc-row" aria-label={t("media:center.library.recent")}>
      <h2 className="mc-row__title">{t("media:center.library.recent")}</h2>
      <div className="mc-row__track">
        {data.recent.map((work) => {
          const poster = imageUrl(work.image_id ?? null);
          return (
            <button
              key={work.id}
              type="button"
              className="mc-top-title"
              onClick={(event) => open({ id: work.id }, event.currentTarget)}
            >
              <span className="mc-top-title__art">
                {poster ? <img src={poster} alt="" loading="lazy" /> : <Icon name="film" size={24} />}
              </span>
              <span className="mc-top-title__text">
                <strong>{work.title}</strong>
                <small>{format.date(work.at, "medium")}</small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** The games' consoles and systems, the best stocked first. */
function Platforms({ data }: { data: LibraryStats }) {
  const t = useT();
  const format = useFormat();
  if (data.platforms.length < 2) return null;
  const max = Math.max(1, ...data.platforms.map((p) => p.titles));
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t("media:center.library.platforms")}</h2>
      <ol className="mc-ranked">
        {data.platforms.map((p) => (
          <li key={p.name}>
            <span className="mc-ranked__name">{p.name}</span>
            <span className="mc-ranked__value">{format.number(p.titles)}</span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(p.titles / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
