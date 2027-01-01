import { Link } from "react-router";
import { AdminSection } from "../../../design-system/admin/AdminKit";
import { BarsChart } from "../../../design-system/charts/Charts";
import { Icon } from "../../../design-system/components/Icon";
import { uiLocale } from "../../../i18n/format/uiLocale";
import { useBytes } from "../../../i18n/format/useBytes";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../api";
import { KIND_ICONS } from "../MediaGrid";
import { type StorageStats, useStorage } from "./api";
import { useRank } from "./Versus";
import "./connections.css";

type Part = { key: "requests" | "library" | "other" | "free"; bytes: number };

/** The server's disk cut in what I asked for, the rest of the library, everything else and what is free —
 * the library alone when no server tells its disks. */
export function partsOf({ disk, library, requests }: StorageStats): Part[] {
  const asked = Math.min(requests.bytes, library.bytes);
  const parts: Part[] = [
    { key: "requests", bytes: asked },
    { key: "library", bytes: library.bytes - asked },
  ];
  // a library larger than what is used: it is on another server than the one that tells its disks
  if (disk && disk.used >= library.bytes) {
    parts.push({ key: "other", bytes: disk.used - library.bytes });
    parts.push({ key: "free", bytes: Math.max(0, disk.total - disk.used) });
  }
  return parts.filter((part) => part.bytes > 0);
}

/** What the library takes, for the « Serveur » statistics: the disk, then each kind of title. */
export function DiskBar({ data, whose }: { data: StorageStats; whose: "me" | "household" | "all" }) {
  const t = useT();
  const format = useFormat();
  const bytes = useBytes();
  const parts = partsOf(data);
  const total = parts.reduce((sum, part) => sum + part.bytes, 0);
  return (
    <div className="disk">
      <div className="disk__bar" aria-hidden="true">
        {parts.map((part) => (
          <span key={part.key} data-part={part.key} style={{ flexGrow: part.bytes }} />
        ))}
      </div>
      <ul className="disk__legend">
        {parts.map((part) => (
          <li key={part.key} data-part={part.key}>
            <span>{t(`media:connections.disk.${part.key === "requests" ? `of_${whose}` : part.key}`)}</span>
            <strong>{bytes(part.bytes)}</strong>
            <small>{share(part.bytes / total, format.percent)}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** « 0 % » would say nothing of a few gigabytes among terabytes. */
const share = (ratio: number, percent: (ratio: number) => string) =>
  ratio > 0 && ratio < 0.01 ? `< ${percent(0.01)}` : percent(ratio);

/**
 * Issue 682 — the room my requests take (my household's, or everybody's): on the server's disk, by title, and
 * as it grew. Beside the requests' other figures, over the same period.
 */
export function StorageSections({ period, scope }: { period: string; scope: "me" | "household" | "all" }) {
  const t = useT();
  const format = useFormat();
  const bytes = useBytes();
  const rank = useRank();
  const data = useStorage(scope, period).data;
  if (!data?.requests.bytes) return null; // nothing on the disk, or no service tells the sizes
  const { requests, standing, library } = data;
  const month = (iso: string) =>
    new Date(iso).toLocaleDateString(uiLocale(), { month: "short", year: "2-digit", timeZone: "UTC" });
  return (
    <>
      <AdminSection
        title={t("media:connections.disk.title")}
        description={t("media:connections.disk.hint")}
        icon="hard-drive"
        span="full"
      >
        <p className="disk__headline">
          <strong>{bytes(requests.bytes)}</strong>
          <span>
            {t("media:connections.disk.headline", {
              count: requests.on_disk,
              share: share(requests.bytes / Math.max(1, library.bytes), format.percent),
            })}
          </span>
        </p>
        <DiskBar data={data} whose={scope} />
        <ul className="disk__notes">
          {standing ? (
            <li>
              <Icon name="users" size={15} />
              {rank(standing)} · {t("media:connections.versus.middle", { value: bytes(standing.median) })}
            </li>
          ) : null}
          {requests.unwatched ? (
            <li>
              <Icon name="eye" size={15} />
              {t(`media:connections.disk.unwatched${scope === "all" ? "All" : ""}`, {
                size: bytes(requests.unwatched),
              })}
            </li>
          ) : null}
        </ul>
      </AdminSection>
      <AdminSection title={t("media:connections.disk.biggest")} icon="layers">
        <ol className="disk__titles">
          {requests.biggest.map((title) => {
            const poster = imageUrl(title.image_id ?? null);
            return (
              <li key={title.id}>
                <span className="disk__poster" aria-hidden="true">
                  {poster ? (
                    <img src={poster} alt="" loading="lazy" />
                  ) : (
                    <Icon name={KIND_ICONS[title.kind] ?? "film"} size={16} />
                  )}
                </span>
                <span className="disk__title">
                  <Link to={`/media/${title.id}`}>{title.title}</Link>
                  <small>
                    {t(title.watched ? "media:connections.disk.seen" : "media:connections.disk.unseen")}
                  </small>
                </span>
                <strong>{bytes(title.bytes)}</strong>
              </li>
            );
          })}
        </ol>
      </AdminSection>
      {requests.growth.length > 1 ? (
        <AdminSection
          title={t("media:connections.disk.growth")}
          description={t("media:connections.disk.growthHint")}
          icon="trending"
        >
          <BarsChart
            data={requests.growth.map((g) => ({ label: g.date, bytes: g.bytes }))}
            x="label"
            height={220}
            legend={false}
            xFormat={month}
            format={(value) => bytes(value)}
            yFormat={(value) => (value ? bytes(value) : "0")}
            series={[{ key: "bytes", label: t("media:connections.disk.of_me"), color: "var(--chart-1)" }]}
          />
        </AdminSection>
      ) : null}
    </>
  );
}
