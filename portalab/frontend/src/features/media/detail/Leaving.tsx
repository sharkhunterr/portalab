import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useLocation } from "react-router";
import { api } from "../../../api/client";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useNotify } from "../../../design-system/components/Notification";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSlots } from "../../../shell/slots/providers";
import { LeavingWhy } from "./LeavingWhy";

export interface LeavingEntry {
  kind: string;
  title: string;
  /** the rule's name */
  collection: string;
  added_at: string;
  delete_at: string | null;
  size: number | null;
}
export interface LeavingStatus {
  configured: boolean;
  leaving: LeavingEntry[];
  delete_at: string | null;
  saved: { at: string; me: boolean } | null;
  credits: number;
}

/** #57: the shop's rescue products (the cheaper first). */
export const RESCUE_SHOP = "/marketplace?type=media_rescue";

/** #57: whether the library's cleanup will delete this title (and when, by which rule), and my rescues. */
export function useLeaving(objectId: string) {
  return useQuery({
    queryKey: ["media", "leaving", objectId],
    enabled: Boolean(objectId),
    retry: false,
    staleTime: 60_000,
    queryFn: async () =>
      (
        await api.GET("/api/v1/media/{object_id}/leaving", {
          params: { path: { object_id: objectId } },
        })
      ).data as unknown as LeavingStatus,
  });
}

/** #57: « Save this title » with a rescue bought in the shop — for everyone. */
/** #57: every title the cleanup will delete (or some of its seasons) — the badge on the posters. */
export interface LeavingMark {
  id: string;
  at: string | null;
  seasons: number;
}

export function useLeavingMarks() {
  return useQuery({
    queryKey: ["media", "leaving-marks"],
    retry: false,
    staleTime: 300_000,
    queryFn: async () => {
      const data = (await api.GET("/api/v1/media/leaving")).data as unknown as { items?: LeavingMark[] };
      return new Map((data?.items ?? []).map((mark) => [mark.id, mark]));
    },
  });
}

/** The poster's word for a title leaving the library (« leaving in 3 days »), none for the others. */
export function useLeavingFlag(): (id: string | null | undefined) => string | null {
  const t = useT();
  const format = useFormat();
  const marks = useLeavingMarks().data;
  return (id) => {
    const mark = id ? marks?.get(id) : undefined;
    if (!mark) return null;
    return mark.at
      ? t("media:widget.leaving.on", { when: format.relative((Date.parse(mark.at) - Date.now()) / 1000) })
      : t("media:widget.leaving.someday");
  };
}

export function useKeepTitle(objectId: string) {
  const t = useT();
  const notify = useNotify();
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/v1/media/{object_id}/leaving/keep", {
        params: { path: { object_id: objectId } },
      });
      if (error) throw error;
      return data as unknown as LeavingStatus;
    },
    onSuccess: (data) => {
      client.setQueryData(["media", "leaving", objectId], data);
      void client.invalidateQueries({ queryKey: ["widget", "media.leaving"] });
      void client.invalidateQueries({ queryKey: ["media", "leaving-marks"] });
      notify({ severity: "success", title: t("media:leaving.done") });
    },
    onError: () => notify({ severity: "warning", title: t("media:leaving.failed") }),
  });
}

/** #57: what a leaving title's notice says — when it goes (or some seasons). */
export function useLeavingWords() {
  const t = useT();
  const format = useFormat();
  const when = (iso: string) => format.relative((Date.parse(iso) - Date.now()) / 1000);
  return (data: LeavingStatus) => {
    const seasons = data.leaving.filter((entry) => entry.kind === "season").length;
    const whole = data.leaving.some((entry) => entry.kind !== "season");
    const message = data.delete_at
      ? whole || !seasons
        ? t("media:leaving.when", { when: when(data.delete_at) })
        : t("media:leaving.seasons", { count: seasons, when: when(data.delete_at) })
      : `${t("media:leaving.undated")} ${t("media:leaving.why.noDate")}`;
    const saved = data.saved
      ? t(data.saved.me ? "media:leaving.saved_me" : "media:leaving.saved", { when: when(data.saved.at) })
      : null;
    return { message, saved };
  };
}

/**
 * « Leaving soon » (#57): when the library's cleanup (Maintainerr) will delete this title — or some of its
 * seasons — and, with a rescue bought in the shop, « Save this title » (for everyone). Once saved, a line
 * says so; « Ask the assistant » asks why it goes, when, and how to keep it. Nothing when the cleanup tool is
 * not connected or the title is not on its list.
 */
export function LeavingNotice({ objectId, title }: { objectId: string; title?: string | undefined }) {
  const t = useT();
  const { ai } = useSlots();
  const location = useLocation();
  const status = useLeaving(objectId);
  const keep = useKeepTitle(objectId);
  const words = useLeavingWords();
  const [why, setWhy] = useState(false);
  const data = status.data;
  if (!data?.configured) return null;
  const { message, saved } = words(data);
  if (saved && !data.leaving.length) {
    return (
      <p className="media-leaving" data-state="saved">
        <Icon name="shield" size={16} />
        {saved}
      </p>
    );
  }
  if (!data.leaving.length) return null;
  return (
    <section className="media-leaving" data-state="leaving" aria-label={t("media:leaving.title")}>
      <Icon name="trash" size={18} />
      <div className="media-leaving__text">
        <strong>{t("media:leaving.title")}</strong>
        <p>{message}</p>
        <button
          type="button"
          className="media-leaving__more"
          aria-expanded={why}
          onClick={() => setWhy((was) => !was)}
        >
          {t("media:leaving.why.more")}
          <Icon name={why ? "chevron-up" : "chevron-down"} size={14} />
        </button>
      </div>
      <div className="media-leaving__actions">
        <div className="media-leaving__rescue">
          {data.credits > 0 ? (
            <Button variant="primary" onClick={() => keep.mutate()} disabled={keep.isPending}>
              <Icon name="shield" size={16} />
              {t("media:leaving.save")}
            </Button>
          ) : (
            <Link className="ds-button ds-button--secondary" to={RESCUE_SHOP}>
              <Icon name="shop" size={16} />
              {t("media:leaving.buy")}
            </Link>
          )}
          <small>{t("media:leaving.credits", { count: data.credits })}</small>
        </div>
        {ai?.available && title ? (
          <button
            type="button"
            className="ds-button ds-button--quiet"
            onClick={() => ai.open({ route: location.pathname, question: t("media:leaving.ask", { title }) })}
          >
            <Icon name="sparkles" size={16} /> {t("media:journey.askButton")}
          </button>
        ) : null}
      </div>
      {why ? (
        <div className="media-leaving__why">
          <LeavingWhy objectId={objectId} entries={data.leaving} />
        </div>
      ) : null}
    </section>
  );
}
