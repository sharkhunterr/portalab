import { type CSSProperties, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { imageUrl } from "../../media/api";
import { metadataImage } from "../../media/detail/Enrichment";
import {
  type Category,
  type Insights,
  LONG_PERIOD,
  useInsightCategories,
  useInsights,
  useLockedStatistics,
  useMeasures,
} from "../../media/insights/api";
import { AppTop } from "./home";
import { Chips, useApp } from "./ui";

/**
 * My statistics in the phone app (issue 548): over a period (a week, a month, three, the year, ever) and a
 * kind of media — the time spent and how it moves against the period before, what it went to, its course day
 * by day, when in the week, the titles, genres and people most watched, and the records. Every chart has its
 * figures in words or in a table for those who do not see it. The choices live in the address.
 */
const PERIODS = ["7d", "30d", "90d", "ytd", "all"] as const;
// the sections of this page the shop may sell (left out of the figures until unlocked), with their icon
const SOLD: Record<string, string> = { when: "clock", genres: "palette", people: "user", records: "trophy" };
const KIND_ORDER = ["movie", "episode", "live", "track", "book", "audiobook", "radio", "game"];

export function StatsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const locked = useLockedStatistics();
  const periods = PERIODS.filter((p) => !(locked.history && LONG_PERIOD.test(p)));
  const asked = params.get("period") ?? "30d";
  const period = (periods as readonly string[]).includes(asked) ? asked : "30d";
  const categories = (useInsightCategories().data ?? ["all"]).filter((c) => c !== "requests");
  const category = (params.get("category") ?? "all") as Category;
  const query = useInsights("me", category, period);
  const data = query.data;
  const set = (key: string, value: string, fallback: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <AppTop
        scrolled={scrolled}
        title={t("media:center.stats.title")}
        onBack={() => (window.history.length > 1 ? navigate(-1) : navigate("/app/me"))}
      >
        <Chips
          label={t("media:insights.period")}
          value={period}
          onChange={(value) => set("period", value, "30d")}
          options={periods.map((p) => ({ value: p, label: t(`media:center.stats.period.${p}`) }))}
        />
      </AppTop>
      <main className="mc-stats">
        {categories.length > 1 ? (
          <Chips
            label={t("media:insights.category")}
            value={category}
            onChange={(value) => set("category", value, "all")}
            options={categories.map((c) => ({
              value: c as Category,
              label: t(`media:insights.categories.${c}`),
            }))}
          />
        ) : null}
        {query.isPending ? (
          <div className="mc-stats__ghost" aria-busy="true">
            <span />
            <span />
            <span />
          </div>
        ) : !data || data.totals.plays === 0 ? (
          <div className="mc-empty">
            <Icon name="chart" size={30} />
            <p>{t("media:center.stats.empty")}</p>
          </div>
        ) : (
          <>
            <Hero data={data} />
            <Kinds data={data} />
            <Timeline data={data} />
            <Week data={data} />
            <TopTitles data={data} />
            <Ranked
              title={t("media:insights.genres")}
              rows={data.genres
                .slice(0, 6)
                .map((g) => ({ name: g.name, seconds: g.seconds, plays: g.plays }))}
            />
            <People data={data} />
            <Records data={data} />
            <Locked names={data.locked ?? []} />
          </>
        )}
      </main>
    </>
  );
}

function Hero({ data }: { data: Insights }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const before = data.previous?.seconds ?? 0;
  const delta = before > 0 ? (data.totals.seconds - before) / before : null;
  return (
    <section className="mc-stats__hero">
      <small>{t("media:center.stats.watched")}</small>
      <strong className="mc-stats__big">{measures.duration(data.totals.seconds)}</strong>
      {delta !== null ? (
        <span className="mc-stats__delta" data-trend={delta >= 0 ? "up" : "down"}>
          <Icon name={delta >= 0 ? "arrow-up" : "arrow-down"} size={14} />
          {t("media:center.stats.vsBefore", { percent: format.percent(Math.abs(delta)) })}
        </span>
      ) : null}
      <span className="mc-stats__facts">
        <span>
          <strong>{format.number(data.totals.plays)}</strong>
          <small>{t("media:center.stats.plays")}</small>
        </span>
        <span>
          <strong>{format.number(data.totals.works)}</strong>
          <small>{t("media:center.stats.titles")}</small>
        </span>
        <span>
          <strong>{format.number(data.totals.completed)}</strong>
          <small>{t("media:center.stats.completed")}</small>
        </span>
        <span>
          <strong>{format.number(data.totals.active_days)}</strong>
          <small>{t("media:center.stats.activeDays")}</small>
        </span>
      </span>
    </section>
  );
}

/** What the time went to: one bar cut by kind, and its legend with the figures. */
function Kinds({ data }: { data: Insights }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const rows = [...data.by_kind]
    .filter((k) => k.seconds > 0)
    .sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
  const total = rows.reduce((sum, k) => sum + k.seconds, 0);
  if (rows.length < 2 || total <= 0) return null;
  const label = (kind: string) => t(`media:insights.kind.${KIND_ORDER.includes(kind) ? kind : "other"}`);
  return (
    <section className="mc-stats__card" aria-label={t("media:center.stats.split")}>
      <h2 className="mc-row__title">{t("media:center.stats.split")}</h2>
      <div className="mc-stats__stack" aria-hidden="true">
        {rows.map((k) => (
          <span
            key={k.kind}
            data-kind={KIND_ORDER.includes(k.kind) ? k.kind : "other"}
            style={{ flexGrow: k.seconds }}
          />
        ))}
      </div>
      <ul className="mc-stats__legend">
        {rows.map((k) => (
          <li key={k.kind} data-kind={KIND_ORDER.includes(k.kind) ? k.kind : "other"}>
            <span className="mc-stats__swatch" aria-hidden="true" />
            <span>{label(k.kind)}</span>
            <strong>{measures.duration(k.seconds)}</strong>
            <small>{format.percent(k.seconds / total)}</small>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The time spent day by day (or week, month): columns, one touched tells its figure; a table for readers. */
function Timeline({ data }: { data: Insights }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const { locale } = useLocaleContext();
  const points = data.timeline.points.map((p) => ({
    date: p.date,
    seconds: Object.values(p.seconds).reduce((a, b) => a + b, 0),
  }));
  const [picked, setPicked] = useState<number | null>(null);
  if (points.length < 2) return null;
  const max = Math.max(1, ...points.map((p) => p.seconds));
  const when = (date: string) =>
    data.timeline.unit === "month"
      ? new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" }).format(
          new Date(date),
        )
      : format.date(date, "medium");
  const shown = picked !== null ? points[picked] : null;
  const best = points.reduce(
    (a, b) => (b.seconds > a.seconds ? b : a),
    points[0] ?? { date: "", seconds: 0 },
  );
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t(`media:center.stats.course.${data.timeline.unit}`)}</h2>
      <p className="mc-stats__caption" aria-live="polite">
        {shown
          ? `${when(shown.date)} — ${measures.duration(shown.seconds)}`
          : t("media:center.stats.peak", { when: when(best.date), time: measures.duration(best.seconds) })}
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
            <span style={{ blockSize: `${Math.max(p.seconds ? 4 : 0, (p.seconds / max) * 100)}%` }} />
          </button>
        ))}
      </div>
      <div className="mc-stats__axis" aria-hidden="true">
        <span>{when(points[0]?.date ?? "")}</span>
        <span>{when(points[points.length - 1]?.date ?? "")}</span>
      </div>
      <table className="mc-sr">
        <caption>{t(`media:center.stats.course.${data.timeline.unit}`)}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.date}>
              <th scope="row">{when(p.date)}</th>
              <td>{measures.duration(p.seconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** When in the week: days by hours, the busier the brighter — a table underneath. */
function Week({ data }: { data: Insights }) {
  const t = useT();
  const measures = useMeasures();
  const { locale } = useLocaleContext();
  if (!data.heatmap.length) return null;
  const cells = new Map(data.heatmap.map((c) => [`${c.weekday}-${c.hour}`, c]));
  const bySeconds = data.heatmap.some((c) => c.seconds > 0);
  const amount = (c: { seconds: number; plays: number }) => (bySeconds ? c.seconds : c.plays);
  const max = Math.max(1, ...data.heatmap.map(amount));
  const peak = data.heatmap.reduce((a, b) => (amount(b) > amount(a) ? b : a));
  const hours = Array.from({ length: 24 }, (_, h) => h);
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t("media:center.stats.when")}</h2>
      <p className="mc-stats__caption">
        {t("media:center.stats.mostly", {
          day: new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(
            new Date(Date.UTC(2024, 0, peak.weekday)), // 2024-01-01 is a Monday (ISO day 1)
          ),
          hour: peak.hour,
        })}
      </p>
      <table className="mc-heat">
        <caption className="mc-sr">{t("media:center.stats.when")}</caption>
        <thead>
          <tr>
            <th scope="col">
              <span className="mc-sr">{t("media:insights.weekday")}</span>
            </th>
            {hours.map((h) => (
              <th key={h} scope="col">
                {h % 6 === 0 ? h : <span className="mc-sr">{h}</span>}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[1, 2, 3, 4, 5, 6, 7].map((day) => (
            <tr key={day}>
              <th scope="row">{measures.weekday(day).slice(0, 1).toLocaleUpperCase()}</th>
              {hours.map((h) => {
                const cell = cells.get(`${day}-${h}`);
                const level = cell ? Math.max(0.12, amount(cell) / max) : 0;
                return (
                  <td
                    key={h}
                    style={{ "--mc-heat": level } as CSSProperties}
                    data-on={cell ? true : undefined}
                  >
                    <span className="mc-sr">{cell ? measures.duration(cell.seconds) : "—"}</span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function TopTitles({ data }: { data: Insights }) {
  const t = useT();
  const measures = useMeasures();
  const { open } = useApp();
  const works = data.top_works.slice(0, 10);
  if (!works.length) return null;
  return (
    <section className="mc-row" aria-label={t("media:insights.top")}>
      <h2 className="mc-row__title">{t("media:insights.top")}</h2>
      <div className="mc-row__track">
        {works.map((work, i) => {
          const poster = imageUrl(work.image_id) ?? metadataImage(work.poster_ref ?? null, "w342");
          const id = work.id;
          return (
            <button
              key={work.id ?? `${work.title}-${work.kind}-${work.year ?? ""}`}
              type="button"
              className="mc-top-title"
              disabled={!id}
              onClick={(event) => (id ? open({ id }, event.currentTarget) : undefined)}
            >
              <span className="mc-top-title__rank" aria-hidden="true">
                {i + 1}
              </span>
              <span className="mc-top-title__art">
                {poster ? <img src={poster} alt="" loading="lazy" /> : <Icon name="film" size={24} />}
              </span>
              <span className="mc-top-title__text">
                <strong>{work.title}</strong>
                <small>{measures.duration(work.seconds)}</small>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

function Ranked({
  title,
  rows,
}: {
  title: string;
  rows: Array<{ name: string; seconds: number; plays: number }>;
}) {
  const measures = useMeasures();
  const t = useT();
  if (!rows.length) return null;
  const bySeconds = rows.some((r) => r.seconds > 0);
  const value = (r: { seconds: number; plays: number }) => (bySeconds ? r.seconds : r.plays);
  const max = Math.max(1, ...rows.map(value));
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{title}</h2>
      <ol className="mc-ranked">
        {rows.map((r) => (
          <li key={r.name}>
            <span className="mc-ranked__name">{r.name}</span>
            <span className="mc-ranked__value">
              {bySeconds ? measures.duration(r.seconds) : t("media:insights.plays", { count: r.plays })}
            </span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(value(r) / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function People({ data }: { data: Insights }) {
  const t = useT();
  const measures = useMeasures();
  const people = data.people.slice(0, 12);
  if (!people.length) return null;
  return (
    <section className="mc-row" aria-label={t("media:insights.people")}>
      <h2 className="mc-row__title">{t("media:insights.people")}</h2>
      <ul className="mc-cast__row mc-stats__people">
        {people.map((person) => {
          const src = person.image ? metadataImage(person.image, "w185") : null;
          return (
            <li key={person.name} className="mc-person">
              <span className="mc-person__face">
                {src ? (
                  <img src={src} alt="" loading="lazy" />
                ) : (
                  person.name
                    .split(/\s+/)
                    .map((w) => w[0])
                    .join("")
                    .slice(0, 2)
                    .toUpperCase()
                )}
              </span>
              <strong>{person.name}</strong>
              <small>{measures.duration(person.seconds)}</small>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Records({ data }: { data: Insights }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const r = data.records;
  const tiles = [
    r.longest
      ? {
          key: "longest",
          icon: "hourglass",
          value: measures.duration(r.longest.seconds),
          label: t("media:insights.records.longest"),
          hint: r.longest.parent_title ?? r.longest.title,
        }
      : null,
    r.busiest_day
      ? {
          key: "busiest",
          icon: "calendar",
          value: measures.duration(r.busiest_day.seconds),
          label: t("media:insights.records.busiest"),
          hint: format.date(r.busiest_day.date, "medium"),
        }
      : null,
    r.best_streak
      ? {
          key: "streak",
          icon: "flame",
          value: t("media:insights.daysCount", { count: r.best_streak }),
          label: t("media:insights.records.streak"),
          hint: null,
        }
      : null,
    r.completed
      ? {
          key: "completed",
          icon: "check",
          value: format.number(r.completed),
          label: t("media:insights.records.completed"),
          hint: r.first_at
            ? t("media:insights.records.since", { date: format.date(r.first_at, "medium") })
            : null,
        }
      : null,
  ].filter((x): x is NonNullable<typeof x> => x !== null);
  if (!tiles.length) return null;
  return (
    <section className="mc-stats__records" aria-label={t("media:insights.records.title")}>
      <h2 className="mc-row__title">{t("media:insights.records.title")}</h2>
      <ul>
        {tiles.map((tile) => (
          <li key={tile.key} data-record={tile.key}>
            <Icon name={tile.icon} size={20} />
            <strong>{tile.value}</strong>
            <span>{tile.label}</span>
            {tile.hint ? <small>{tile.hint}</small> : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What the shop sells of this page and I have not unlocked: named, and the way to it. */
function Locked({ names }: { names: string[] }) {
  const t = useT();
  const navigate = useNavigate();
  const sold = names.filter((name) => name in SOLD);
  if (!sold.length) return null;
  return (
    <section className="mc-stats__card mc-stats__locked">
      <h2 className="mc-row__title">{t("media:center.stats.locked")}</h2>
      <ul>
        {sold.map((name) => (
          <li key={name}>
            <Icon name={SOLD[name] ?? "lock"} size={18} />
            <span>{t(`media:insights.locked.${name}`)}</span>
            <Icon name="lock" size={15} />
          </li>
        ))}
      </ul>
      <p className="mc-muted">{t("media:center.stats.lockedHint")}</p>
      <button type="button" className="mc-button" onClick={() => navigate("/marketplace?type=statistic")}>
        <Icon name="shop" size={17} />
        {t("media:insights.locked.toShop")}
      </button>
    </section>
  );
}
