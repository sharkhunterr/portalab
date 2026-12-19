import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { metadataImage } from "../detail/Enrichment";

/** The statistics pages' small pieces: a figure's trend against the period before, and ranked thin bars. */
export function Trend({ now, before }: { now: number; before: number | undefined }) {
  const t = useT();
  const format = useFormat();
  if (before === undefined || before === 0) return null;
  const ratio = (now - before) / before;
  const tone = ratio > 0.02 ? "up" : ratio < -0.02 ? "down" : "flat";
  return (
    <span className="insights-trend" data-trend={tone}>
      <Icon name={tone === "up" ? "arrow-up" : tone === "down" ? "arrow-down" : "minus"} size={14} />
      {t("media:insights.trend", { value: format.percent(Math.abs(ratio)) })}
    </span>
  );
}

export function Bars({
  rows,
  value,
  max: top,
}: {
  rows: Array<{ key: string; label: string; amount: number; hint?: string; image?: string | null }>;
  value: (n: number) => string;
  /** what a full bar stands for (a share: 1) — the largest row's amount otherwise */
  max?: number;
}) {
  const max = top ?? Math.max(1, ...rows.map((r) => r.amount));
  return (
    <ol className="insights-bars">
      {rows.map((row) => (
        <li key={row.key} data-portrait={row.image !== undefined || undefined}>
          {row.image !== undefined ? (
            <span className="insights-bars__portrait" aria-hidden="true">
              {row.image ? (
                <img src={metadataImage(row.image, "w185") ?? ""} alt="" loading="lazy" />
              ) : (
                row.label
                  .split(/\s+/)
                  .map((w) => w[0])
                  .join("")
                  .slice(0, 2)
                  .toUpperCase()
              )}
            </span>
          ) : null}
          <span className="insights-bars__label">
            {row.label}
            {row.hint ? <span className="admin-muted"> · {row.hint}</span> : null}
          </span>
          <span className="insights-bars__value">{value(row.amount)}</span>
          <span className="insights-bars__track" aria-hidden="true">
            <span className="insights-bars__fill" style={{ inlineSize: `${(row.amount / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ol>
  );
}
