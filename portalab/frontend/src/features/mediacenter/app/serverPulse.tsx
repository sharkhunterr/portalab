import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useId, useState } from "react";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { adminTexts } from "../../../i18n/bundled";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";

/**
 * The servers in the status sheet (Glances, Unraid — only those added and enabled, only what they report):
 * the processor and the memory now and over the last hour, each as a small chart one can run a finger
 * along, and how full the storage is. Asked again every 15 seconds while the sheet is open. The processor
 * and the memory are for those who may see the infrastructure; the storage for any member. Administrators
 * choose which servers show (none at all, if they like) from the section's own button.
 */
export interface ServerPulseItem {
  service_id: string;
  name: string;
  cpu: number | null;
  ram: number | null;
  storage: number | null;
  cpu_trend: number[];
  ram_trend: number[];
}

/** A server that could show, and whether it does (administrators only). */
export interface PulseChoice {
  service_id: string;
  name: string;
  shown: boolean;
}

export interface ServerPulseData {
  items: ServerPulseItem[];
  servers?: PulseChoice[];
}

export const PULSE_EVERY_MS = 15_000;
export const PULSE_KEY = ["infrastructure", "pulse"] as const;

// the administrator's choice of servers: loaded when opened
const ServerChooser = lazy(async () => (await Promise.all([import("./serverChooser"), adminTexts()]))[0]);

export function useServerPulse(enabled: boolean) {
  return useQuery({
    queryKey: PULSE_KEY,
    enabled,
    retry: false,
    refetchInterval: PULSE_EVERY_MS,
    queryFn: async () => {
      const data = (await api.GET("/api/v1/infrastructure/pulse")).data as unknown as ServerPulseData;
      return { items: data?.items ?? [], servers: data?.servers };
    },
  });
}

export function ServerPulse({ enabled }: { enabled: boolean }) {
  const t = useT();
  const [choosing, setChoosing] = useState(false);
  const data = useServerPulse(enabled).data;
  const servers = data?.items ?? [];
  const choices = data?.servers ?? [];
  if (!servers.length && !choices.length) return null;
  return (
    <section className="mc-status__group" aria-label={t("media:center.status.servers")}>
      <h3>
        {t("media:center.status.servers")}
        {choices.length ? (
          <button
            type="button"
            className="mc-status__choose"
            aria-label={t("media:center.status.chooseServers")}
            onClick={() => setChoosing(true)}
          >
            <Icon name="sliders" size={15} />
          </button>
        ) : null}
      </h3>
      {!servers.length ? <p className="mc-status__none">{t("media:center.status.noServerShown")}</p> : null}
      {choosing ? (
        <Suspense fallback={null}>
          <ServerChooser choices={choices} onClose={() => setChoosing(false)} />
        </Suspense>
      ) : null}
      {servers.map((server) => (
        <div key={server.service_id} className="mc-server">
          {servers.length > 1 ? <strong className="mc-server__name">{server.name}</strong> : null}
          <Gauge kind="cpu" now={server.cpu} trend={server.cpu_trend} />
          <Gauge kind="ram" now={server.ram} trend={server.ram_trend} />
          {server.storage !== null ? <Disk used={server.storage} /> : null}
        </div>
      ))}
    </section>
  );
}

/** A metric now, and its last hour as a small area chart: a finger (or the pointer) on it reads a point. */
function Gauge({ kind, now, trend }: { kind: "cpu" | "ram"; now: number | null; trend: number[] }) {
  const t = useT();
  const format = useFormat();
  const [read, setRead] = useState<number | null>(null);
  const fade = `fade-${useId().replace(/:/g, "")}`;
  const values = now === null ? trend : [...trend, now];
  if (!values.length) return null;
  const label = t(`media:center.status.metric.${kind}`);
  const shown = read !== null ? values[read] : (now ?? values[values.length - 1]);
  const pct = (value: number | undefined) => format.percent(Math.max(0, value ?? 0) / 100);
  const minutes =
    read !== null ? Math.round(((values.length - 1 - read) / Math.max(1, values.length - 1)) * 60) : 0;
  const x = (i: number) => (values.length < 2 ? 100 : (i / (values.length - 1)) * 100);
  const y = (v: number) => 30 - (Math.min(100, Math.max(0, v)) / 100) * 28;
  const line = values.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(2)} ${y(v).toFixed(2)}`).join(" ");
  const point = (clientX: number, box: DOMRect) =>
    setRead(Math.round(((clientX - box.left) / Math.max(1, box.width)) * (values.length - 1)));
  return (
    <div className="mc-server__metric" data-kind={kind}>
      <span className="mc-server__head">
        <span>{label}</span>
        <strong>
          {pct(shown)}
          {read !== null && minutes > 0 ? (
            <small> · {t("media:center.status.minutesAgo", { count: minutes })}</small>
          ) : null}
        </strong>
      </span>
      <svg
        className="mc-server__chart"
        viewBox="0 0 100 32"
        preserveAspectRatio="none"
        role="img"
        aria-label={t("media:center.status.trend", {
          metric: label,
          now: pct(now ?? values[values.length - 1]),
          low: pct(Math.min(...values)),
          high: pct(Math.max(...values)),
        })}
        onPointerMove={(event) => point(event.clientX, event.currentTarget.getBoundingClientRect())}
        onPointerDown={(event) => point(event.clientX, event.currentTarget.getBoundingClientRect())}
        onPointerLeave={() => setRead(null)}
        onPointerCancel={() => setRead(null)}
      >
        <defs>
          <linearGradient id={fade} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="mc-server__fade-top" />
            <stop offset="100%" className="mc-server__fade-bottom" />
          </linearGradient>
        </defs>
        <path className="mc-server__area" d={`${line} L100 32 L0 32 Z`} fill={`url(#${fade})`} />
        <path className="mc-server__line" d={line} vectorEffect="non-scaling-stroke" />
        {read !== null ? (
          <line
            className="mc-server__cursor"
            x1={x(read)}
            x2={x(read)}
            y1={0}
            y2={32}
            vectorEffect="non-scaling-stroke"
          />
        ) : null}
      </svg>
    </div>
  );
}

/** How full the storage is, as a bar. */
function Disk({ used }: { used: number }) {
  const t = useT();
  const format = useFormat();
  const label = t("media:center.status.metric.storage");
  return (
    <div className="mc-server__metric" data-kind="storage" data-full={used >= 90 || undefined}>
      <span className="mc-server__head">
        <span>{label}</span>
        <strong>{format.percent(used / 100)}</strong>
      </span>
      <meter className="mc-server__bar" aria-label={label} min={0} max={100} high={90} value={used} />
    </div>
  );
}
