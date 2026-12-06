import Hls from "hls.js";
import { type CSSProperties, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { reportTimeline, stopStream, streamUrl } from "../player/api";
import { loadPrefs, type PlayerPrefs, savePrefs } from "../player/prefs";
import { airingName, type LiveAiring, type LiveChannel, liveImage, onAir, shareOf, startLive } from "./api";
import "../player/player.css";
import "./live.css";

/**
 * Issue 553 — a live TV channel over the whole screen, in the portal's player: the same stage, bars and
 * controls as a film's (its volume and mute remembered with the player's), the programme on air in its bar
 * — not seekable, the live is the live —, the previous and next channels (a remote's channel keys, up and
 * down), and the guide: this channel's programmes and every channel. The stream (Plex Live TV, transcoded for
 * the browser) is played with hls.js under the player's ticket, kept alive while watched, stopped when left.
 */
export interface LivePlayerProps {
  channels: LiveChannel[];
  channel: string;
  quality: string;
  onZap: (channel: string) => void;
  onExit: () => void;
  tv?: boolean;
}

type Failure = "busy" | "disabled" | "restricted" | "nothing" | "unavailable";
const HIDE_AFTER_MS = 3000;
const KEEP_ALIVE_MS = 30_000;

function failureOf(error: unknown): Failure {
  const code = error instanceof ApiError ? error.code : undefined;
  if (code === "media.live_busy") return "busy";
  if (code === "media.live_disabled" || code === "media.player_disabled") return "disabled";
  if (code === "media.live_restricted") return "restricted";
  if (code === "media.live_nothing") return "nothing";
  return "unavailable";
}

/** How long an airing lasts, as a guide says it: « 1 h 42 », « 22 min ». */
export function useLength(): (airing: LiveAiring) => string {
  const t = useT();
  return (airing) => {
    const minutes = Math.max(
      1,
      Math.round((Date.parse(airing.ends_at) - Date.parse(airing.begins_at)) / 60_000),
    );
    const hours = Math.floor(minutes / 60);
    return hours
      ? t("media:live.length.hours", { hours, minutes: String(minutes % 60).padStart(2, "0") })
      : t("media:live.length.minutes", { minutes });
  };
}

export function LivePlayer({ channels, channel, quality, onZap, onExit, tv = false }: LivePlayerProps) {
  const t = useT();
  const format = useFormat();
  const root = useRef<HTMLElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [prefs, setPrefs] = useState<PlayerPrefs>(loadPrefs);
  const [ticket, setTicket] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [waiting, setWaiting] = useState(true);
  const [paused, setPaused] = useState(false);
  const [visible, setVisible] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [guide, setGuide] = useState(false); // the guide: this channel's programmes, every channel
  const [focus, setFocus] = useState(0); // the channel the remote points at in the guide
  const hideTimer = useRef<number | undefined>(undefined);

  const index = Math.max(
    0,
    channels.findIndex((c) => c.key === channel),
  );
  const here = channels[index];
  const { current, next } = here ? onAir(here, now) : { current: undefined, next: undefined };

  const poke = useCallback(() => {
    setVisible(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setVisible(false), HIDE_AFTER_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);

  // what is on air moves on: the clock, every 15 s
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  // the player's sound, as the films' (remembered in this browser)
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    element.volume = prefs.volume;
    element.muted = prefs.muted;
  }, [prefs.volume, prefs.muted]);
  const updatePrefs = useCallback((change: Partial<PlayerPrefs>) => {
    setPrefs((previous) => {
      const updated = { ...previous, ...change };
      savePrefs(updated);
      return updated;
    });
  }, []);

  // the channel's stream: started, played, and stopped when leaving it
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new channel (or a retry) starts a new stream
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    let hls: Hls | null = null;
    let started: string | null = null;
    setWaiting(true);
    setFailure(null);
    setTicket(null);
    poke();
    startLive(channel, quality)
      .then((stream) => {
        if (cancelled) {
          void stopStream(stream.ticket);
          return;
        }
        started = stream.ticket;
        setTicket(stream.ticket);
        const url = streamUrl(stream);
        const play = () => {
          element.play().catch(() => {
            // a browser refusing sound before a gesture: start muted, the sound one tap away
            element.muted = true;
            updatePrefs({ muted: true });
            void element.play().catch(() => undefined);
          });
        };
        if (Hls.isSupported()) {
          // a live edge kept close (two segments): a channel starts as soon as the server has them
          hls = new Hls({ liveSyncDurationCount: 2, maxBufferLength: 20, backBufferLength: 30 });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) hls?.recoverMediaError();
            else if (data.type === Hls.ErrorTypes.NETWORK_ERROR) hls?.startLoad();
            else setFailure("unavailable");
          });
          hls.on(Hls.Events.MANIFEST_PARSED, play);
          hls.loadSource(url);
          hls.attachMedia(element);
        } else if (element.canPlayType("application/vnd.apple.mpegurl")) {
          element.src = url;
          element.addEventListener("loadedmetadata", play, { once: true });
        } else {
          setFailure("unavailable");
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setFailure(failureOf(error));
          setWaiting(false);
        }
      });
    return () => {
      cancelled = true;
      hls?.destroy();
      element.removeAttribute("src");
      element.load();
      if (started) void stopStream(started);
    };
  }, [channel, quality, attempt]);

  // kept alive while watched (paused too: the server would end a stream it no longer hears of)
  useEffect(() => {
    if (!ticket) return;
    const timer = window.setInterval(() => {
      void reportTimeline(ticket, paused ? "paused" : "playing", 0, null);
    }, KEEP_ALIVE_MS);
    return () => window.clearInterval(timer);
  }, [ticket, paused]);

  useEffect(() => {
    const onChange = () => setFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  const zap = useCallback(
    (step: number) => {
      if (channels.length < 2) return;
      const target = channels[(index + step + channels.length) % channels.length];
      if (target) onZap(target.key);
    },
    [channels, index, onZap],
  );
  const toggle = useCallback(() => {
    const element = video.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void root.current?.requestFullscreen?.().catch(() => undefined);
  }, []);
  const openGuide = useCallback(() => {
    setFocus(index);
    setGuide(true);
  }, [index]);

  // the keys: a remote's channel keys (up and down), the guide (right, « g »), back leaves
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const key = event.key;
      if (guide) {
        // in the guide: the arrows move along the channels, OK moves there, back (or left) closes it
        if (key === "ArrowDown") setFocus((f) => Math.min(channels.length - 1, f + 1));
        else if (key === "ArrowUp") setFocus((f) => Math.max(0, f - 1));
        else if (key === "Enter") {
          const target = channels[focus];
          if (target) onZap(target.key);
          setGuide(false);
        } else if (["Escape", "Backspace", "BrowserBack", "GoBack", "ArrowLeft", "g", "G"].includes(key))
          setGuide(false);
        else return;
        event.preventDefault();
        return;
      }
      if (key === "g" || key === "G" || key === "ArrowRight" || key === "Info" || key === "ContextMenu")
        openGuide();
      else if (key === "ArrowUp" || key === "PageUp" || key === "ChannelUp") zap(1);
      else if (key === "ArrowDown" || key === "PageDown" || key === "ChannelDown") zap(-1);
      else if (key === "Escape" || key === "Backspace" || key === "BrowserBack" || key === "GoBack") onExit();
      else if (key === " " || key === "k" || key === "MediaPlayPause") toggle();
      else if (key === "m" || key === "M") updatePrefs({ muted: !prefs.muted });
      else if (!tv && (key === "f" || key === "F")) toggleFullscreen();
      else if (key !== "Enter") return;
      event.preventDefault();
      poke();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [
    guide,
    channels,
    focus,
    onZap,
    openGuide,
    zap,
    onExit,
    toggle,
    updatePrefs,
    prefs.muted,
    tv,
    toggleFullscreen,
    poke,
  ]);

  const name = current ? airingName(current) : null;
  const share = current ? shareOf(current, now) * 100 : 0;
  return (
    <section
      ref={root}
      className="player live-player"
      data-visible={visible || paused || failure !== null || guide}
      data-waiting={waiting && !paused}
      data-tv={tv || undefined}
      onPointerMove={poke}
      onPointerDown={poke}
      aria-label={t("media:live.playerLabel", { name: here ? `${here.number} ${here.name}` : "" })}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: a live channel's stream carries no subtitle track */}
      <video
        ref={video}
        className="player-video"
        playsInline
        // while the server tunes the channel (some seconds), the programme's picture rather than black
        poster={current?.image ? liveImage(current.image) : undefined}
        onClick={() => (guide ? setGuide(false) : toggle())}
        onDoubleClick={toggleFullscreen}
        onPlaying={() => {
          setWaiting(false);
          setPaused(false);
        }}
        onPause={() => setPaused(true)}
        onWaiting={() => setWaiting(true)}
      />
      {waiting && !failure && !paused ? (
        <div className="player-spinner" role="status" aria-label={t("media:player.loading")} />
      ) : null}
      {failure ? (
        <div className="player-failure" role="alert">
          <Icon name={failure === "busy" ? "tv" : "alert"} size={28} />
          <p>{t(`media:live.failure.${failure}`)}</p>
          <div>
            {failure === "busy" || failure === "unavailable" ? (
              <button
                type="button"
                className="player-pill"
                data-primary
                onClick={() => setAttempt((a) => a + 1)}
              >
                <Icon name="sync" size={18} />
                {t("media:player.retry")}
              </button>
            ) : null}
            <button type="button" className="player-pill" onClick={onExit}>
              {t("media:player.back")}
            </button>
          </div>
        </div>
      ) : null}

      <div className="player-top" aria-hidden={!visible}>
        <button type="button" className="player-icon" onClick={onExit} aria-label={t("media:player.back")}>
          <Icon name="back" size={22} />
        </button>
        {here?.logo ? <img className="live-player__logo" src={liveImage(here.logo)} alt="" /> : null}
        <div className="player-title">
          <strong>{name?.title ?? here?.name ?? ""}</strong>
          <span>
            <span className="live-player__badge">{t("media:live.onAir")}</span> {here?.number} · {here?.name}
            {name?.sub ? ` · ${name.sub}` : ""}
          </span>
        </div>
      </div>

      <div className="player-bottom" aria-hidden={!visible}>
        {current ? (
          <div
            className="player-bar live-player__bar"
            style={{ "--played": `${share}%`, "--buffered": `${share}%` } as CSSProperties}
          >
            <input
              type="range"
              min={0}
              max={100}
              value={Math.round(share)}
              readOnly
              tabIndex={-1}
              aria-label={t("media:live.progress")}
              aria-valuetext={`${format.time(current.begins_at)} – ${format.time(current.ends_at)}`}
            />
          </div>
        ) : null}
        <div className="player-controls">
          <button
            type="button"
            className="player-icon player-main"
            onClick={toggle}
            aria-label={paused ? t("media:player.play") : t("media:player.pause")}
          >
            <Icon name={paused ? "play" : "pause"} size={28} />
          </button>
          <button
            type="button"
            className="player-icon"
            onClick={() => zap(-1)}
            disabled={channels.length < 2}
            aria-label={t("media:live.previous")}
          >
            <Icon name="skip-back" size={22} />
          </button>
          <button
            type="button"
            className="player-icon"
            onClick={() => zap(1)}
            disabled={channels.length < 2}
            aria-label={t("media:live.nextChannel")}
          >
            <Icon name="skip-forward" size={22} />
          </button>
          <div className="player-volume">
            <button
              type="button"
              className="player-icon"
              onClick={() => updatePrefs({ muted: !prefs.muted })}
              aria-label={prefs.muted ? t("media:player.unmute") : t("media:player.mute")}
            >
              <Icon
                name={
                  prefs.muted || prefs.volume === 0
                    ? "volume-off"
                    : prefs.volume < 0.5
                      ? "volume-low"
                      : "volume"
                }
                size={22}
              />
            </button>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={prefs.muted ? 0 : prefs.volume}
              onChange={(event) => updatePrefs({ volume: Number(event.target.value), muted: false })}
              aria-label={t("media:player.volume")}
              style={{ "--level": `${(prefs.muted ? 0 : prefs.volume) * 100}%` } as CSSProperties}
            />
          </div>
          {current ? (
            <span className="player-time">
              {format.time(current.begins_at)} – {format.time(current.ends_at)}
            </span>
          ) : null}
          {next ? (
            <span className="player-time live-player__next">
              {t("media:live.next", { time: format.time(next.begins_at), title: airingName(next).title })}
            </span>
          ) : null}
          <span className="player-spacer" />
          <button
            type="button"
            className="player-icon"
            data-on={guide}
            aria-expanded={guide}
            aria-label={t("media:live.guide")}
            onClick={() => (guide ? setGuide(false) : openGuide())}
          >
            <Icon name="list" size={22} />
          </button>
          {tv ? null : (
            <button
              type="button"
              className="player-icon"
              onClick={toggleFullscreen}
              aria-label={fullscreen ? t("media:player.exitFullscreen") : t("media:player.fullscreen")}
            >
              <Icon name={fullscreen ? "exit-fullscreen" : "fullscreen"} size={22} />
            </button>
          )}
        </div>
      </div>
      {guide ? (
        <GuidePanel
          channels={channels}
          here={here}
          focus={focus}
          now={now}
          onZap={(key) => {
            setGuide(false);
            onZap(key);
          }}
          onClose={() => setGuide(false)}
        />
      ) : null}
    </section>
  );
}

/** One programme of the guide: its picture, its times and length, what it is, how far it is when on air. */
function AiringRow({ airing, now }: { airing: LiveAiring; now: number }) {
  const t = useT();
  const format = useFormat();
  const length = useLength();
  const [failed, setFailed] = useState(false);
  const name = airingName(airing);
  const on = Date.parse(airing.begins_at) <= now && now < Date.parse(airing.ends_at);
  return (
    <li className="live-panel__airing" data-on={on || undefined}>
      <span className="live-panel__thumb">
        {airing.image && !failed ? (
          <img src={liveImage(airing.image)} alt="" loading="lazy" onError={() => setFailed(true)} />
        ) : (
          <Icon name={airing.kind === "episode" ? "tv" : "film"} size={20} />
        )}
      </span>
      <span className="live-panel__text">
        <span className="live-panel__when">
          <time dateTime={airing.begins_at}>{format.time(airing.begins_at)}</time>
          {" – "}
          <time dateTime={airing.ends_at}>{format.time(airing.ends_at)}</time>
          <span> · {length(airing)}</span>
          {on ? <span className="live-player__badge">{t("media:live.onAir")}</span> : null}
        </span>
        <strong>{name.title}</strong>
        {name.sub || airing.rating ? (
          <small>{[name.sub, airing.rating].filter(Boolean).join(" · ")}</small>
        ) : null}
        {on ? (
          <span className="live-card__progress" aria-hidden="true">
            <span style={{ inlineSize: `${shareOf(airing, now) * 100}%` }} />
          </span>
        ) : null}
        {airing.summary && on ? <span className="live-panel__summary">{airing.summary}</span> : null}
      </span>
    </li>
  );
}

/** The player's guide: this channel's programmes, then every channel with what it shows now. */
function GuidePanel({
  channels,
  here,
  focus,
  now,
  onZap,
  onClose,
}: {
  channels: LiveChannel[];
  here: LiveChannel | undefined;
  focus: number;
  now: number;
  onZap: (key: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const format = useFormat();
  const pointed = useRef<HTMLButtonElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the remote's channel stays in view
  useEffect(() => {
    pointed.current?.scrollIntoView?.({ block: "nearest" }); // not every browser (nor a test) has it
  }, [focus]);
  const upcoming = (here?.airings ?? []).filter((a) => Date.parse(a.ends_at) > now).slice(0, 16);
  return (
    <aside className="live-panel" aria-label={t("media:live.guide")}>
      <header className="live-panel__head">
        <h2>{t("media:live.guide")}</h2>
        <button
          type="button"
          className="player-icon"
          aria-label={t("media:live.guideClose")}
          onClick={onClose}
        >
          <Icon name="close" size={20} />
        </button>
      </header>
      <div className="live-panel__scroll">
        {here ? (
          <>
            <h3>{t("media:live.guideOn", { name: here.name })}</h3>
            {upcoming.length ? (
              <ol className="live-panel__airings">
                {upcoming.map((airing) => (
                  <AiringRow key={`${airing.begins_at}-${airing.title}`} airing={airing} now={now} />
                ))}
              </ol>
            ) : (
              <p>{t("media:live.noGuide")}</p>
            )}
          </>
        ) : null}
        <h3>{t("media:live.guideAll")}</h3>
        <ul className="live-panel__channels">
          {channels.map((channel, i) => {
            const { current } = onAir(channel, now);
            return (
              <li key={channel.key}>
                <button
                  ref={i === focus ? pointed : undefined}
                  type="button"
                  className="live-panel__channel"
                  aria-current={channel.key === here?.key || undefined}
                  data-focus={i === focus || undefined}
                  onClick={() => onZap(channel.key)}
                >
                  {channel.logo ? (
                    <img src={liveImage(channel.logo)} alt="" loading="lazy" />
                  ) : (
                    <Icon name="tv" size={22} />
                  )}
                  <span>
                    <strong>
                      {channel.number} · {channel.name}
                    </strong>
                    <small>
                      {current
                        ? `${format.time(current.begins_at)} – ${format.time(current.ends_at)} · ${airingName(current).title}`
                        : t("media:live.noGuide")}
                    </small>
                    {current ? (
                      <span className="live-card__progress" aria-hidden="true">
                        <span style={{ inlineSize: `${shareOf(current, now) * 100}%` }} />
                      </span>
                    ) : null}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </aside>
  );
}
