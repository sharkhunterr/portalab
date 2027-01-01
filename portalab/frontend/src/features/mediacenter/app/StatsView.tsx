import { type CSSProperties, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { useMe } from "../../auth/useAuth";
import { imageUrl } from "../../media/api";
import { useVersus } from "../../media/connections/api";
import { Versus } from "../../media/connections/Versus";
import { metadataImage } from "../../media/detail/Enrichment";
import {
  type Category,
  INSIGHT_SECTIONS,
  type Insights,
  LONG_PERIOD,
  type Scope,
  useInsightCategories,
  useInsights,
  useLockedStatistics,
  useMeasures,
} from "../../media/insights/api";
import {
  CastingTab,
  PlaybackTab,
  ProductionTab,
  ProfileTab,
  RequestsTab,
} from "../../media/insights/DeepTabs";
import { ActivityStats, useMyActivity } from "./activity";
import { AppTop } from "./home";
import { LibraryStatsView } from "./LibraryStats";
import { PersonFace } from "./person";
import "../../media/insights/insights.css";
import { StatsStreaks } from "./streaks";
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
  // whose figures: mine, my household's (032), the community's (unless the shop sells it) — or (issue 652)
  // the libraries' own, « Serveur »
  const household = (useMe().data?.household_profiles ?? 0) > 0;
  const askedScope = params.get("scope");
  const library = askedScope === "library";
  const scope: Scope =
    askedScope === "all" && !locked.server
      ? "all"
      : askedScope === "household" && household
        ? "household"
        : "me";
  const scopes: Array<Scope | "library"> = [
    "me",
    ...(household ? (["household"] as const) : []),
    ...(locked.server ? [] : (["all"] as const)),
    "library",
  ];
  // « My activity » (the portal's /statistics/me): my life on the portal, after the media kinds and requests
  const activity = useMyActivity().length > 0;
  const categories = [...(useInsightCategories().data ?? ["all"]), ...(activity ? ["activity"] : [])].filter(
    // the libraries hold no live TV nor radio, and neither requests nor my activity are theirs
    (c) => !library || !["live", "radio", "requests", "activity"].includes(c),
  );
  const askedCategory = params.get("category") ?? "all";
  const category = (categories.includes(askedCategory) ? askedCategory : "all") as
    | Category
    | "requests"
    | "activity";
  const requests = category === "requests";
  const mine = category === "activity"; // mine alone: no household's nor server's
  // the portal's deeper tabs (casting, production, playback, profile) for the categories that have them
  const sections =
    requests || mine || library ? [] : (INSIGHT_SECTIONS[category as Category] ?? ["overview"]);
  const askedTab = params.get("tab") ?? "overview";
  const section = sections.includes(askedTab) && !locked.tab(askedTab) ? askedTab : "overview";
  const query = useInsights(
    scope,
    category as Category,
    period,
    !requests && !mine && !library && section === "overview",
  );
  const data = query.data;
  const set = (key: string, value: string, fallback: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value === fallback) next.delete(key);
        else next.set(key, value);
        if (key === "category") next.delete("tab");
        return next;
      },
      { replace: true },
    );
  const deep = { scope, category: category as Category, period };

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
        {scopes.length > 1 && !mine ? (
          <fieldset className="mc-segments mc-stats__scopes">
            <legend className="mc-sr">{t("media:center.stats.whose")}</legend>
            {scopes.map((value) => (
              <button
                key={value}
                type="button"
                className="mc-segment"
                aria-pressed={library ? value === "library" : value === scope}
                onClick={() => set("scope", value, "me")}
              >
                {t(`media:insights.scope.${value}`)}
              </button>
            ))}
          </fieldset>
        ) : null}
        {categories.length > 1 ? (
          <Chips
            label={t("media:insights.category")}
            value={category}
            onChange={(value) => set("category", value, "all")}
            options={categories.map((c) => ({
              value: c as Category | "requests" | "activity",
              label: t(`media:insights.categories.${c}`),
            }))}
          />
        ) : null}
        {sections.filter((key) => key === "overview" || !locked.tab(key)).length > 1 ? (
          <Chips
            label={t("media:deep.tabs.label")}
            value={section}
            onChange={(value) => set("tab", value, "overview")}
            options={sections
              .filter((key) => key === "overview" || !locked.tab(key))
              .map((key) => ({ value: key, label: t(`media:deep.tabs.${key}`) }))}
          />
        ) : null}
        {library ? (
          <LibraryStatsView category={category as Category} period={period} />
        ) : mine ? (
          <ActivityStats period={period} />
        ) : requests ? (
          <div className="mc-stats__deep">
            <RequestsTab period={period} scope={scope} />
          </div>
        ) : section !== "overview" ? (
          <div className="mc-stats__deep">
            {section === "casting" ? <CastingTab {...deep} /> : null}
            {section === "production" ? <ProductionTab {...deep} /> : null}
            {section === "playback" ? <PlaybackTab {...deep} /> : null}
            {section === "profile" ? <ProfileTab {...deep} /> : null}
          </div>
        ) : query.isPending ? (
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
            {scope === "me" ? <AmongOthers category={category as Category} period={period} /> : null}
            <TopTitles data={data} />
            <Ranked
              title={t("media:insights.genres")}
              rows={data.genres
                .slice(0, 6)
                .map((g) => ({ name: g.name, seconds: g.seconds, plays: g.plays }))}
            />
            <People data={data} />
            <Ranked
              title={t("media:insights.decades")}
              rows={[...data.decades]
                .sort((a, b) => a.decade - b.decade)
                .map((d) => ({
                  name: t("media:center.stats.decade", { decade: d.decade }),
                  seconds: d.seconds,
                  plays: d.plays,
                }))}
            />
            {data.platforms?.length ? (
              <Ranked
                title={t("media:insights.platforms")}
                rows={data.platforms
                  .slice(0, 6)
                  .map((p) => ({ name: p.name, seconds: p.seconds, plays: p.plays }))}
              />
            ) : null}
            <Records data={data} />
            <StatsStreaks server={scope === "all" && Boolean(data.manager)} period={data.period} />
            {data.box_office?.films ? <BoxOffice data={data.box_office} /> : null}
            {data.requests?.total ? <Requests data={data.requests} /> : null}
            {data.members?.length ? <Members rows={data.members} /> : null}
            {data.recent?.length ? <Recent rows={data.recent} /> : null}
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

/** Issue 682 — my figures next to the other members', who stay unnamed. */
function AmongOthers({ category, period }: { category: Category; period: string }) {
  const t = useT();
  const figures = useVersus(period, category).data?.figures ?? [];
  if (!figures.length) return null;
  return (
    <section className="mc-stats__card" aria-label={t("media:connections.versus.title")}>
      <h2 className="mc-row__title">{t("media:connections.versus.title")}</h2>
      <p className="mc-stats__caption">{t("media:connections.versus.hint")}</p>
      <Versus figures={figures} />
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

/** The time spent (or the plays) day by day (or week, month), each column cut by what it went to (films,
 * series, books…, the colours of « what it went to ») or, for a household or the server, by member (issue 620,
 * as on the portal); one touched tells its figures; a table for readers. */
function Timeline({ data }: { data: Insights }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const { locale } = useLocaleContext();
  const [metric, setMetric] = useState<"time" | "plays">("time");
  const [split, setSplit] = useState<"kind" | "member">("kind");
  const [picked, setPicked] = useState<number | null>(null);
  const people = data.timeline.members ?? [];
  const byMember = split === "member" && people.length > 0;
  const known = (kind: string) => (KIND_ORDER.includes(kind) ? kind : "other");
  const rank = (kind: string) => {
    const at = KIND_ORDER.indexOf(kind);
    return at < 0 ? KIND_ORDER.length : at;
  };
  // a series: a kind (its colour by name) or a member (the palette's colours in turn)
  const series = byMember
    ? people.map((m, index) => ({
        key: m.key,
        label:
          m.key === "me" || m.key === "others" || m.key === "unattributed"
            ? t(`media:insights.member.${m.key}`)
            : (m.name ?? t("media:insights.member.unknown")),
        color: `var(--chart-${(index % 10) + 1})`,
        kind: undefined as string | undefined,
      }))
    : [...KIND_ORDER, "other"].map((kind) => ({
        key: kind,
        label: t(`media:insights.kind.${kind}`),
        color: `var(--kind-${kind})`,
        kind: kind as string | undefined,
      }));
  type Point = Insights["timeline"]["points"][number];
  const valuesOf = (p: Point): Record<string, number> => {
    if (byMember)
      return Object.fromEntries(
        Object.entries(p.members ?? {}).map(([key, m]) => [key, metric === "time" ? m.seconds : m.plays]),
      );
    const out: Record<string, number> = {};
    const source = metric === "time" ? p.seconds : (p.plays_by_kind ?? {});
    for (const [kind, value] of Object.entries(source)) out[known(kind)] = (out[known(kind)] ?? 0) + value;
    return out;
  };
  const points = data.timeline.points.map((p) => {
    const values = valuesOf(p);
    const parts = series
      .filter((s) => (values[s.key] ?? 0) > 0)
      .map((s) => ({ ...s, value: values[s.key] ?? 0 }));
    return { date: p.date, parts, total: parts.reduce((sum, part) => sum + part.value, 0) };
  });
  if (points.length < 2) return null;
  const amount = (value: number) =>
    metric === "time" ? measures.duration(value) : t("media:insights.playsCount", { count: value });
  const max = Math.max(1, ...points.map((p) => p.total));
  const shownSeries = series
    .filter((s) => points.some((p) => p.parts.some((part) => part.key === s.key)))
    .sort((a, b) => (a.kind && b.kind ? rank(a.kind) - rank(b.kind) : 0));
  const when = (date: string) =>
    data.timeline.unit === "month"
      ? new Intl.DateTimeFormat(locale, { month: "short", year: "2-digit", timeZone: "UTC" }).format(
          new Date(date),
        )
      : format.date(date, "medium");
  const told = (p: (typeof points)[number]) =>
    p.parts.map((part) => `${part.label} ${amount(part.value)}`).join(" · ");
  const shown = picked !== null ? points[picked] : null;
  const best = points.reduce(
    (a, b) => (b.total > a.total ? b : a),
    points[0] ?? { date: "", parts: [], total: 0 },
  );
  const toggle = <T extends string>(
    legend: string,
    value: T,
    options: T[],
    label: (o: T) => string,
    on: (o: T) => void,
  ) => (
    <fieldset className="mc-segments mc-stats__toggle">
      <legend className="mc-sr">{legend}</legend>
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className="mc-segment"
          aria-pressed={value === option}
          onClick={() => {
            setPicked(null);
            on(option);
          }}
        >
          {label(option)}
        </button>
      ))}
    </fieldset>
  );
  return (
    <section className="mc-stats__card">
      <h2 className="mc-row__title">{t(`media:center.stats.course.${data.timeline.unit}`)}</h2>
      <div className="mc-stats__toggles">
        {toggle(
          t("media:insights.chartMetric"),
          metric,
          ["time", "plays"],
          (o) => t(`media:insights.metric.${o}`),
          setMetric,
        )}
        {people.length
          ? toggle(
              t("media:insights.chartSplit"),
              split,
              ["kind", "member"],
              (o) => t(`media:insights.split.${o}`),
              setSplit,
            )
          : null}
      </div>
      <p className="mc-stats__caption" aria-live="polite">
        {shown
          ? `${when(shown.date)} — ${amount(shown.total)}${shown.parts.length > 1 ? ` (${told(shown)})` : ""}`
          : t("media:center.stats.peak", { when: when(best.date), time: amount(best.total) })}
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
                <span
                  key={part.key}
                  data-kind={part.kind}
                  style={{ flexGrow: part.value, ...(part.kind ? {} : { background: part.color }) }}
                />
              ))}
            </span>
          </button>
        ))}
      </div>
      <div className="mc-stats__axis" aria-hidden="true">
        <span>{when(points[0]?.date ?? "")}</span>
        <span>{when(points[points.length - 1]?.date ?? "")}</span>
      </div>
      {shownSeries.length > 1 ? (
        <ul className="mc-stats__keys" aria-hidden="true">
          {shownSeries.map((s) => (
            <li key={s.key} data-kind={s.kind}>
              <span
                className="mc-stats__swatch"
                style={s.kind ? undefined : ({ background: s.color } as CSSProperties)}
              />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      <table className="mc-sr">
        <caption>{t(`media:center.stats.course.${data.timeline.unit}`)}</caption>
        <tbody>
          {points.map((p) => (
            <tr key={p.date}>
              <th scope="row">{when(p.date)}</th>
              <td>
                {amount(p.total)}
                {p.parts.length > 1 ? ` (${told(p)})` : ""}
              </td>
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
      {/* a strip that scrolls sideways: reachable with the keyboard (issue 620) */}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region must take the focus to be scrolled */}
      <ul className="mc-cast__row mc-stats__people" tabIndex={0} aria-label={t("media:insights.people")}>
        {people.map((person) => {
          const initials = person.name
            .split(/\s+/)
            .map((w) => w[0])
            .join("")
            .slice(0, 2)
            .toUpperCase();
          return (
            <li key={person.name} className="mc-person">
              <span className="mc-person__face">
                <PersonFace name={person.name} image={person.image} fallback={initials} />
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
/** The films' money: what they cost and brought in, the biggest box offices. */
function BoxOffice({ data }: { data: NonNullable<Insights["box_office"]> }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const { open } = useApp();
  return (
    <section className="mc-stats__card" aria-label={t("media:insights.box.title")}>
      <h2 className="mc-row__title">{t("media:insights.box.title")}</h2>
      <p className="mc-stats__caption">{t("media:insights.box.hint")}</p>
      <div className="mc-stats__tiles">
        <span>
          <strong>{format.number(data.films)}</strong>
          <small>{t("media:center.stats.films")}</small>
        </span>
        <span>
          <strong>{measures.money(data.budget)}</strong>
          <small>{t("media:center.stats.budget")}</small>
        </span>
        <span>
          <strong>{measures.money(data.revenue)}</strong>
          <small>{t("media:center.stats.revenue")}</small>
        </span>
      </div>
      {data.top.length ? (
        <ol className="mc-stats__list">
          {data.top.slice(0, 5).map((film) => (
            <li key={film.id}>
              <button type="button" onClick={() => open({ id: film.id })}>
                <span className="mc-stats__thumb" aria-hidden="true">
                  {film.image_id ? <img src={imageUrl(film.image_id) ?? ""} alt="" loading="lazy" /> : null}
                </span>
                <strong>{film.title}</strong>
                <small>{measures.money(film.revenue)}</small>
              </button>
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

/** My requests over the period, by where they stand. */
function Requests({ data }: { data: NonNullable<Insights["requests"]> }) {
  const t = useT();
  const format = useFormat();
  const rows = Object.entries(data.states).filter(([, count]) => count > 0);
  const max = Math.max(1, ...rows.map(([, count]) => count));
  return (
    <section className="mc-stats__card" aria-label={t("media:insights.requests")}>
      <h2 className="mc-row__title">{t("media:insights.requests")}</h2>
      {data.available_rate !== null ? (
        <p className="mc-stats__caption">
          {t("media:center.stats.availableRate", { percent: format.percent(data.available_rate) })}
        </p>
      ) : null}
      <ol className="mc-ranked">
        {rows.map(([state, count]) => (
          <li key={state}>
            <span className="mc-ranked__name">{t(`media:requests.state.${state}`)}</span>
            <span className="mc-ranked__value">{format.number(count)}</span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(count / max) * 100}%` }} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** Who watched what (the household's or everybody's figures). */
function Members({ rows }: { rows: NonNullable<Insights["members"]> }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  return (
    <section className="mc-stats__card" aria-label={t("media:insights.members")}>
      <h2 className="mc-row__title">{t("media:insights.members")}</h2>
      <ul className="mc-stats__list">
        {rows.slice(0, 12).map((m) => (
          <li key={m.user_id ?? "unknown"}>
            <span className="mc-stats__row">
              <strong>{m.name ?? t("media:insights.unknownMember")}</strong>
              <small>
                {measures.duration(m.seconds)} · {t("media:insights.plays", { count: m.plays })} ·{" "}
                {t("media:center.stats.days", { count: m.active_days })} · {format.date(m.last_day)}
              </small>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** What was played last: the show first (an episode, a programme), a book by its title. */
function Recent({ rows }: { rows: NonNullable<Insights["recent"]> }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const { open } = useApp();
  return (
    <section className="mc-stats__card" aria-label={t("media:insights.recent")}>
      <h2 className="mc-row__title">{t("media:insights.recent")}</h2>
      <ul className="mc-stats__list">
        {rows.slice(0, 15).map((r) => {
          const grouped = r.parent_title && !["book", "audiobook"].includes(r.kind);
          const head = grouped ? (r.parent_title as string) : r.title;
          const sub = grouped ? r.title : r.parent_title;
          const thumb = imageUrl(r.image_id) ?? metadataImage(r.poster_ref, "w185");
          const line = [
            sub,
            t(`media:insights.kind.${KIND_ORDER.includes(r.kind) ? r.kind : "other"}`),
            format.dateTime(r.at),
            measures.duration(r.seconds),
            r.member,
            r.platform,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={`${r.at}-${r.title}`}>
              <button
                type="button"
                disabled={!r.work_id}
                onClick={() => r.work_id && open({ id: r.work_id })}
              >
                <span className="mc-stats__thumb" aria-hidden="true">
                  {thumb ? <img src={thumb} alt="" loading="lazy" /> : null}
                </span>
                <span className="mc-stats__row">
                  <strong>{head}</strong>
                  <small>{line}</small>
                </span>
                {r.progress !== null ? <small>{format.percent(r.progress)}</small> : null}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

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
