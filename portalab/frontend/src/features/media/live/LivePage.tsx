import type React from "react";
import { useCallback, useEffect, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { PageHeader } from "../../../design-system/components/PageHeader";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { loadPrefs } from "../player/prefs";
import {
  airingName,
  type LiveAiring,
  type LiveChannel,
  liveImage,
  onAir,
  shareOf,
  useLiveGuide,
  useNow,
} from "./api";
import { LivePlayer, useLength } from "./LivePlayer";
import "./live.css";

/** An airing's picture — the TV's icon when there is none, or when the tuner has none to give. */
export function LivePicture({ image }: { image: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!image || failed === image) return <Icon name="tv" size={36} />;
  return <img src={liveImage(image)} alt="" loading="lazy" onError={() => setFailed(image)} />;
}

/** Issue 553 — one channel of the guide: its logo, what is on (its picture, how far), what comes next. */
export function LiveCard({
  channel,
  onOpen,
  onFocus,
  now,
}: {
  channel: LiveChannel;
  onOpen: () => void;
  onFocus?: (() => void) | undefined;
  now: number;
}) {
  const t = useT();
  const format = useFormat();
  const { current, next } = onAir(channel, now);
  const name = current ? airingName(current) : null;
  return (
    <button
      type="button"
      className="live-card"
      onClick={onOpen}
      onFocus={onFocus}
      onMouseEnter={onFocus}
      data-nav
      data-id={channel.key}
    >
      <span className="live-card__picture">
        <LivePicture image={current?.image ?? null} />
        <span className="live-card__logo">
          {channel.logo ? <img src={liveImage(channel.logo)} alt="" loading="lazy" /> : null}
          {channel.number} · {channel.name}
        </span>
        <span className="live-card__on">{t("media:live.onAir")}</span>
      </span>
      <span className="live-card__body">
        <span className="live-card__title">{name?.title ?? t("media:live.noGuide")}</span>
        {name?.sub ? <span className="live-card__sub">{name.sub}</span> : null}
        {current ? (
          <span className="live-card__times">
            <span>{format.time(current.begins_at)}</span>
            <span className="live-card__progress" aria-hidden="true">
              <span style={{ inlineSize: `${shareOf(current, now) * 100}%` }} />
            </span>
            <span>{format.time(current.ends_at)}</span>
          </span>
        ) : null}
        {next ? (
          <span className="live-card__next">
            {t("media:live.next", { time: format.time(next.begins_at), title: airingName(next).title })}
          </span>
        ) : null}
      </span>
    </button>
  );
}

const SPAN_MS = 6 * 3600_000; // the grid's width: six hours from the half hour gone
const PX_PER_MIN = 6;
const STEP_MS = 30 * 60_000;

/** An airing of the grid: where it starts and how wide it is, clipped to the grid's span. */
function placed(airing: LiveAiring, start: number): { left: number; width: number } | null {
  const begins = Math.max(Date.parse(airing.begins_at), start);
  const ends = Math.min(Date.parse(airing.ends_at), start + SPAN_MS);
  if (ends <= begins) return null;
  return { left: ((begins - start) / 60_000) * PX_PER_MIN, width: ((ends - begins) / 60_000) * PX_PER_MIN };
}

/** The guide's grid: six hours of every channel, a line where it is now (this page's, and the phone app's). */
export function GuideGrid({
  channels,
  now,
  chosen,
  onChoose,
  onWatch,
}: {
  channels: LiveChannel[];
  now: number;
  chosen?: LiveAiring | undefined;
  onChoose: (channel: LiveChannel, airing: LiveAiring) => void;
  onWatch: (key: string) => void;
}) {
  const t = useT();
  const format = useFormat();
  const start = Math.floor(now / STEP_MS) * STEP_MS;
  const marks = Array.from({ length: SPAN_MS / STEP_MS }, (_, i) => start + i * STEP_MS);
  const width = (SPAN_MS / 60_000) * PX_PER_MIN;
  return (
    <div className="epg" style={{ "--epg-width": `${width}px` } as React.CSSProperties}>
      <div className="epg__row epg__row--ruler" aria-hidden="true">
        <span className="epg__channel" />
        <span className="epg__line">
          {marks.map((mark) => (
            <span
              key={mark}
              className="epg__mark"
              style={{ insetInlineStart: `${((mark - start) / 60_000) * PX_PER_MIN}px` }}
            >
              {format.time(new Date(mark))}
            </span>
          ))}
        </span>
      </div>
      {channels.map((channel) => (
        <div key={channel.key} className="epg__row">
          <button
            type="button"
            className="epg__channel"
            onClick={() => onWatch(channel.key)}
            aria-label={t("media:live.watchChannel", { name: `${channel.number} ${channel.name}` })}
          >
            {channel.logo ? <img src={liveImage(channel.logo)} alt="" loading="lazy" /> : null}
            <span>
              <strong>{channel.number}</strong> {channel.name}
            </span>
            <Icon name="play" size={16} />
          </button>
          <span className="epg__line">
            {channel.airings.map((airing) => {
              const at = placed(airing, start);
              if (!at) return null;
              const name = airingName(airing);
              const on = Date.parse(airing.begins_at) <= now && now < Date.parse(airing.ends_at);
              return (
                <button
                  key={`${airing.begins_at}-${airing.title}`}
                  type="button"
                  className="epg__airing"
                  data-on={on || undefined}
                  aria-pressed={chosen === airing}
                  style={{ insetInlineStart: `${at.left}px`, inlineSize: `${at.width}px` }}
                  title={`${format.time(airing.begins_at)} – ${format.time(airing.ends_at)} · ${name.title}${name.sub ? ` · ${name.sub}` : ""}`}
                  onClick={() => onChoose(channel, airing)}
                >
                  <span className="epg__title">{name.title}</span>
                  {at.width > 90 ? (
                    <span className="epg__time">
                      {format.time(airing.begins_at)} – {format.time(airing.ends_at)}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </span>
        </div>
      ))}
      <span
        className="epg__now"
        aria-hidden="true"
        style={{
          insetInlineStart: `calc(var(--epg-channel) + ${((now - start) / 60_000) * PX_PER_MIN}px)`,
        }}
      />
    </div>
  );
}

/**
 * ``/media/live``: the TV guide of every channel — a grid of six hours, a line where it is now; an airing
 * chosen tells what it is (its picture, its summary) and its channel is one button away.
 */
export function LivePage() {
  const t = useT();
  const navigate = useNavigate();
  const guide = useLiveGuide();
  const now = useNow();
  const data = guide.data;
  const [chosen, setChosen] = useState<{ channel: LiveChannel; airing: LiveAiring } | null>(null);
  const watch = (key: string) => navigate(`/media/live/${encodeURIComponent(key)}`);
  return (
    <div className="live-guide">
      <PageHeader level={2} title={t("media:live.guide")} context={t("media:live.pitch")} />
      {guide.isPending ? <FunctionalState state="loading" /> : null}
      {guide.isError ? <FunctionalState state="unavailable" onRetry={() => guide.refetch()} /> : null}
      {data && !data.enabled ? (
        <FunctionalState state="unavailable" label={t(`media:live.closed.${data.reason ?? "disabled"}`)} />
      ) : null}
      {data?.enabled && data.channels.length === 0 ? (
        <FunctionalState state="no-data" label={t("media:live.noChannel")} />
      ) : null}
      {data?.enabled && data.channels.length ? (
        <>
          <GuideGrid
            channels={data.channels}
            now={now}
            chosen={chosen?.airing}
            onChoose={(channel, airing) => setChosen({ channel, airing })}
            onWatch={watch}
          />
          {chosen ? (
            <AiringDetails
              channel={chosen.channel}
              airing={chosen.airing}
              now={now}
              onWatch={() => watch(chosen.channel.key)}
              onClose={() => setChosen(null)}
            />
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** An airing chosen in the guide: its picture, what it is, when, and its channel to watch. */
function AiringDetails({
  channel,
  airing,
  now,
  onWatch,
  onClose,
}: {
  channel: LiveChannel;
  airing: LiveAiring;
  now: number;
  onWatch: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const format = useFormat();
  const length = useLength();
  const name = airingName(airing);
  const on = Date.parse(airing.begins_at) <= now && now < Date.parse(airing.ends_at);
  return (
    <section className="epg-details" aria-label={name.title}>
      <span className="epg-details__picture">
        <LivePicture image={airing.image} />
      </span>
      <div className="epg-details__body">
        <p className="epg-details__channel">
          {channel.number} · {channel.name}
          {on ? <span className="live-card__on">{t("media:live.onAir")}</span> : null}
        </p>
        <h3>{name.title}</h3>
        {name.sub ? <p className="epg-details__sub">{name.sub}</p> : null}
        <p className="epg-details__when">
          {format.time(airing.begins_at)} – {format.time(airing.ends_at)} · {length(airing)}
          {airing.rating ? ` · ${airing.rating}` : ""}
          {airing.year ? ` · ${airing.year}` : ""}
        </p>
        {airing.summary ? <p className="epg-details__summary">{airing.summary}</p> : null}
        <div className="epg-details__actions">
          <button type="button" className="ds-button ds-button--primary" onClick={onWatch}>
            <Icon name="play" size={16} />
            {t("media:live.watchChannel", { name: channel.name })}
          </button>
          <button type="button" className="ds-button ds-button--secondary" onClick={onClose}>
            {t("media:live.guideClose")}
          </button>
        </div>
      </div>
    </section>
  );
}

/**
 * ``/media/live/<channel>`` — and the apps' ``/app/live/<channel>``, ``/tv/live/<channel>``: a channel over the
 * whole screen. Zapping replaces the address (back leaves the channels, not each one seen).
 */
/** The quality chosen in the player (remembered in this browser), when the server allows it; else its best. */
function quality(allowed: string[]): string {
  const chosen = loadPrefs().quality;
  return allowed.includes(chosen) ? chosen : (allowed[0] ?? "original");
}

export function LiveWatchPage() {
  const t = useT();
  const navigate = useNavigate();
  const { channel = "" } = useParams();
  const { pathname } = useLocation();
  const guide = useLiveGuide();
  const prefix = pathname.startsWith("/tv/")
    ? "/tv/live"
    : pathname.startsWith("/app/")
      ? "/app/live"
      : "/media/live";
  const exit = useCallback(() => {
    if (prefix === "/media/live") navigate("/media/live");
    else if (((window.history.state as { idx?: number } | null)?.idx ?? 0) > 0) navigate(-1);
    else navigate(prefix === "/tv/live" ? "/tv" : "/app/media", { replace: true });
  }, [navigate, prefix]);
  const zap = useCallback(
    (key: string) => navigate(`${prefix}/${encodeURIComponent(key)}`, { replace: true }),
    [navigate, prefix],
  );

  useEffect(() => {
    document.documentElement.dataset.playing = "true"; // the shell steps aside (scrollbars, ambient)
    return () => {
      delete document.documentElement.dataset.playing;
    };
  }, []);

  const data = guide.data;
  if (guide.isPending) {
    return (
      <div className="player-page" data-state="loading">
        <div className="player-spinner" role="status" aria-label={t("media:player.loading")} />
      </div>
    );
  }
  if (!data?.enabled || !data.channels.some((c) => c.key === channel)) {
    return (
      <div className="player-page" data-state="error">
        <div className="player-failure" role="alert">
          <Icon name="tv" size={28} />
          <p>
            {t(
              data && !data.enabled
                ? `media:live.closed.${data.reason ?? "disabled"}`
                : "media:live.failure.nothing",
            )}
          </p>
          <div>
            <button type="button" className="player-pill" onClick={exit}>
              {t("media:player.back")}
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="player-page">
      <LivePlayer
        channels={data.channels}
        channel={channel}
        quality={quality(data.qualities)}
        onZap={zap}
        onExit={exit}
        tv={prefix === "/tv/live"}
      />
    </div>
  );
}

export default LivePage;
