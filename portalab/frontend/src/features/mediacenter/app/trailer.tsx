import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useShellPreference } from "../../../shell/preferences";
import { connectionHint } from "../../media/player/quality";

/**
 * Issue 667: a title's trailer playing behind its page in the phone app, instead of its images taking turns, when
 * there is one. The administrator's setting (``media.apps.backgroundTrailers``) is the default; the member's
 * switch, on every title's page, is the same everywhere and wins (kept with their account). The images stay until
 * the player tells that it really plays, and come back when it ends or cannot play here.
 *
 * The server tells which to try, in order, from where the administrator chose (``media.apps.trailerSource``): the
 * media server's own file, played as it is, or YouTube's privacy-enhanced player, in a confined frame: the portal loads no script of YouTube's, it only
 * exchanges messages with the frame (checked: from this frame, of this origin).
 */
const PLAYER = "https://www.youtube-nocookie.com";
const SETTING = "media.apps.backgroundTrailers";
const ANYWAY_KEY = "portalab.mc.trailersAnyway";
/** The kinds that have trailers: their pages carry the switch. */
const KINDS = new Set(["movie", "series", "game"]);
/** The page settles first: a title passed through asks nothing of YouTube. */
export const START_MS = 300;
/** It shows as soon as it plays, out of focus… */
export const REVEAL_MS = 150;
/** … until YouTube's pause sign is gone from its middle: it stays about 3.9 s after each start, on every device,
 *  and no command hides it. */
export const FOCUS_MS = 4000;
/** Not playing by then: refused here, or blocked by the browser. */
export const GIVE_UP_MS = 12_000;
const PLAYING = 1;
const PAUSED = 2;
const ENDED = 0;

/** One to try: YouTube's, or the media server's file (its address through the portal). */
export type TrailerVideo = components["schemas"]["BackgroundTrailerOut"];

export interface TrailerChoice {
  /** Whether this title's page carries the switch. */
  offered: boolean;
  on: boolean;
  set: (on: boolean) => void;
}

/** Less motion or less data asked of this device: only a switch turned on here counts (the administrator's
 *  default, or another device's choice, does not). */
function calm(): boolean {
  try {
    if (window.localStorage.getItem(ANYWAY_KEY)) return false;
  } catch {
    // no storage: nothing remembered here
  }
  const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  return still || connectionHint().saveData === true;
}

/** Trailers or images behind the titles' pages: the member's choice, else the administrator's. */
export function useTrailerChoice(kind: string | undefined): TrailerChoice {
  const [chosen, choose, known] = useShellPreference<boolean>(SETTING, false);
  const [quiet, setQuiet] = useState(calm);
  const offered = known && KINDS.has(kind ?? "");
  const set = (on: boolean) => {
    try {
      if (on) window.localStorage.setItem(ANYWAY_KEY, "1");
      else window.localStorage.removeItem(ANYWAY_KEY);
    } catch {
      // private browsing: the account's choice still holds
    }
    setQuiet(false);
    if (on !== chosen) choose(on);
  };
  return { offered, on: offered && chosen && !quiet, set };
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
export function useTrailer(
  owner: string,
  videos: readonly TrailerVideo[],
  choice: TrailerChoice,
  held = false,
): Trailer {
  const t = useT();
  const frame = useRef<HTMLIFrameElement>(null);
  const file = useRef<HTMLVideoElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const at = useRef(0);
  const lasts = useRef(0); // told once, apart from the time
  const [of, setOf] = useState(owner);
  const [ended, setEnded] = useState(false);
  const [settled, setSettled] = useState(false);
  const [tried, setTried] = useState(0);
  const [from, setFrom] = useState(0);
  const [live, setLive] = useState(false);
  const [sharp, setSharp] = useState(false);
  const [sound, setSound] = useState(false);
  const [away, setAway] = useState(false);
  if (of !== owner) {
    setOf(owner);
    setEnded(false);
    setSettled(false);
    setTried(0);
    setFrom(0);
    setLive(false);
    setSound(false);
    setAway(false);
  }
  const youtube = videos[tried]?.youtube ?? null;
  const source = youtube ?? videos[tried]?.stream ?? null;
  const playable = source !== null && choice.on && !ended;
  const mounted = playable && settled;
  const still = held || away;

  const say = useCallback((func: string, args: unknown[] = []) => {
    frame.current?.contentWindow?.postMessage(JSON.stringify({ event: "command", func, args }), PLAYER);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: another video, another clock
  useEffect(() => {
    at.current = 0;
    lasts.current = 0;
  }, [owner, source]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: each title's page settles on its own
  useEffect(() => {
    if (!playable || settled || held) return;
    const timer = window.setTimeout(() => setSettled(true), START_MS);
    return () => window.clearTimeout(timer);
  }, [owner, playable, settled, held]);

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
  const next = useCallback(() => {
    setLive(false);
    setTried((n) => n + 1);
  }, []);
  const over = useCallback(() => {
    setLive(false);
    setSound(false);
    setFrom(0);
    at.current = 0;
    setEnded(true);
  }, []);

  // the media server's file: nothing is written over it, it is sharp at once
  useEffect(() => {
    const el = file.current;
    if (!mounted || youtube || !el) return;
    if (still) {
      el.pause();
      setLive(false);
      return;
    }
    const giveUp = window.setTimeout(next, GIVE_UP_MS);
    const play = () => void el.play()?.catch(() => {}); // refused by the browser: given up in a moment
    const heard: Record<string, () => void> = {
      playing: () => {
        window.clearTimeout(giveUp);
        setSharp(true);
        setLive(true);
      },
      timeupdate: () => {
        at.current = el.currentTime;
      },
      pause: () => {
        if (!soundRef.current || el.ended) return;
        // the browser refused the sound: on without it
        el.muted = true;
        setSound(false);
        play();
      },
      ended: over,
      error: next,
    };
    for (const [name, run] of Object.entries(heard)) el.addEventListener(name, run);
    if (el.error) next();
    else play();
    return () => {
      window.clearTimeout(giveUp);
      for (const [name, run] of Object.entries(heard)) el.removeEventListener(name, run);
    };
  }, [mounted, youtube, still, next, over]);

  useEffect(() => {
    if (!mounted || !youtube) return;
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
    let focus: number | undefined;
    setSharp(false);
    let state: number | undefined;
    const giveUp = window.setTimeout(next, GIVE_UP_MS);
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
        focus ??= window.setTimeout(() => setSharp(true), FOCUS_MS);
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
      window.clearTimeout(focus);
    };
  }, [mounted, youtube, still, say, next, over]);

  const toggle = () => {
    setFrom(Math.floor(at.current)); // on again: where it was
    setLive(false);
    setSound(false);
    setEnded(false);
    setTried((n) => (n < videos.length ? n : 0)); // all refused: once more
    setSettled(true);
    choice.set(!choice.on);
  };
  const toggleSound = () => {
    if (youtube) {
      if (!sound) say("setVolume", [100]);
      say(sound ? "mute" : "unMute");
    }
    setSound(!sound);
  };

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
    layer:
      mounted && source ? (
        <div
          ref={layer}
          className="mc-trailer"
          data-live={live || undefined}
          data-sharp={sharp || undefined}
          inert
        >
          <div className="mc-trailer__picture">
            {youtube ? (
              <iframe
                key={youtube}
                ref={frame}
                src={`${PLAYER}/embed/${youtube}?${params}`}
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
            ) : (
              <video
                key={source}
                ref={file}
                src={from ? `${source}#t=${from}` : source}
                muted={!sound}
                playsInline
                preload="auto"
                disablePictureInPicture
                disableRemotePlayback
              />
            )}
          </div>
        </div>
      ) : null,
    controls: choice.offered ? (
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
          role="switch"
          aria-checked={choice.on}
          aria-label={t("media:center.title.trailerSwitch")}
          title={t("media:center.title.trailerSwitch")}
          className="mc-trailer-switch"
          data-busy={(mounted && !live && !still) || undefined}
          onClick={toggle}
        >
          <Icon name="image" size={17} />
          <Icon name="film" size={17} />
        </button>
      </>
    ) : null,
  };
}
