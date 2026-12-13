import { type CSSProperties, useState } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { AdminEmpty } from "../../../design-system/admin/AdminKit";
import { useT } from "../../../i18n/hooks/useT";
import { useMeasures } from "../insights/api";
import type { Acquisition, AcquisitionPoint } from "./api";

/**
 * Time to availability (027): how long my requests took to arrive — median, fastest and slowest; the
 * delays in buckets; then, one row per moment I asked at (before the release, its month, its year, an older
 * title), each request a dot on one wait scale (1 min … 1 year) and the row's median a mark — the wait read
 * in words, not in hours (issue 620: « 729 h » became « 1 mois »).
 */
const MOMENTS = ["before", "month", "year", "catalog", "unknown"] as const;

/** The wait scale's marks, in hours, with the unit each one reads in. */
const MARKS = [
  { hours: 1 / 60, unit: "minute" },
  { hours: 1, unit: "hour" },
  { hours: 24, unit: "day" },
  { hours: 168, unit: "week" },
  { hours: 720, unit: "month" },
  { hours: 8760, unit: "year" },
] as const;

type Mark = (typeof MARKS)[number];

const FLOOR = 1 / 60; // a minute: a wait shorter still sits on the scale's start

function scale(points: AcquisitionPoint[]) {
  const hours = points.map((p) => Math.max(FLOOR, p.hours));
  const least = Math.min(...hours);
  const most = Math.max(...hours);
  const low = [...MARKS].reverse().find((m) => m.hours <= least)?.hours ?? FLOOR;
  const high = MARKS.find((m) => m.hours >= most)?.hours ?? most;
  const span = Math.log(high) - Math.log(low) || 1;
  const at = (value: number) =>
    Math.min(100, Math.max(0, ((Math.log(Math.max(FLOOR, value)) - Math.log(low)) / span) * 100));
  const marks = MARKS.filter((m) => m.hours >= low && m.hours <= high);
  // the labels far enough apart to be read (a week and a month sit close on a scale up to a year)
  const labels: Mark[] = [];
  for (const mark of marks) {
    const last = labels.at(-1);
    if (!last || at(mark.hours) - at(last.hours) >= 14) labels.push(mark);
    else if (mark === marks.at(-1)) labels.splice(-1, 1, mark); // the scale's end is always named
  }
  return { at, marks, labels };
}

export function AcquisitionView({ data }: { data: Acquisition }) {
  const t = useT();
  const measures = useMeasures();
  const wait = measures.wait;
  const [shown, setShown] = useState<number | null>(null);
  const total = data.buckets.reduce((sum, b) => sum + b.count, 0);
  if (!total) return <AdminEmpty icon="clock" title={t("media:myRequests.acquisitionNone")} />;
  const points = data.points.map((point, index) => ({ ...point, index }));
  const { at, marks, labels } = scale(points);
  const medians = new Map(data.moments.map((m) => [m.moment, m]));
  const rows = MOMENTS.map((moment) => ({
    moment,
    points: points.filter((p) => p.moment === moment),
    summary: medians.get(moment),
  })).filter((row) => row.points.length);
  const asked = (days: number | null) => {
    if (days === null) return t("media:myRequests.askedUnknown");
    if (days === 0) return t("media:myRequests.askedOnRelease");
    const away = Math.abs(days); // in days, as a release date is
    const distance = away < 14 ? measures.unit(away, "day") : wait(away * 24);
    return days < 0
      ? t("media:myRequests.askedBeforeBy", { span: distance })
      : t("media:myRequests.askedAfterBy", { span: distance });
  };
  const describe = (p: AcquisitionPoint) =>
    t("media:myRequests.dot", { title: p.title, wait: wait(p.hours), asked: asked(p.asked_after_days) });
  const active = shown === null ? null : (points.find((p) => p.index === shown) ?? null);
  return (
    <div className="requests-acquisition">
      <div className="requests-cards requests-cards--row">
        <div className="requests-card">
          <span className="requests-card__label">{t("media:myRequests.median")}</span>
          <span className="requests-card__value">
            {data.median_hours !== null ? wait(data.median_hours) : "—"}
          </span>
          <span className="admin-muted">{t("media:myRequests.waiting", { count: data.pending })}</span>
        </div>
        {data.fastest[0] ? (
          <div className="requests-card">
            <span className="requests-card__label">{t("media:myRequests.fastest")}</span>
            <span className="requests-card__value" data-tone="ok">
              {wait(data.fastest[0].hours)}
            </span>
            <span className="admin-muted">{data.fastest[0].title}</span>
          </div>
        ) : null}
        {data.slowest[0] ? (
          <div className="requests-card">
            <span className="requests-card__label">{t("media:myRequests.slowest")}</span>
            <span className="requests-card__value">{wait(data.slowest[0].hours)}</span>
            <span className="admin-muted">{data.slowest[0].title}</span>
          </div>
        ) : null}
      </div>
      <div className="requests-acquisition__charts">
        <figure>
          <figcaption>{t("media:myRequests.delays")}</figcaption>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart
              data={data.buckets.map((b) => ({ ...b, label: t(`media:myRequests.bucket.${b.key}`) }))}
            >
              <XAxis dataKey="label" fontSize={12} />
              <YAxis allowDecimals={false} fontSize={12} width={28} />
              <Tooltip />
              <Bar
                dataKey="count"
                name={t("media:myRequests.stat.total")}
                fill="var(--req-bars, var(--color-accent))"
                radius={[4, 4, 0, 0]}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </figure>
        {rows.length ? (
          <figure className="requests-strips" onMouseLeave={() => setShown(null)}>
            <figcaption>{t("media:myRequests.strips")}</figcaption>
            <p className="requests-strips__hint">{t("media:myRequests.stripsHint")}</p>
            {rows.map((row) => (
              <section
                key={row.moment}
                className="requests-strips__row"
                data-moment={row.moment}
                aria-label={t(`media:myRequests.moment.${row.moment}`)}
              >
                <header className="requests-strips__head">
                  <span className="requests-swatch" />
                  <span>{t(`media:myRequests.moment.${row.moment}`)}</span>
                  <span className="requests-strips__figures">
                    {t("media:myRequests.requestCount", { count: row.points.length })}
                    {row.summary?.median_hours != null ? (
                      <>
                        {" · "}
                        {t("media:myRequests.medianShort")} <strong>{wait(row.summary.median_hours)}</strong>
                      </>
                    ) : null}
                  </span>
                </header>
                <div className="requests-strips__track">
                  {marks.map((mark) => (
                    <span
                      key={mark.hours}
                      className="requests-strips__grid"
                      style={{ "--x": `${at(mark.hours)}%` } as CSSProperties}
                      aria-hidden="true"
                    />
                  ))}
                  {row.summary?.median_hours != null ? (
                    <span
                      className="requests-strips__median"
                      style={{ "--x": `${at(row.summary.median_hours)}%` } as CSSProperties}
                      aria-hidden="true"
                    />
                  ) : null}
                  {row.points.map((point, order) => (
                    <button
                      key={point.index}
                      type="button"
                      className="requests-strips__dot"
                      data-active={shown === point.index || undefined}
                      style={
                        {
                          "--x": `${at(point.hours)}%`,
                          "--lane": ((order * 3) % 5) - 2, // a little apart, so close dots stay visible
                        } as CSSProperties
                      }
                      aria-label={describe(point)}
                      onMouseEnter={() => setShown(point.index)}
                      onFocus={() => setShown(point.index)}
                      onBlur={() => setShown(null)}
                      onClick={() => setShown(point.index)}
                    />
                  ))}
                </div>
              </section>
            ))}
            <div className="requests-strips__axis" aria-hidden="true">
              {labels.map((mark) => (
                <span
                  key={mark.hours}
                  data-edge={at(mark.hours) < 8 ? "start" : at(mark.hours) > 92 ? "end" : undefined}
                  style={{ "--x": `${at(mark.hours)}%` } as CSSProperties}
                >
                  {measures.unit(
                    1,
                    mark.unit,
                    mark.unit === "month" || mark.unit === "year" ? "long" : "short",
                  )}
                </span>
              ))}
            </div>
            <p className="requests-strips__tip" aria-live="polite">
              {active ? describe(active) : t("media:myRequests.stripsPick")}
            </p>
          </figure>
        ) : null}
      </div>
    </div>
  );
}
