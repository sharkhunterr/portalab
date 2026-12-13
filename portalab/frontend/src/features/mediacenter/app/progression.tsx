import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, type KeyboardEvent, useMemo, useRef, useState } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMyStreak } from "../../gamification/boost";
import { SOURCES } from "../../gamification/progression/GainSources";
import { useTimeline } from "../../gamification/progression/GainTimeline";
import { useDuration, usePlays } from "../../gamification/progression/PlaysByKind";
import { Empty, Ghosts, Group, Item, Pill, Screen, Section } from "./kit";
import { LevelRing, useLevel } from "./play";
import { Chips } from "./ui";
import "./progression.css";

/**
 * « My progression » in the phone app (issue 620): what the portal's page tells, made for a phone — my level and
 * how far into it, my values, what multiplies my gains now; over a period I choose (7 days to a year): what I
 * earned day by day and where it came from (the sources stacked, a day touched told above the chart), my climb
 * towards the next level with the levels reached on the way, what I watched, read and played by kind; then my
 * play streak and my latest gains.
 */
type Sources = components["schemas"]["MySourcesOut"];
type Operations = components["schemas"]["OperationsOut"];
type Value = "xp" | "coins";

const PERIODS = [7, 30, 90, 365] as const;
// the sources told each in a colour of its own (the chart's categorical hues, in their order); the others
// together, one grey — named « Other sources » in the legend
const TOP = 6;
const VALUE_ICONS: Record<string, string> = { xp: "sparkles", coins: "coins", contribution: "handshake" };

function useSources(value: Value, days: number) {
  return useQuery({
    queryKey: ["gamification", "sources", value, days],
    queryFn: async () =>
      (await api.GET("/api/v1/me/progression/sources", { params: { query: { value, days } } }))
        .data as Sources,
  });
}

/** The days of the period, oldest first, the last one today. */
function periodDays(days: number, today = new Date()): string[] {
  return Array.from({ length: days }, (_, i) =>
    new Date(today.getTime() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10),
  );
}

function noon(day: string): string {
  return `${day}T12:00:00Z`;
}

const color = (source: string) => SOURCES[source]?.color ?? "var(--cal-other)";

export function ProgressionView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const [days, setDays] = useState<number>(30);
  const periodLabel = (d: number) =>
    d === 365 ? t("media:center.progress.year") : t(`media:center.stats.period.${d}d`);
  return (
    <Screen
      title={t("nav:nav.progression")}
      scrolled={scrolled}
      back="/app/play"
      className="mc-play mc-gain"
      top={
        <Chips
          label={t("media:center.progress.period")}
          value={String(days)}
          onChange={(value) => setDays(Number(value))}
          options={PERIODS.map((d) => ({ value: String(d), label: periodLabel(d) }))}
        />
      }
    >
      <LevelHero />
      <Gains days={days} />
      <Climb days={days} />
      <Plays days={days} />
      <Streak />
      <History />
    </Screen>
  );
}

// --- my level ------------------------------------------------------------------------------------------------
function LevelHero() {
  const t = useT();
  const format = useFormat();
  const { data, ratio, pending } = useLevel();
  const streak = useMyStreak().data;
  const reached = useTimeline(365).data?.level_ups?.find((up) => up.level === data?.level);
  if (pending) return <Ghosts count={2} />;
  if (!data) return null;
  const span = data.next_level_at ? data.next_level_at - data.level_floor : 0;
  const boost = data.boost && new Date(data.boost.until).getTime() > Date.now() ? data.boost.factor : null; // #55: bought
  const multiplier = streak?.enabled && streak.days > 0 ? streak.multiplier : 1;
  return (
    <section className="mc-gain__hero" aria-label={t("gamification:progression.title")}>
      <LevelRing ratio={ratio} level={data.level} />
      <div className="mc-gain__level">
        <strong>
          {data.next_level_at
            ? t("gamification:progression.next", {
                remaining: Math.max(0, data.next_level_at - data.xp),
                next: data.level + 1,
              })
            : t("gamification:progression.max")}
        </strong>
        {span ? (
          <span className="mc-gain__span">
            <span className="mc-gain__track" aria-hidden="true">
              <span style={{ "--r": ratio } as CSSProperties} />
            </span>
            <small>
              {t("media:center.progress.inLevel", {
                xp: format.number(data.xp - data.level_floor),
                span: format.number(span),
              })}
            </small>
          </span>
        ) : null}
        {reached ? (
          <small className="mc-muted">
            {t("media:center.progress.reached", {
              level: data.level,
              date: format.date(noon(reached.day), "long"),
            })}
          </small>
        ) : null}
        {multiplier > 1 || boost ? (
          <span className="mc-play__chips">
            {multiplier > 1 ? (
              <Pill tone="warning">
                <Icon name="flame" size={12} />
                {t("media:center.progress.streakBonus", { factor: format.number(multiplier) })}
              </Pill>
            ) : null}
            {boost ? (
              <Pill tone="info">
                <Icon name="rocket" size={12} />
                {t("media:center.progress.boost", { factor: format.number(boost) })}
              </Pill>
            ) : null}
          </span>
        ) : null}
      </div>
      <ul className="mc-gain__values">
        <li data-value="xp">
          <Icon name="sparkles" size={16} />
          <strong>{format.number(data.xp)}</strong>
          <small>{t("gamification:value.xp")}</small>
        </li>
        <li data-value="coins">
          <Icon name="coins" size={16} />
          <strong>{format.number(data.coins)}</strong>
          <small>{t("gamification:value.coins")}</small>
        </li>
        <li data-value="contribution">
          <Icon name="handshake" size={16} />
          <strong>{format.number(data.contribution)}</strong>
          <small>{t("gamification:value.contribution")}</small>
        </li>
      </ul>
      {data.reserved_coins ? (
        <p className="mc-gain__reserved">
          <Icon name="lock" size={12} />
          {t("gamification:progression.reserved", { amount: format.number(data.reserved_coins) })}
        </p>
      ) : null}
    </section>
  );
}

// --- what I earned, and where from ---------------------------------------------------------------------------
interface Bucket {
  day: string;
  /** the last day of a week (weeks past a month) */
  until: string | null;
  amounts: Record<string, number>;
  total: number;
}

function Gains({ days }: { days: number }) {
  const t = useT();
  const format = useFormat();
  const [value, setValue] = useState<Value>("xp");
  const [picked, setPicked] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const query = useSources(value, days);
  const data = query.data;
  const unit = t(`gamification:value.${value}`);
  const label = (source: string) => t(`gamification:sources.${source}`);
  const sources = data?.sources ?? [];
  const order = sources.map((s) => s.source);
  const top = order.slice(0, TOP);
  const rest = sources.slice(TOP);
  const restTotal = rest.reduce((sum, s) => sum + s.amount, 0);
  const hue = (source: string) => {
    const index = top.indexOf(source);
    return index < 0 ? "var(--mc-rest)" : `var(--chart-${index + 1})`;
  };
  const restOf = (amounts: Record<string, number>) =>
    Object.entries(amounts).reduce((sum, [key, value]) => (top.includes(key) ? sum : sum + value), 0);
  const buckets = useMemo<Bucket[]>(() => {
    const known = new Map((data?.days ?? []).map((d) => [d.day, d.amounts]));
    const daily = periodDays(days).map((day) => {
      const amounts = known.get(day) ?? {};
      return { day, until: null, amounts, total: Object.values(amounts).reduce((a, b) => a + b, 0) };
    });
    if (days <= 31) return daily;
    // past a month, by week (counted back from today: the last one ends today)
    const weeks: Bucket[] = [];
    for (let end = daily.length; end > 0; end -= 7) {
      const part = daily.slice(Math.max(0, end - 7), end);
      const amounts: Record<string, number> = {};
      for (const d of part)
        for (const [k, v] of Object.entries(d.amounts)) amounts[k] = (amounts[k] ?? 0) + v;
      weeks.unshift({
        day: part[0]?.day ?? "",
        until: part.at(-1)?.day ?? null,
        amounts,
        total: part.reduce((sum, d) => sum + d.total, 0),
      });
    }
    return weeks;
  }, [data, days]);
  const max = Math.max(1, ...buckets.map((b) => b.total));
  const best = buckets.reduce<number>((top, b, i) => (b.total > (buckets[top]?.total ?? 0) ? i : top), 0);
  const shownIndex = picked !== null && picked < buckets.length ? picked : best;
  const shown = buckets[shownIndex];
  const total = data?.total ?? 0;
  const counted = buckets.filter((b) => b.total > 0).length;
  const when = (b: Bucket) =>
    b.until
      ? t("media:center.progress.week", { date: format.date(noon(b.day), "medium") })
      : format.date(noon(b.day), "long");
  const move = (event: KeyboardEvent) => {
    const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    if (event.key === "Home") setPicked(0);
    else if (event.key === "End") setPicked(buckets.length - 1);
    else if (step) setPicked(Math.min(buckets.length - 1, Math.max(0, shownIndex + step)));
    else return;
    event.preventDefault();
  };
  const chart = useRef<HTMLDivElement>(null);
  const pick = (clientX: number) => {
    const box = chart.current?.getBoundingClientRect();
    if (!box?.width) return;
    const index = Math.floor(((clientX - box.left) / box.width) * buckets.length);
    setPicked(Math.min(buckets.length - 1, Math.max(0, index)));
  };
  return (
    <Section title={t("media:center.progress.gains")}>
      <div className="mc-play__card mc-pad-card mc-gain__card">
        <Chips
          label={t("gamification:sources.value")}
          value={value}
          onChange={(next) => {
            setValue(next);
            setPicked(null);
          }}
          options={(["xp", "coins"] as Value[]).map((v) => ({
            value: v,
            label: t(`gamification:value.${v}`),
            icon: VALUE_ICONS[v],
          }))}
        />
        {query.isPending ? (
          <Ghosts count={2} />
        ) : !total ? (
          <p className="mc-muted">{t("gamification:sources.empty")}</p>
        ) : (
          <>
            <p className="mc-gain__total">
              <strong>{format.number(total)}</strong> {unit}
              <small>
                {t("media:center.progress.average", {
                  value: format.number(Math.round(total / Math.max(1, days))),
                  unit,
                })}
              </small>
            </p>
            {shown ? (
              <div className="mc-gain__readout" aria-live="polite">
                <span>
                  <small>
                    {picked === null ? t("media:center.progress.best") : null}
                    {picked === null ? " · " : null}
                    {when(shown)}
                  </small>
                  <strong>
                    {format.number(shown.total)} {unit}
                  </strong>
                </span>
                <ul>
                  {order
                    .filter((key) => shown.amounts[key])
                    .slice(0, 3)
                    .map((key) => (
                      <li key={key}>
                        <i style={{ background: hue(key) }} aria-hidden="true" />
                        {label(key)} <b>{format.number(shown.amounts[key] ?? 0)}</b>
                      </li>
                    ))}
                  {!shown.total ? <li className="mc-muted">{t("media:center.progress.nothing")}</li> : null}
                </ul>
              </div>
            ) : null}
            {/* the chart is a slider over its days: the arrows (or a finger) choose the one told above */}
            {/* biome-ignore lint/a11y/useSemanticElements: an <input type="range"> cannot hold the columns */}
            <div
              ref={chart}
              className="mc-gain__columns"
              role="slider"
              tabIndex={0}
              aria-label={t("gamification:sources.daily", { unit })}
              aria-valuemin={0}
              aria-valuemax={Math.max(0, buckets.length - 1)}
              aria-valuenow={shownIndex}
              aria-valuetext={shown ? `${when(shown)} — ${format.number(shown.total)} ${unit}` : undefined}
              aria-describedby="mc-gain-gains-table"
              onKeyDown={move}
              onPointerDown={(event) => pick(event.clientX)}
              onPointerMove={(event) => event.buttons && pick(event.clientX)}
              data-dense={buckets.length > 20 || undefined}
            >
              {buckets.map((b, i) => (
                <span
                  key={b.day}
                  data-picked={i === shownIndex || undefined}
                  data-empty={b.total ? undefined : true}
                  style={{ "--h": b.total / max } as CSSProperties}
                >
                  {top
                    .filter((key) => b.amounts[key])
                    .map((key) => (
                      <i
                        key={key}
                        style={{ flexGrow: b.amounts[key], background: hue(key) } as CSSProperties}
                      />
                    ))}
                  {restOf(b.amounts) ? (
                    <i
                      style={{ flexGrow: restOf(b.amounts), background: "var(--mc-rest)" } as CSSProperties}
                    />
                  ) : null}
                </span>
              ))}
            </div>
            <p className="mc-gain__axis" aria-hidden="true">
              <span>{format.date(noon(buckets[0]?.day ?? ""), "medium")}</span>
              <span>{t("media:center.progress.activeDays", { count: counted, total: buckets.length })}</span>
              <span>{t("media:center.progress.today")}</span>
            </p>
            <table id="mc-gain-gains-table" className="mc-sr">
              <caption>{t("gamification:sources.daily", { unit })}</caption>
              <tbody>
                {buckets
                  .filter((b) => b.total)
                  .map((b) => (
                    <tr key={b.day}>
                      <th scope="row">{when(b)}</th>
                      <td>
                        {format.number(b.total)} {unit}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>

            <h3 className="mc-gain__sub">{t("media:center.progress.sources")}</h3>
            <div className="mc-gain__share" aria-hidden="true">
              {sources.slice(0, TOP).map((s) => (
                <i key={s.source} style={{ flexGrow: s.amount, background: hue(s.source) }} />
              ))}
              {restTotal ? <i style={{ flexGrow: restTotal, background: "var(--mc-rest)" }} /> : null}
            </div>
            <ul className="mc-gain__sources">
              {sources.slice(0, TOP).map((s) => (
                <SourceRow
                  key={s.source}
                  icon={SOURCES[s.source]?.icon ?? "sparkles"}
                  name={label(s.source)}
                  amount={s.amount}
                  total={total}
                  most={sources[0]?.amount ?? 1}
                  color={hue(s.source)}
                />
              ))}
              {rest.length ? (
                <li className="mc-gain__rest">
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-controls="mc-gain-rest"
                    onClick={() => setOpen(!open)}
                  >
                    <span
                      className="mc-gain__dot"
                      style={{ background: "var(--mc-rest)" }}
                      aria-hidden="true"
                    >
                      <Icon name={open ? "chevron-up" : "chevron-down"} size={13} />
                    </span>
                    <span className="mc-gain__name">
                      {t("media:center.progress.others", { count: rest.length })}
                    </span>
                    <span className="mc-gain__bar" aria-hidden="true">
                      <span
                        style={
                          {
                            "--w": restTotal / Math.max(1, sources[0]?.amount ?? 1),
                            background: "var(--mc-rest)",
                          } as CSSProperties
                        }
                      />
                    </span>
                    <strong>{format.number(restTotal)}</strong>
                    <small>{format.percent(Math.round((restTotal / total) * 100) / 100)}</small>
                  </button>
                  {open ? (
                    <ul id="mc-gain-rest" className="mc-gain__sources">
                      {rest.map((s) => (
                        <SourceRow
                          key={s.source}
                          icon={SOURCES[s.source]?.icon ?? "sparkles"}
                          name={label(s.source)}
                          amount={s.amount}
                          total={total}
                          most={sources[0]?.amount ?? 1}
                          color="var(--mc-rest)"
                        />
                      ))}
                    </ul>
                  ) : null}
                </li>
              ) : null}
            </ul>
          </>
        )}
      </div>
    </Section>
  );
}

/** A source in the legend: its icon on its colour, its name, a bar, its amount and share. */
function SourceRow({
  icon,
  name,
  amount,
  total,
  most,
  color: tone,
}: {
  icon: string;
  name: string;
  amount: number;
  total: number;
  most: number;
  color: string;
}) {
  const format = useFormat();
  return (
    <li>
      <span className="mc-gain__dot" style={{ background: tone }} aria-hidden="true">
        <Icon name={icon} size={13} />
      </span>
      <span className="mc-gain__name">{name}</span>
      <span className="mc-gain__bar" aria-hidden="true">
        <span style={{ "--w": amount / Math.max(1, most), background: tone } as CSSProperties} />
      </span>
      <strong>{format.number(amount)}</strong>
      <small>{format.percent(Math.round((amount / Math.max(1, total)) * 100) / 100)}</small>
    </li>
  );
}

// --- the climb towards the next level -------------------------------------------------------------------------
function Climb({ days }: { days: number }) {
  const t = useT();
  const format = useFormat();
  const { data } = useLevel();
  const timeline = useTimeline(days).data;
  if (!data || !timeline) return null;
  const gained = new Map(timeline.days.map((d) => [d.day, d.xp]));
  const dates = periodDays(days);
  const earned = dates.reduce((sum, day) => sum + (gained.get(day) ?? 0), 0);
  if (!earned) return null;
  let running = data.xp - earned;
  const points = dates.map((day) => {
    running += gained.get(day) ?? 0;
    return running;
  });
  const start = data.xp - earned;
  const target = data.next_level_at ?? data.xp;
  const low = Math.max(0, start - (target - start) * 0.06);
  const high = Math.max(target, data.xp);
  const y = (xp: number) => 40 - ((xp - low) / Math.max(1, high - low)) * 40;
  const x = (i: number) => (dates.length > 1 ? (i / (dates.length - 1)) * 100 : 50);
  const line = points.map((xp, i) => `${i ? "L" : "M"}${x(i).toFixed(2)},${y(xp).toFixed(2)}`).join(" ");
  const ups = timeline.level_ups.filter((up) => dates.includes(up.day));
  return (
    <Section title={t("media:center.progress.climb")}>
      <div className="mc-play__card mc-pad-card mc-gain__card">
        <p className="mc-muted">
          {t("media:center.progress.climbHint", {
            xp: format.number(earned),
            count: ups.length,
          })}
        </p>
        <figure className="mc-gain__climb">
          <svg viewBox="0 0 100 40" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="mc-climb-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="var(--color-accent)" stopOpacity="0.45" />
                <stop offset="100%" stopColor="var(--color-accent)" stopOpacity="0" />
              </linearGradient>
            </defs>
            {data.next_level_at ? (
              <line className="mc-gain__goal" x1="0" x2="100" y1={y(target)} y2={y(target)} />
            ) : null}
            <path d={`${line} L100,40 L0,40 Z`} fill="url(#mc-climb-fill)" />
            <path d={line} className="mc-gain__line" />
          </svg>
          {data.next_level_at ? (
            <span className="mc-gain__goal-label" style={{ "--y": y(target) / 40 } as CSSProperties}>
              {t("media:center.progress.goal", { level: data.level + 1, xp: format.number(target) })}
            </span>
          ) : null}
          {ups.map((up) => {
            const i = dates.indexOf(up.day);
            return (
              <span
                key={`${up.level}-${up.day}`}
                className="mc-gain__up"
                style={{ "--x": x(i) / 100, "--y": y(points[i] ?? 0) / 40 } as CSSProperties}
                aria-hidden="true"
              >
                {up.level}
              </span>
            );
          })}
          <figcaption className="mc-sr">
            {t("media:center.progress.climbHint", { xp: format.number(earned), count: ups.length })}
          </figcaption>
        </figure>
        {ups.length ? (
          <ul className="mc-gain__ups" aria-label={t("media:center.progress.levelsReached")}>
            {ups
              .slice(-6)
              .reverse()
              .map((up) => (
                <li key={`${up.level}-${up.day}`}>
                  <strong>{t("media:center.progress.levelShort", { level: up.level })}</strong>
                  <small>{format.date(noon(up.day), "medium")}</small>
                </li>
              ))}
          </ul>
        ) : null}
      </div>
    </Section>
  );
}

// --- what I watched, read and played -------------------------------------------------------------------------
function Plays({ days }: { days: number }) {
  const t = useT();
  const format = useFormat();
  const duration = useDuration();
  const data = usePlays(days, false).data;
  const kinds = data?.kinds ?? [];
  if (!kinds.length) return null;
  const longest = Math.max(1, ...kinds.map((k) => k.watched_s));
  return (
    <Section title={t("media:center.progress.plays")}>
      <ul className="mc-play__card mc-pad-card mc-gain__plays">
        {kinds.map((k) => (
          <li key={k.play}>
            <span className="mc-gain__dot" style={{ background: color(k.play) }} aria-hidden="true">
              <Icon name={SOURCES[k.play]?.icon ?? "play"} size={14} />
            </span>
            <span className="mc-gain__kind">
              <strong>{t(`gamification:sources.${k.play}`)}</strong>
              <small>
                {[
                  t("media:center.progress.sittings", { count: k.sittings }),
                  k.finished ? t("media:center.progress.finished", { count: k.finished }) : null,
                  k.watched_s ? duration(k.watched_s) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              <span className="mc-gain__bar" aria-hidden="true">
                <span style={{ "--w": k.watched_s / longest, background: color(k.play) } as CSSProperties} />
              </span>
            </span>
            {k.xp ? (
              <span className="mc-play__delta">
                +{format.number(k.xp)} {t("gamification:value.xp")}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    </Section>
  );
}

// --- my play streak, my latest gains --------------------------------------------------------------------------
function Streak() {
  const t = useT();
  const format = useFormat();
  const streak = useMyStreak().data;
  if (!streak?.enabled) return null;
  const recent = streak.recent?.slice(-14) ?? [];
  return (
    <Section title={t("gamification:streak.title", { days: streak.days })}>
      <div className="mc-play__card mc-pad-card">
        <p className="mc-muted">
          {streak.today
            ? t("gamification:streak.safe")
            : streak.days
              ? t("gamification:streak.atRisk")
              : t("gamification:streak.start")}
        </p>
        <ol className="mc-streak" aria-label={t("gamification:streak.recent")}>
          {recent.map((day) => (
            <li key={day.day} data-state={day.state} title={t(`gamification:streak.state.${day.state}`)}>
              <span className="mc-sr">
                {format.date(day.day)} — {t(`gamification:streak.state.${day.state}`)}
              </span>
            </li>
          ))}
        </ol>
        <span className="mc-play__chips">
          <Pill tone="warning">
            <Icon name="flame" size={12} />
            {t("gamification:streak.best")} · {t("gamification:streak.days", { count: streak.best })}
          </Pill>
          <Pill tone="info">
            <Icon name="snowflake" size={12} />
            {t("gamification:streak.freezes")} · {format.number(streak.freezes)}
          </Pill>
          {streak.next ? (
            <Pill tone="success">
              {t("gamification:streak.tierDay", { days: streak.next.days })} · ×{streak.next.multiplier}
            </Pill>
          ) : null}
        </span>
      </div>
    </Section>
  );
}

function History() {
  const t = useT();
  const format = useFormat();
  const operations = useQuery({
    queryKey: ["gamification", "app", "operations", 30],
    queryFn: async () =>
      (
        await api.GET("/api/v1/me/progression/operations", {
          params: { query: { days: 30, limit: 30 } as never },
        })
      ).data as Operations,
  });
  return (
    <Section title={t("media:center.play.history")}>
      {operations.isPending ? (
        <Ghosts count={4} />
      ) : !operations.data?.items?.length ? (
        <Empty icon="sparkles" title={t("media:center.play.noHistory")} />
      ) : (
        <Group>
          {operations.data.items.map((op) => (
            <Item
              key={op.id}
              icon={VALUE_ICONS[op.value] ?? "sparkles"}
              tone={op.delta < 0 ? "muted" : op.level_up ? "success" : undefined}
              title={op.label ?? op.title ?? op.name ?? t(`gamification:kind.${op.kind}`)}
              subtitle={op.reason ?? format.dateTime(op.occurred_at)}
              meta={
                <span className="mc-play__delta" data-negative={op.delta < 0 || undefined}>
                  {op.delta > 0 ? "+" : ""}
                  {format.number(op.delta)} {t(`gamification:value.${op.value}`)}
                </span>
              }
            />
          ))}
        </Group>
      )}
    </Section>
  );
}
