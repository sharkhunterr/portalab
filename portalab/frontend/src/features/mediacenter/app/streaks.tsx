import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { useShellPreference } from "../../../shell/preferences";
import { useMyStreak } from "../../gamification/boost";

type Streak = components["schemas"]["MyStreakOut"];
type Period = components["schemas"]["MyStreakPeriodOut"];
type ServerPeriod = components["schemas"]["ServerStreakPeriodOut"];
type Day = Period["days"][number];
type Tier = Streak["tiers"][number];

/** Past this many days, the course of a streak is drawn week by week (each week's longest). */
const DAILY_UP_TO = 92;
/** The calendar of counted days shows at most a year of weeks (the last ones). */
const CALENDAR_WEEKS = 53;

/** Whether a member plays the portal's game (the onboarding's choice): no streak shown to those who don't. */
function usePlaying(): boolean {
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  return play !== "none";
}

interface Span {
  start: string | undefined; // none: « all time », from the first day counted
  end: string;
}

/** The statistics' period as days: its first (none for « all time »), and its last (its end is the next
 * day's midnight). */
function daysOf(period: { start: string | null; end: string }): Span {
  const last = new Date(new Date(period.end).getTime() - 1);
  return { start: period.start?.slice(0, 10), end: last.toISOString().slice(0, 10) };
}

/**
 * Issue 620: the play streak on the app's statistics, when the administrator turned the streaks on — over the
 * period chosen: mine (where it stands now, what the period tells, its length day by day against the bonus
 * tiers, the calendar of the days counted, the weekdays it holds on, the road to the next bonus), or, for whoever
 * manages the portal and looks at the whole server, how many members kept theirs each day and each member's.
 */
export function StatsStreaks({
  server,
  period,
}: {
  server: boolean;
  period: { start: string | null; end: string };
}) {
  const playing = usePlaying();
  const mine = useMyStreak().data;
  if (!playing || !mine?.enabled) return null;
  const span = daysOf(period);
  return server ? <ServerStreaks {...span} /> : <MyStreak streak={mine} {...span} />;
}

function useWhen() {
  const format = useFormat();
  const { locale } = useLocaleContext();
  return {
    day: (iso: string) => format.date(iso, "medium"),
    longWeekday: (index: number) =>
      new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(
        new Date(Date.UTC(2024, 0, 1 + index)),
      ),
    weekday: (index: number) =>
      // 2024-01-01 was a Monday: index 0 is Monday
      new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" }).format(
        new Date(Date.UTC(2024, 0, 1 + index)),
      ),
  };
}

function MyStreak({ streak, start, end }: { streak: Streak } & Span) {
  const t = useT();
  const format = useFormat();
  const history = useQuery({
    queryKey: ["gamification", "my-streak", "period", start, end],
    staleTime: 60_000,
    queryFn: async () =>
      (await api.GET("/api/v1/me/streak/period", { params: { query: { end, ...(start ? { start } : {}) } } }))
        .data as Period,
  }).data;
  const days = streak.days ?? 0;
  const tiers = [...(streak.tiers ?? [])].sort((a, b) => a.days - b.days);
  const hint = !days
    ? t("gamification:streak.start")
    : streak.today
      ? t("gamification:streak.safe")
      : t("gamification:streak.atRisk");
  return (
    <section className="mc-stats__card mc-streak" aria-label={t("media:center.stats.streak")}>
      <h2 className="mc-row__title">{t("media:center.stats.streak")}</h2>
      <div className="mc-streak__now">
        <span className="mc-streak__flame" data-on={days > 0 || undefined} aria-hidden="true">
          <Icon name="flame" size={22} />
        </span>
        <span>
          <strong>{days ? t("gamification:streak.title", { days }) : t("gamification:streak.none")}</strong>
          <small>{hint}</small>
        </span>
        {streak.multiplier > 1 ? (
          <span className="mc-streak__bonus">×{format.number(streak.multiplier)}</span>
        ) : null}
      </div>
      {history?.days.length ? (
        <>
          <PeriodFigures history={history} best={streak.best ?? 0} freezes={streak.freezes ?? 0} />
          <LengthCourse days={history.days} tiers={tiers} longest={history.longest} />
          <Calendar days={history.days} />
          <Weekdays counts={history.weekdays} />
        </>
      ) : null}
      <Road streak={streak} tiers={tiers} />
    </section>
  );
}

/** What the period tells: its longest streak, the days counted, the streaks begun and broken… */
function PeriodFigures({ history, best, freezes }: { history: Period; best: number; freezes: number }) {
  const t = useT();
  const format = useFormat();
  const total = history.days.filter((d) => d.state !== "pending").length || history.days.length;
  const tiles: Array<[string, string]> = [
    [t("gamification:streak.days", { count: history.longest }), t("media:center.stats.streakLongest")],
    [`${format.number(history.counted)}/${format.number(total)}`, t("media:center.stats.streakActive")],
    [format.number(history.runs), t("media:center.stats.streakRuns", { count: history.runs })],
    [format.number(history.breaks), t("media:center.stats.streakBreaks", { count: history.breaks })],
    [t("gamification:streak.days", { count: history.average }), t("media:center.stats.streakAverage")],
    [format.number(history.bonus_days), t("media:center.stats.streakBonusDays")],
  ];
  return (
    <>
      <p className="mc-stats__caption">
        {t("media:center.stats.streakRecordAll", { days: best })}
        {freezes ? ` · ${t("gamification:streak.freezes")} ${format.number(freezes)}` : ""}
        {history.frozen ? ` · ${t("media:center.stats.streakFrozen", { count: history.frozen })}` : ""}
      </p>
      <div className="mc-stats__tiles">
        {tiles.map(([value, label]) => (
          <span key={label}>
            <strong>{value}</strong>
            <small>{label}</small>
          </span>
        ))}
      </div>
    </>
  );
}

interface Column {
  day: string;
  last: string;
  length: number;
  state: Day["state"];
}

/** The streak's length day by day (a long period: each week's longest), the bonus tiers as lines across. */
function LengthCourse({ days, tiers, longest }: { days: Day[]; tiers: Tier[]; longest: number }) {
  const t = useT();
  const when = useWhen();
  const [picked, setPicked] = useState<number | null>(null);
  const weekly = days.length > DAILY_UP_TO;
  const columns: Column[] = weekly
    ? Array.from({ length: Math.ceil(days.length / 7) }, (_, i) => {
        const week = days.slice(i * 7, i * 7 + 7);
        const top = week.reduce((a, b) => (b.length > a.length ? b : a), week[0] as Day);
        const counted = week.filter((d) => d.state === "done" || d.state === "frozen");
        return {
          day: week[0]?.day ?? "",
          last: week[week.length - 1]?.day ?? "",
          length: top.length,
          state: !counted.length ? "missed" : counted.every((d) => d.state === "frozen") ? "frozen" : "done",
        };
      })
    : days.map((d) => ({ day: d.day, last: d.day, length: d.length, state: d.state }));
  const firstTier = tiers[0]?.days ?? 0;
  const top = Math.max(1, longest, firstTier);
  const shown = picked !== null ? columns[picked] : null;
  const say = (c: Column) =>
    `${weekly ? `${when.day(c.day)} – ${when.day(c.last)}` : when.day(c.day)} — ${
      c.length
        ? t("gamification:streak.days", { count: c.length })
        : t(`gamification:streak.state.${c.state}`)
    }`;
  const peak = columns.reduce((a, b) => (b.length > a.length ? b : a), columns[0] as Column);
  if (columns.length < 2) return null;
  return (
    <figure className="mc-streak__course">
      <figcaption className="mc-streak__subtitle">
        {t(weekly ? "media:center.stats.streakCourseWeek" : "media:center.stats.streakCourse")}
      </figcaption>
      <p className="mc-stats__caption" aria-live="polite">
        {shown
          ? say(shown)
          : longest
            ? t("media:center.stats.streakPeak", { when: when.day(peak.day), days: longest })
            : t("gamification:streak.none")}
      </p>
      <div className="mc-streak__plot" aria-hidden="true">
        {tiers
          .filter((tier) => tier.days <= top)
          .map((tier) => (
            <span
              key={tier.days}
              className="mc-streak__tier"
              style={{ insetBlockEnd: `${(tier.days / top) * 100}%` }}
            >
              <small>×{tier.multiplier}</small>
            </span>
          ))}
        <div className="mc-stats__columns mc-streak__columns" onPointerLeave={() => setPicked(null)}>
          {columns.map((c, i) => (
            <button
              key={c.day}
              type="button"
              tabIndex={-1}
              data-picked={picked === i || undefined}
              onPointerEnter={() => setPicked(i)}
              onClick={() => setPicked(picked === i ? null : i)}
            >
              <span
                className="mc-stats__column"
                data-state={c.state}
                style={{ blockSize: `${c.length ? Math.max(6, (c.length / top) * 100) : 0}%` }}
              />
            </button>
          ))}
        </div>
      </div>
      <div className="mc-stats__axis" aria-hidden="true">
        <span>{when.day(columns[0]?.day ?? "")}</span>
        <span>{when.day(columns[columns.length - 1]?.last ?? "")}</span>
      </div>
      <table className="mc-sr">
        <caption>
          {t(weekly ? "media:center.stats.streakCourseWeek" : "media:center.stats.streakCourse")}
        </caption>
        <tbody>
          {columns.map((c) => (
            <tr key={c.day}>
              <td>{say(c)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </figure>
  );
}

/** The days counted, a week per column (Monday on top) — the last year's weeks at most. */
function Calendar({ days }: { days: Day[] }) {
  const t = useT();
  const when = useWhen();
  const first = days[0]?.day;
  if (!first) return null;
  const lead = (new Date(`${first}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday: 0
  const cells: Array<Day | null> = [...Array.from({ length: lead }, () => null), ...days];
  const weeks = Math.ceil(cells.length / 7);
  const from = Math.max(0, weeks - CALENDAR_WEEKS) * 7;
  const shown = cells.slice(from);
  return (
    <figure className="mc-streak__calendar">
      <figcaption className="mc-streak__subtitle">{t("media:center.stats.streakCalendar")}</figcaption>
      <div
        className="mc-streak__weeks-wrap"
        style={{ "--cell": weeks <= 6 ? "1.45rem" : weeks <= 14 ? "1.05rem" : "0.8rem" } as CSSProperties}
      >
        <span className="mc-streak__weekdays-axis" aria-hidden="true">
          {[0, 2, 4, 6].map((index) => (
            <small key={index} style={{ gridRow: index + 1 }}>
              {when.weekday(index)}
            </small>
          ))}
        </span>
        <div className="mc-streak__weeks" aria-hidden="true">
          {shown.map((cell, index) =>
            cell ? (
              <span
                // biome-ignore lint/suspicious/noArrayIndexKey: the calendar's cells are positions
                key={index}
                data-state={cell.state}
                title={`${when.day(cell.day)} : ${t(`gamification:streak.state.${cell.state}`)}`}
              />
            ) : (
              // biome-ignore lint/suspicious/noArrayIndexKey: the calendar's cells are positions
              <i key={index} />
            ),
          )}
        </div>
      </div>
      <ul className="mc-stats__keys" aria-hidden="true">
        {(["done", "frozen", "missed"] as const).map((state) => (
          <li key={state} data-state={state}>
            <span className="mc-streak__key" />
            {t(`gamification:streak.legend.${state}`)}
          </li>
        ))}
      </ul>
      <p className="mc-sr">
        {t("media:center.stats.streakSummary", {
          counted: days.filter((d) => d.state === "done" || d.state === "frozen").length,
          total: days.length,
          first: when.day(first),
          last: when.day(days[days.length - 1]?.day ?? first),
        })}
      </p>
    </figure>
  );
}

/** On which weekdays the streak holds: the days counted, Monday first. */
function Weekdays({ counts }: { counts: number[] }) {
  const t = useT();
  const format = useFormat();
  const when = useWhen();
  const max = Math.max(1, ...counts);
  if (!counts.some(Boolean)) return null;
  return (
    <figure className="mc-streak__weekdays">
      <figcaption className="mc-streak__subtitle">{t("media:center.stats.streakWeekdays")}</figcaption>
      <ol>
        {counts.map((count, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the seven weekdays, in order
          <li key={index}>
            <span className="mc-streak__weekday-bar" aria-hidden="true">
              <span style={{ blockSize: `${(count / max) * 100}%` }} />
            </span>
            <small aria-hidden="true">{when.weekday(index)}</small>
            <span className="mc-sr">
              {when.longWeekday(index)} : {format.number(count)}
            </span>
          </li>
        ))}
      </ol>
    </figure>
  );
}

/** The road to the next bonus: the tiers along a track, the streak's place on it. */
function Road({ streak, tiers }: { streak: Streak; tiers: Tier[] }) {
  const t = useT();
  const format = useFormat();
  const days = streak.days ?? 0;
  const end = tiers.length ? Math.max(...tiers.map((tier) => tier.days)) : 0;
  if (end <= 0) return null;
  return (
    <div className="mc-streak__road">
      <span className="mc-streak__subtitle">{t("gamification:streak.road")}</span>
      <span
        className="mc-streak__track"
        role="progressbar"
        aria-label={t("gamification:streak.road")}
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={Math.min(days, end)}
      >
        <span style={{ inlineSize: `${(Math.min(days, end) / end) * 100}%` }} />
        {tiers.map((tier) => (
          <i
            key={tier.days}
            data-reached={days >= tier.days || undefined}
            style={{ insetInlineStart: `${(tier.days / end) * 100}%` } as CSSProperties}
          />
        ))}
      </span>
      <span className="mc-streak__tiers" aria-hidden="true">
        {tiers.map((tier) => (
          <small
            key={tier.days}
            data-reached={days >= tier.days || undefined}
            style={{ insetInlineStart: `${(tier.days / end) * 100}%` } as CSSProperties}
          >
            ×{format.number(tier.multiplier)}
          </small>
        ))}
      </span>
      <p className="mc-stats__caption">
        {streak.next
          ? t("gamification:streak.dayOf", {
              days,
              end: streak.next.days,
              multiplier: format.number(streak.next.multiplier),
            })
          : t("gamification:streak.top")}
      </p>
    </div>
  );
}

/** The whole server over the period: how many members kept their streak each day, and each member's. */
function ServerStreaks({ start, end }: Span) {
  const t = useT();
  const when = useWhen();
  const [picked, setPicked] = useState<number | null>(null);
  const board = useQuery({
    queryKey: ["gamification", "admin", "member-streaks", "period", start, end],
    staleTime: 60_000,
    retry: false, // not a manager: refused, and nothing shown
    queryFn: async () => {
      const { data, response } = await api.GET("/api/v1/admin/gamification/streaks/period", {
        params: { query: { end, limit: 10, ...(start ? { start } : {}) } },
      });
      return response.ok ? (data as ServerPeriod) : null;
    },
  }).data;
  if (!board?.members.length) return null;
  const rows = board.members;
  const max = Math.max(1, ...rows.map((m) => m.longest));
  const daily = board.days;
  const most = Math.max(1, ...daily.map((d) => d.members));
  const shown = picked !== null ? daily[picked] : null;
  const say = (d: (typeof daily)[number]) =>
    `${when.day(d.day)} — ${t("media:center.stats.streakMembers", { count: d.members })}`;
  return (
    <section className="mc-stats__card mc-streak" aria-label={t("media:center.stats.streaks")}>
      <h2 className="mc-row__title">{t("media:center.stats.streaks")}</h2>
      {daily.length > 1 ? (
        <figure className="mc-streak__course">
          <figcaption className="mc-streak__subtitle">{t("media:center.stats.streakServerDaily")}</figcaption>
          <p className="mc-stats__caption" aria-live="polite">
            {shown
              ? say(shown)
              : t("media:center.stats.streakMembersAverage", {
                  count: Math.round((daily.reduce((sum, d) => sum + d.members, 0) / daily.length) * 10) / 10,
                })}
          </p>
          <div
            className="mc-stats__columns mc-streak__columns"
            aria-hidden="true"
            onPointerLeave={() => setPicked(null)}
          >
            {daily.map((d, i) => (
              <button
                key={d.day}
                type="button"
                tabIndex={-1}
                data-picked={picked === i || undefined}
                onPointerEnter={() => setPicked(i)}
                onClick={() => setPicked(picked === i ? null : i)}
              >
                <span
                  className="mc-stats__column"
                  data-state={d.members ? "done" : "missed"}
                  style={{ blockSize: `${(d.members / most) * 100}%` }}
                />
              </button>
            ))}
          </div>
          <div className="mc-stats__axis" aria-hidden="true">
            <span>{when.day(daily[0]?.day ?? "")}</span>
            <span>{when.day(daily[daily.length - 1]?.day ?? "")}</span>
          </div>
          <table className="mc-sr">
            <caption>{t("media:center.stats.streakServerDaily")}</caption>
            <tbody>
              {daily.map((d) => (
                <tr key={d.day}>
                  <td>{say(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </figure>
      ) : null}
      <span className="mc-streak__subtitle">{t("media:center.stats.streaksHint")}</span>
      <ol className="mc-ranked mc-streak__board">
        {rows.map((m) => (
          <li key={m.user_id}>
            <span className="mc-ranked__name">{m.name ?? t("media:insights.unknownMember")}</span>
            <span className="mc-ranked__value">
              {t("gamification:streak.days", { count: m.longest })}
              <small>
                {" "}
                · {t("media:center.stats.streakCountedOf", { count: m.counted })}
                {m.current ? ` · ${t("media:center.stats.streakNow", { count: m.current })}` : ""}
              </small>
            </span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(m.longest / max) * 100}%` }} />
              {m.current ? (
                <i style={{ insetInlineStart: `${(m.current / max) * 100}%` } as CSSProperties} />
              ) : null}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
