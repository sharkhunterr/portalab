import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import {
  type CatalogEntry,
  type PeriodKind,
  type StatResult,
  useCatalog,
  useStatistic,
} from "../../statistics/api";

/**
 * « My activity » among the app's statistics (the portal's ``/statistics/me``): my life on the portal over the
 * period — what I did day by day as the hero, then my visits, sign-ins, XP and coins earned and spent, games,
 * votes, tickets… each a tile with its figure, its days in small bars and how it moves against the period
 * before. Every figure is in words for those who do not see the bars.
 */
// the order they matter in, with their icon; any other personal statistic comes after
const ORDER: Record<string, string> = {
  "activity.my_actions": "activity",
  "activity.my_visits": "calendar",
  "users.my_sign_ins": "door-open",
  "gamification.xp_earned": "sparkles",
  "gamification.coins_earned": "coins",
  "marketplace.coins_spent": "shop",
  "gaming.my_games_started": "gamepad",
  "community.my_votes": "thumbs-up",
  "community.my_help_recognized": "heart",
  "support.my_tickets": "ticket",
};
const HERO = "activity.my_actions";

/** The app's periods in the statistics' words. */
export function statPeriod(period: string): { period: PeriodKind; days?: number } {
  if (period === "ytd") return { period: "year" };
  const days = period === "7d" ? 7 : period === "90d" ? 90 : period === "all" ? 3650 : 30;
  return { period: "last_n_days", days };
}

/** Whether there is anything of mine to show (the personal statistics the portal offers me). */
export function useMyActivity(): CatalogEntry[] {
  const catalog = useCatalog().data ?? [];
  const known = Object.keys(ORDER);
  return catalog
    .filter((entry) => entry.scope === "personal" && !entry.locked)
    .sort((a, b) => {
      const ia = known.indexOf(a.key);
      const ib = known.indexOf(b.key);
      return (ia < 0 ? known.length : ia) - (ib < 0 ? known.length : ib);
    });
}

export function ActivityStats({ period }: { period: string }) {
  const t = useT();
  const entries = useMyActivity();
  const hero = entries.find((entry) => entry.key === HERO);
  const rest = entries.filter((entry) => entry.key !== HERO);
  if (!entries.length) {
    return (
      <div className="mc-empty">
        <Icon name="activity" size={30} />
        <p>{t("statistics:empty")}</p>
      </div>
    );
  }
  return (
    <>
      <p className="mc-muted mc-activity__intro">{t("media:center.stats.activityHint")}</p>
      {hero ? <Figure entry={hero} period={period} hero /> : null}
      <ul className="mc-activity">
        {rest.map((entry) => (
          <li key={entry.key}>
            <Figure entry={entry} period={period} />
          </li>
        ))}
      </ul>
    </>
  );
}

function total(series: Array<Record<string, unknown>>): number {
  return series.reduce((sum, point) => sum + (Number(point.value) || 0), 0);
}

function Figure({ entry, period, hero = false }: { entry: CatalogEntry; period: string; hero?: boolean }) {
  const t = useT();
  const format = useFormat();
  const query = useStatistic({ key: entry.key, ...statPeriod(period) });
  const data: StatResult | undefined = query.data;
  const series = (data?.series ?? []) as Array<{ day?: string; value?: number }>;
  const value = data?.value ?? (series.length ? total(series) : null);
  const before = total((data?.previous_series ?? []) as Array<Record<string, unknown>>);
  const delta = value !== null && before > 0 ? (value - before) / before : null;
  const title = t(entry.title_key);
  const shown = value === null ? "—" : format.number(Math.round(value));
  const busy = query.isPending;
  return (
    <section
      className={hero ? "mc-stats__hero mc-activity__hero" : "mc-activity__tile"}
      aria-label={title}
      aria-busy={busy || undefined}
    >
      <small className="mc-activity__label">
        {hero ? null : <Icon name={ORDER[entry.key] ?? "chart"} size={15} />}
        {title}
      </small>
      <strong className={hero ? "mc-stats__big" : "mc-activity__value"}>{busy ? "…" : shown}</strong>
      {delta !== null ? (
        <span className="mc-stats__delta" data-trend={delta >= 0 ? "up" : "down"}>
          <Icon name={delta >= 0 ? "arrow-up" : "arrow-down"} size={14} />
          {hero ? (
            t("media:center.stats.vsBefore", { percent: format.percent(Math.abs(delta)) })
          ) : (
            // a tile is narrow: the figure alone, the words for those who do not see the arrow
            <>
              <span aria-hidden="true">{format.percent(Math.abs(delta))}</span>
              <span className="mc-sr">
                {t("media:center.stats.vsBefore", { percent: format.percent(Math.abs(delta)) })}
              </span>
            </>
          )}
        </span>
      ) : null}
      <Bars series={series} hero={hero} label={t("media:center.stats.byDay", { what: title })} />
    </section>
  );
}

/** The days as thin bars from the baseline (the figures in words: the busiest day and the active days). */
function Bars({
  series,
  hero,
  label,
}: {
  series: Array<{ day?: string; value?: number }>;
  hero: boolean;
  label: string;
}) {
  const t = useT();
  const format = useFormat();
  const values = series.map((point) => Number(point.value) || 0);
  if (values.filter((v) => v > 0).length < 2) return null;
  const max = Math.max(...values);
  const best = series[values.indexOf(max)];
  const width = 100 / values.length;
  const height = hero ? 40 : 24;
  return (
    <figure className="mc-activity__bars" data-hero={hero || undefined}>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" aria-hidden="true">
        {values.map((v, i) => {
          const h = v ? Math.max(1.5, (v / max) * (height - 2)) : 0;
          return (
            <rect
              // biome-ignore lint/suspicious/noArrayIndexKey: one bar per day, in order
              key={i}
              x={i * width + width * 0.15}
              y={height - h}
              width={width * 0.7}
              height={h}
              rx={Math.min(1, width * 0.3)}
            />
          );
        })}
      </svg>
      <figcaption className="mc-sr">
        {label}:{" "}
        {t("media:center.stats.barsSummary", {
          days: values.filter((v) => v > 0).length,
          best: best?.day ? format.date(best.day, "medium") : "—",
          value: format.number(max),
        })}
      </figcaption>
    </figure>
  );
}
