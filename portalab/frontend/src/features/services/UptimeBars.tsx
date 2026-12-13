import { useQuery } from "@tanstack/react-query";
import { api } from "../../api/client";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import "./uptime.css";

interface Bucket {
  start: string;
  gap: boolean;
  availability?: number;
}

/**
 * 027: the last 48 hours as a battery of micro-bars — one per hour, green when every check passed, amber
 * when some failed, red when the service was mostly out, grey without checks; each bar tells its hour.
 * ``hours``: fewer of them where there is less room (the phone app's two columns: 24, issue 620).
 */
export function UptimeBars({ serviceId, hours = 48 }: { serviceId: string; hours?: number }) {
  const t = useT();
  const format = useFormat();
  const history = useQuery({
    queryKey: ["services", serviceId, `uptime${hours}`],
    staleTime: 5 * 60_000,
    retry: false,
    queryFn: async () => {
      const from = new Date(Date.now() - hours * 3600_000).toISOString();
      const data = (
        await api.GET("/api/v1/services/{service_id}/health/history", {
          params: { path: { service_id: serviceId }, query: { from } },
        })
      ).data as unknown as { buckets?: Bucket[] };
      return Array.isArray(data?.buckets) ? data.buckets.slice(-hours) : [];
    },
  });
  const buckets = history.data ?? [];
  if (!buckets.length) return <span className="uptime-bars" data-empty="true" aria-hidden="true" />;
  const level = (b: Bucket) =>
    b.gap || b.availability === undefined
      ? "none"
      : b.availability >= 0.99
        ? "ok"
        : b.availability >= 0.75
          ? "partial"
          : "down";
  const measured = buckets.filter((b) => !b.gap && b.availability !== undefined);
  const mean = measured.length
    ? measured.reduce((sum, b) => sum + (b.availability ?? 0), 0) / measured.length
    : null;
  return (
    <span
      className="uptime-bars"
      role="img"
      aria-label={t(hours <= 24 ? "support:status.uptime24" : "support:status.uptime48", {
        percent: mean === null ? "—" : format.percent(mean),
      })}
    >
      {buckets.map((bucket) => (
        <span
          key={bucket.start}
          data-level={level(bucket)}
          title={`${format.dateTime(bucket.start)} · ${
            bucket.gap || bucket.availability === undefined
              ? t("support:status.noCheck")
              : format.percent(bucket.availability)
          }`}
        />
      ))}
    </span>
  );
}
