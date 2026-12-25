import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import type { ExtraVideo } from "../../media/detail/Extras";
import { connectionHint } from "../../media/player/quality";
import { mediaAppsQuery } from "../apps";

/**
 * Issue 667: a title's trailer playing behind its page in the phone app, instead of its images taking turns —
 * when the administrator chose it (``media.apps.backgroundTrailers``) and YouTube has one. The images stay until
 * the player tells that it really plays, and come back when it ends, is paused, or cannot play here.
 *
 * YouTube's privacy-enhanced player, in a confined frame: the portal loads no script of YouTube's, it only
 * exchanges messages with the frame (checked: from this frame, of this origin).
 */
const PLAYER = "https://www.youtube-nocookie.com";
const PAUSED_KEY = "portalab.mc.trailersPaused";
/** The page settles first: a title only glanced at asks nothing of YouTube. */
export const START_MS = 1200;
/** What YouTube writes over a video as it starts is gone by then. */
export const REVEAL_MS = 2500;
/** Not playing by then: refused here, or blocked by the browser. */
export const GIVE_UP_MS = 12_000;
const LONGEST_S = 6 * 60; // longer than that, it is no trailer
const MOST = 3; // one may be withdrawn or refused in this country: the next is tried
const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;

/** The YouTube trailers of a title, the best first (the member's language, as the portal sorts them). */
export function trailersOf(videos: readonly ExtraVideo[] | undefined): string[] {
  const found = (videos ?? []).filter(
    (v) => v.youtube && (v.kind === "trailer" || v.kind === "teaser") && (v.duration_s ?? 0) <= LONGEST_S,
  );
  return [...new Set(found.map((v) => v.youtube as string))].slice(0, MOST);
}

/** Whether the administrator has the trailers play behind the titles' pages. */
export function useBackgroundTrailers(): boolean {
  return useQuery({ ...mediaAppsQuery, select: (apps) => apps.trailers === true }).data === true;
}

/** By itself unless the member paused one, prefers less motion or saves data (they may still start it). */
function startsAlone(): boolean {
  try {
    if (window.localStorage.getItem(PAUSED_KEY)) return false;
  } catch {
    // no storage: nothing remembered
  }
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return false;
  return !connectionHint().saveData;
}
function remember(paused: boolean) {
  try {
    if (paused) window.localStorage.setItem(PAUSED_KEY, "1");
    else window.localStorage.removeItem(PAUSED_KEY);
  } catch {
    // private browsing: it holds for this page only
  }
}

interface Told {
  state?: number;
  time?: number;
  duration?: number;
  error?: boolean;
}
/** What the player tells, from one of its messages. */
function told(raw: unknown): Told {
  if (typeof raw !== "string") return {};
  try {
    const message = JSON.parse(raw) as { event?: string; info?: unknown };
    if (message.event === "onError") return { error: true };
    if (message.event === "onStateChange" && typeof message.info === "number") return { state: message.info };
    if (!message.info || typeof message.info !== "object") return {};
    const info = message.info as { playerState?: unknown; currentTime?: unknown; duration?: unknown };
    const out: Told = {};
    if (typeof info.playerState === "number") out.state = info.playerState;
    if (typeof info.currentTime === "number") out.time = info.currentTime;
    if (typeof info.duration === "number") out.duration = info.duration;
    return out;
  } catch {
    return {};
  }
}

export interface Trailer {
  /** The picture, for ``TitleBackdrop``. */
  layer: ReactNode;
  /** Its buttons, for the page's bar. */
  controls: ReactNode;
  /** Whether it hides the images. */
  live: boolean;
}

/** ``owner``: the title (another one starts afresh); ``held``: paused while something else plays or covers it. */
export function useTrailer(owner: string, videos: readonly string[], held = false): Trailer {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const lasts = useRef(0); // told once, apart from the time
  const [of, setOf] = useState(owner);
  const [wanted, setWanted] = useState(startsAlone);
  const [settled, setSettled] = useState(false);
  const [tried, setTried] = useState(0);
  const [from, setFrom] = useState(0);
  const [live, setLive] = useState(false);
  const [sound, setSound] = useState(false);
  const [away, setAway] = useState(false);
  if (of !== owner) {
    setOf(owner);
    setWanted(startsAlone());
    setSettled(false);
    setTried(0);
    setFrom(0);
    setLive(false);
    setSound(false);
    setAway(false);
  }
  const video = videos[tried];
  const mounted = Boolean(video) && wanted && settled;
  const still = held || away;

  const say = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), PLAYER);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another video, another clock
  useEffect(() => {
    at.current = 0;
    lasts.current = 0;
  }, [owner, video]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each title's page settles on its own
  useEffect(() => {
    if (!video || settled || held) return;
    const timer = window.setTimeout(() => setSettled(true), START_MS);
    return () => window.clearTimeout(timer);
  }, [owner, video, settled, held]);

  // out of sight (scrolled past, another tab or app in front): paused
  useEffect(() => {
    const el = layer.current;
    if (!mounted || !el) return;
    let past = false;
    const update = () => setAway(past || document.hidden);
    document.addEventListener("visibilitychange", update);
    const watch =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              past = (entry?.intersectionRatio ?? 1) < 0.3;
              update();
            },
            { threshold: [0, 0.3, 0.6] },
          );
    watch?.observe(el);
    return () => {
      document.removeEventListener("visibilitychange", update);
      watch?.disconnect();
    };
  }, [mounted]);

  const soundRef = useRef(sound);
  soundRef.current = sound;
  useEffect(() => {
    if (!mounted) return;
    const heard = (event: MessageEvent): Told =>
      event.origin === PLAYER && event.source === frame.current?.contentWindow ? told(event.data) : {};
    if (still) {
      say("pauseVideo");
      setLive(false);
      // it was still loading: paused as soon as it starts
      const onStart = (event: MessageEvent) => {
        if (heard(event).state === PLAYING) say("pauseVideo");
      };
      window.addEventListener("message", onStart);
      return () => window.removeEventListener("message", onStart);
    }
    say("playVideo");
    let reveal: number | undefined;
    let state: number | undefined;
    const next = () => {
      setLive(false);
      setTried((n) => n + 1);
    };
    const giveUp = window.setTimeout(next, GIVE_UP_MS);
    const over = () => {
      setLive(false);
      setSound(false);
      setFrom(0);
      at.current = 0;
      setWanted(false);
    };
    const onMessage = (event: MessageEvent) => {
      const now = heard(event);
      if (now.error) return next();
      if (now.time !== undefined) at.current = now.time;
      if (now.duration) lasts.current = now.duration;
      // its last seconds: YouTube's suggestions come next
      if (now.state === ENDED || (lasts.current > 0 && at.current > lasts.current - 1.5)) return over();
      if (now.state === undefined || now.state === state) return;
      state = now.state;
      if (state === PLAYING) {
        window.clearTimeout(giveUp);
        // no captions over a background (YouTube adds its own to a silent video)
        say("unloadModule", ["captions"]);
        reveal ??= window.setTimeout(() => setLive(true), REVEAL_MS);
      } else if (state === PAUSED && soundRef.current) {
        // the browser refused the sound: on without it
        setSound(false);
        say("mute");
        say("playVideo");
      }
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
      window.clearTimeout(giveUp);
      window.clearTimeout(reveal);
    };
  }, [mounted, still, say]);

  const toggle = () => {
    remember(wanted);
    setFrom(Math.floor(at.current));
    setLive(false);
    setSound(false);
    setSettled(true);
    setWanted(!wanted);
  };
  const toggleSound = () => {
    if (!sound) say("setVolume", [100]);
    say(sound ? "mute" : "unMute");
    setSound(!sound);
  };

  if (!video) return { layer: null, controls: null, live: false };
  const params = new URLSearchParams({
    autoplay: "1",
    mute: "1",
    controls: "0",
    disablekb: "1",
    enablejsapi: "1",
    fs: "0",
    iv_load_policy: "3",
    playsinline: "1",
    rel: "0",
    start: String(from),
    origin: window.location.origin,
  });
  return {
    live,
    layer: mounted ? (
      <div ref={layer} className="mc-trailer" data-live={live || undefined} inert>
        <div className="mc-trailer__picture">
          <iframe
            key={video}
            ref={frame}
            src={`${PLAYER}/embed/${video}?${params}`}
            title={t("media:center.title.trailer")}
            allow="autoplay; encrypted-media"
            referrerPolicy="strict-origin"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            onLoad={() => {
              frame.current?.contentWindow?.postMessage(
                JSON.stringify({ event: "listening", id: "mc-trailer", channel: "widget" }),
                PLAYER,
              );
              say("addEventListener", ["onStateChange"]);
              say("addEventListener", ["onError"]);
            }}
          />
        </div>
      </div>
    ) : null,
    controls: (
      <>
        {live ? (
          <button
            type="button"
            className="mc-icon-button"
            aria-label={t(sound ? "media:center.title.trailerSoundOff" : "media:center.title.trailerSoundOn")}
            onClick={toggleSound}
          >
            <Icon name={sound ? "volume" : "volume-off"} size={19} />
          </button>
        ) : null}
        <button
          type="button"
          className="mc-icon-button"
          aria-label={t(wanted ? "media:center.title.trailerPause" : "media:center.title.trailerPlay")}
          onClick={toggle}
        >
          <Icon name={wanted ? "pause" : "play"} size={19} />
        </button>
      </>
    ),
  };
}
