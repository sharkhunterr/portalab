import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import "./metadata-cache.css";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMeasures } from "../../media/insights/api";
import { SettingCard, type SettingItem } from "../ConfigEditor";

type Stats = components["schemas"]["MetadataCacheOut"];
type Mode = "off" | "short" | "long" | "complete";

export const MODE_KEY = "media.metadataCache.mode";
export const REFRESH_KEY = "media.metadataCache.refreshHours";
export const KEEP_KEY = "media.metadataCache.keepDays";
export const METADATA_CACHE_KEYS: ReadonlySet<string> = new Set([MODE_KEY, REFRESH_KEY, KEEP_KEY]);
const MODES: readonly { mode: Mode; icon: string }[] = [
  { mode: "off", icon: "blocked" },
  { mode: "short", icon: "zap" },
  { mode: "long", icon: "database" },
  { mode: "complete", icon: "sync" },
];

/**
 * Issue 625 — Settings → Media: how the metadata services' answers (sagas, series, people, sheets, extras)
 * are kept — the way first, then only the settings that way uses, then what is kept and a way to empty it.
 */
export function MetadataCacheSettings({
  settings,
  content = true,
}: {
  settings: SettingItem[];
  /** what is kept and a way to empty it — not in the setup's wizards, where nothing is kept yet */
  content?: boolean;
}) {
  const t = useT();
  const client = useQueryClient();
  const legend = useId();
  const of = (key: string) => settings.find((item) => item.key === key);
  const modeItem = of(MODE_KEY);
  const refresh = of(REFRESH_KEY);
  const keep = of(KEEP_KEY);
  const mode = (typeof modeItem?.value === "string" ? modeItem.value : "long") as Mode;
  const stats = useQuery({
    queryKey: ["admin", "media", "metadata-cache"],
    queryFn: async () => (await api.GET("/api/v1/admin/media/metadata-cache")).data as Stats,
    enabled: content,
  });
  const [error, setError] = useState(false);
  const choose = useMutation({
    mutationFn: async (next: Mode) => {
      const body = {
        changes: [{ key: MODE_KEY, value: next, scope: "global" as const, scope_ref: "", unset: false }],
        reason: "",
      };
      const { error: failed } = await api.PUT("/api/v1/admin/config", { body });
      if (failed) throw new Error("not applied");
    },
    onMutate: () => setError(false),
    onError: () => setError(true),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["admin", "config"] });
      void client.invalidateQueries({ queryKey: ["admin", "media", "metadata-cache"] });
    },
  });
  const empty = useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/v1/admin/media/metadata-cache");
    },
    onSettled: () => void client.invalidateQueries({ queryKey: ["admin", "media", "metadata-cache"] }),
  });
  if (!modeItem) return null;
  return (
    <section className="settings-explorer__section metadata-cache" aria-labelledby={legend}>
      <h3 id={legend}>
        <Icon name="database" size={18} /> {t("admin:metadataCache.title")}
      </h3>
      <p className="admin-muted">{t("admin:metadataCache.hint")}</p>
      <div className="metadata-cache__modes" role="radiogroup" aria-labelledby={legend}>
        {MODES.map(({ mode: value, icon }) => (
          <label key={value} className="metadata-cache__mode" data-checked={value === mode || undefined}>
            <input
              type="radio"
              name="metadata-cache-mode"
              value={value}
              checked={value === mode}
              disabled={choose.isPending}
              aria-label={t(`admin:metadataCache.mode.${value}`)}
              aria-describedby={`${legend}-${value}`}
              onChange={() => choose.mutate(value)}
            />
            <span className="metadata-cache__mode-title">
              <Icon name={icon} size={16} />
              {t(`admin:metadataCache.mode.${value}`)}
              {value === "long" ? (
                <span className="metadata-cache__recommended">{t("admin:metadataCache.recommended")}</span>
              ) : null}
            </span>
            <span className="metadata-cache__mode-hint" id={`${legend}-${value}`}>
              {t(`admin:metadataCache.modeHint.${value}`)}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p className="form-error" role="alert">
          {t("admin:config.failed")}
        </p>
      ) : null}
      {mode !== "off" ? (
        <ul className="setting-cards">
          {refresh ? <SettingCard key={`${REFRESH_KEY}:${String(refresh.value)}`} item={refresh} /> : null}
          {keep && (mode === "long" || mode === "complete") ? (
            <SettingCard key={`${KEEP_KEY}:${String(keep.value)}`} item={keep} />
          ) : null}
        </ul>
      ) : null}
      {content ? (
        <CacheContent stats={stats.data} busy={empty.isPending} onEmpty={() => empty.mutate()} />
      ) : null}
    </section>
  );
}

function CacheContent({
  stats,
  busy,
  onEmpty,
}: {
  stats: Stats | undefined;
  busy: boolean;
  onEmpty: () => void;
}) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  if (!stats) return null;
  const kept = stats.stored || stats.memory;
  return (
    <div className="metadata-cache__content">
      <p role="status">
        {kept
          ? t("admin:metadataCache.kept", {
              count: kept,
              size: measures.bytes(stats.bytes),
              stored: stats.stored,
            })
          : t("admin:metadataCache.empty")}
        {stats.oldest ? ` · ${t("admin:metadataCache.oldest", { date: format.date(stats.oldest) })}` : ""}
      </p>
      <Button
        variant="secondary"
        disabled={busy || !kept}
        onClick={() => {
          if (globalThis.confirm(t("admin:metadataCache.emptyConfirm"))) onEmpty();
        }}
      >
        <Icon name="trash" size={16} /> {t("admin:metadataCache.emptyAction")}
      </Button>
    </div>
  );
}
