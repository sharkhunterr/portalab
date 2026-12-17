import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import { requestKey } from "../../../api/requestKey";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { MediaError, useRequestActions } from "../../media/api";
import {
  type RequestableDetails,
  type RequestableSeason,
  requestsLeft,
  useDiscoverTitle,
  useRequestQuota,
} from "../../media/discover/api";
import { Ghosts } from "./kit";
import { BottomSheet } from "./ui";

/** A film or a series the library lacks, by its address on the portal (« /media/discover/movie/123 »). */
const DISCOVER = /^\/media\/discover\/(movie|series)\/([^/?#]+)\/?$/;
export function discoverOf(route: string | null | undefined): { kind: string; tmdb: string } | null {
  const match = route ? DISCOVER.exec(route) : null;
  return match?.[1] && match[2] ? { kind: match[1], tmdb: match[2] } : null;
}

/** A season one can still ask for: neither in the library nor asked for already. */
const askable = (season: RequestableSeason) => season.status === "unknown";

/** Whether a title can still be asked for: not here, not asked — for a series, a season at least. */
export function canAsk(data: RequestableDetails): boolean {
  if (data.request || data.status === "available") return false;
  return data.kind === "movie" ? data.status === "unknown" : data.seasons.some(askable);
}

/**
 * Asking for a film or a series in the app — as the portal's form: a series' seasons still missing (all by
 * default), 4K when the service offers it, what is left of my quota; then « sent », and my requests a tap away.
 * Given only an address (a card that is not here), it reads the title first.
 */
export function RequestSheet({
  details,
  kind,
  tmdb,
  title,
  onClose,
}: {
  details?: RequestableDetails;
  kind?: string;
  tmdb?: string;
  title?: string;
  onClose: () => void;
}) {
  const fetched = useDiscoverTitle(kind ?? "", tmdb ?? "", !details);
  const data = details ?? fetched.data;
  const t = useT();
  if (!data)
    return (
      <BottomSheet label={title ?? ""} title={title} onClose={onClose}>
        {fetched.isError ? (
          <p className="mc-error" role="alert">
            {t("media:center.title.missing")}
          </p>
        ) : (
          <Ghosts count={2} />
        )}
      </BottomSheet>
    );
  return <RequestForm data={data} onClose={onClose} />;
}

function RequestForm({ data, onClose }: { data: RequestableDetails; onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const client = useQueryClient();
  const { submit } = useRequestActions();
  const quota = useRequestQuota();
  const missing = data.seasons.filter(askable).map((s) => s.number);
  const [chosen, setChosen] = useState<number[]>(missing);
  const [is4k, setIs4k] = useState(false);
  const [key] = useState(() => requestKey());
  const series = data.kind === "series" && data.seasons.length > 0;
  const left = requestsLeft(quota.data, data.kind);
  const blocked = left !== null && left <= 0;
  const open = canAsk(data);
  const error = submit.error instanceof MediaError ? submit.error : null;
  const toggle = (number: number) =>
    setChosen((current) =>
      current.includes(number)
        ? current.filter((n) => n !== number)
        : [...current, number].sort((a, b) => a - b),
    );
  const send = () =>
    submit.mutate(
      {
        ids: Object.keys(data.ids ?? {}).length ? data.ids : { tmdb: data.tmdb_id },
        kind: data.kind,
        title: data.title,
        idempotency_key: key,
        ...(series ? { seasons: chosen.length === missing.length ? null : chosen } : {}),
        is4k,
      },
      {
        onSettled: () => {
          void client.invalidateQueries({ queryKey: ["media", "quota"] });
          void client.invalidateQueries({ queryKey: ["media", "discover"] });
        },
      },
    );
  const sent = submit.isSuccess;
  return (
    <BottomSheet
      label={t("media:discover.askTitle", { title: data.title })}
      title={data.title}
      onClose={onClose}
      footer={
        sent ? (
          <button
            type="button"
            className="mc-button mc-button--primary mc-button--block"
            onClick={() => {
              onClose();
              navigate("/app/requests", { viewTransition: true });
            }}
          >
            <Icon name="inbox" size={18} />
            {t("media:discover.seeRequests")}
          </button>
        ) : open ? (
          <button
            type="button"
            className="mc-button mc-button--primary mc-button--block"
            disabled={submit.isPending || blocked || (series && chosen.length === 0)}
            onClick={send}
          >
            <Icon name={submit.isPending ? "spinner" : "plus"} size={18} />
            {t("media:center.ask.request")}
          </button>
        ) : null
      }
    >
      {sent ? (
        <p className="mc-ask__sent" role="status">
          <Icon name="check" size={20} />
          {t("media:center.ask.sent")}
        </p>
      ) : !open ? (
        <p className="mc-muted">{t("media:discover.duplicate")}</p>
      ) : (
        <div className="mc-request-form">
          {series ? (
            <fieldset className="mc-request-form__seasons">
              <legend>{t("media:discover.seasons")}</legend>
              <label className="mc-switch">
                <span>
                  <strong>{t("media:discover.allSeasons")}</strong>
                </span>
                <input
                  type="checkbox"
                  checked={chosen.length === missing.length && missing.length > 0}
                  onChange={(event) => setChosen(event.target.checked ? missing : [])}
                />
              </label>
              <div className="mc-chips" data-wrap>
                {data.seasons.map((season) => {
                  const free = askable(season);
                  const on = chosen.includes(season.number);
                  return (
                    <button
                      key={season.number}
                      type="button"
                      className="mc-chip"
                      aria-pressed={on}
                      disabled={!free}
                      onClick={() => toggle(season.number)}
                    >
                      {on ? <Icon name="check" size={14} /> : null}
                      {season.name ?? t("media:discover.season", { number: season.number })}
                      {!free ? <small> · {t(`media:discover.status.${season.status}`)}</small> : null}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ) : null}
          {data.four_k ? (
            <label className="mc-switch">
              <span>
                <strong>{t("media:discover.in4k")}</strong>
              </span>
              <input type="checkbox" checked={is4k} onChange={(event) => setIs4k(event.target.checked)} />
            </label>
          ) : null}
          {quota.data ? (
            <p className="mc-muted" data-blocked={blocked || undefined}>
              {left === null ? t("media:quota.unlimited") : t("media:center.ask.left", { count: left })}
            </p>
          ) : null}
          {error ? (
            <p className="mc-error" role="alert">
              {error.code === "media.request_duplicate"
                ? t("media:discover.duplicate")
                : error.code === "media.request_quota_exceeded"
                  ? t("media:requests.quotaExceeded")
                  : error.code === "media.request_refused"
                    ? t("media:discover.refused")
                    : t("media:center.discover.askFailed")}
            </p>
          ) : null}
        </div>
      )}
    </BottomSheet>
  );
}
