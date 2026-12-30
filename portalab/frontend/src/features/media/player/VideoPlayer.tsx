import Hls from "hls.js";
import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import {
  type Cue,
  fetchCues,
  type PlaybackState,
  type PlayerInfo,
  playerImage,
  reportTimeline,
  type StreamStarted,
  startStream,
  stopStream,
  streamUrl,
} from "./api";
import { airPlayCapable, useAirPlay, useCast } from "./cast";
import {
  type Codec,
  demanding,
  framesOf,
  loadRefused,
  playsAsIs,
  saveRefused,
  told,
  useDecodable,
} from "./codecs";
import { loadPrefs, type PlayerPrefs, savePrefs } from "./prefs";
import {
  type Arriving,
  AUTO,
  AUTO_MODES,
  type AutoMode,
  arrivesIn,
  arriving,
  autoLadder,
  bitrateLabel,
  CAREFUL,
  clock,
  connectionHint,
  type Gathered,
  gather,
  holdFor,
  initialAudio,
  initialSubtitle,
  isAuto,
  modeStart,
  originalKbps,
  QUALITY_INFO,
  qualitiesFor,
  recentSpeed,
  rememberSpeed,
  runningDry,
  stepDown,
  stepUp,
  throughput,
  trackById,
  tuningOf,
} from "./quality";
import { useRemote } from "./remote";
import { chapterAt, SettingsMenu } from "./SettingsMenu";
import "./player.css";

/**
 * The portal's video player (027, #2): the media server's HLS stream (direct or transcoded, as Plex
 * decides) played with hls.js, with Plex's settings — quality, version, audio, subtitles (drawn here, or
 * burnt in), subtitle size, audio boost — plus speed, chapters, « skip intro », next episode, resume,
 * picture-in-picture and keyboard shortcuts. Its look follows the theme's tokens.
 *
 * Issue 673: the server is told what this device decodes, so a file it can play is never converted. One that
 * fails all the same (a black picture, frames lost, a refused format) starts again in H.264 where it was.
 */
export interface VideoPlayerProps {
  objectId: string;
  info: PlayerInfo;
  fromStart?: boolean; // « Start over »: no resume question, from 0
  resume?: boolean; // « Resume » already chosen: from where I stopped, unasked
  tv?: boolean; // in the TV app: a remote drives it (``useRemote``)
  onExit: () => void;
  onEpisode: (item: string) => void;
}

const HIDE_AFTER_MS = 3000;
const REPORT_EVERY_MS = 10_000;
const CUES_EVERY_MS = 2500;
const NEXT_COUNTDOWN_S = 10;
const WATCH_FRAMES_MS = 5_000;
const NO_CODEC: Codec[] = [];
const FIRST_PICTURE_MS = 4_000; // « Auto »: no picture by then on too slow a connection, a lower quality
const CEILING_MS = 10 * 60_000; // « Auto »: a level that failed is tried again after this long
const FIRST_PTS_S = 10; // Plex's streams count from 10 s, not 0

/** Issue 673: a file sent as it is can only be cut where it has a whole picture, up to some seconds off its
 * playlist, which hls.js follows: what to add to the video's time for the film's own (subtitles, chapters). */
function driftOf(initPts: number, timescale: number): number {
  const drift = initPts / timescale - FIRST_PTS_S;
  return Number.isFinite(drift) && Math.abs(drift) < 30 ? drift : 0;
}

function cueKey(cue: Cue): string {
  return `${cue.start_s}|${cue.end_s}|${cue.text}`;
}

function mergeCues(previous: Cue[], incoming: Cue[]): Cue[] {
  if (!incoming.length) return previous;
  const all = new Map(previous.map((c) => [cueKey(c), c]));
  for (const cue of incoming) all.set(cueKey(cue), cue);
  return [...all.values()].sort((a, b) => a.start_s - b.start_s).slice(-4000);
}

export function VideoPlayer(props: VideoPlayerProps) {
  const codecs = useDecodable(props.info.item.versions, airPlayCapable());
  return codecs ? <Player {...props} codecs={codecs} /> : null; // an instant: the browser's own answer
}

function Player({
  objectId,
  info,
  codecs,
  fromStart = false,
  resume = false,
  tv = false,
  onExit,
  onEpisode,
}: VideoPlayerProps & { codecs: Codec[][] }) {
  const t = useT();
  const item = info.item;
  const duration = item.duration_s ?? null;
  const [prefs, setPrefsState] = useState<PlayerPrefs>(loadPrefs);
  const updatePrefs = useCallback((patch: Partial<PlayerPrefs>) => {
    setPrefsState((current) => {
      const next = { ...current, ...patch };
      savePrefs(next);
      return next;
    });
  }, []);

  // --- what plays ---------------------------------------------------------------------------------------
  const [versionIndex, setVersionIndex] = useState(0);
  const version = item.versions[versionIndex] ?? item.versions[0];
  const [audio, setAudio] = useState<string | null>(() => initialAudio(item.versions[0]));
  const [subtitle, setSubtitle] = useState<string | null>(() =>
    initialSubtitle(item.versions[0], prefs.subtitleLanguage),
  );
  const qualities = useMemo(() => qualitiesFor(info.qualities, version), [info.qualities, version]);
  // issue 673: the codecs this device plays, but those that failed; a cast's stream asks for none (the portal
  // cannot know what the TV decodes)
  const [refused, setRefused] = useState<Codec[]>(loadRefused);
  const device = (codecs[versionIndex] ?? NO_CODEC).filter((codec) => !refused.includes(codec));
  const allowed = device.join();
  // by value: the title read again in the background must not restart the stream
  const decodes = useMemo(() => (allowed ? (allowed.split(",") as Codec[]) : NO_CODEC), [allowed]);
  const versionRef = useRef(version);
  versionRef.current = version;
  // a subtitle in the picture: it is encoded whatever the device plays
  const track = trackById(version?.subtitles, subtitle);
  const drawnIn = Boolean(track && (!track.text || prefs.burn));
  const picture = drawnIn ? NO_CODEC : decodes;
  // « Auto »: chosen once from the connection (not at each of its estimates: the stream would restart),
  // lowered when the picture keeps stopping
  const auto = isAuto(prefs.quality);
  const mode: AutoMode = isAuto(prefs.quality) ? prefs.quality : AUTO;
  const ladder = useMemo(() => autoLadder(qualities, version, picture), [qualities, version, picture]);
  // balanced: the administrator's profile (issue 655: careful, quality or their own values); issue 659: quality
  // first or smooth first, the member's pick
  const tuning = useMemo(() => tuningOf(mode, info.auto ?? CAREFUL), [mode, info.auto]);
  const startOf = useCallback(
    (key: AutoMode) => {
      const hint = connectionHint();
      const moves = tuningOf(key, info.auto ?? CAREFUL);
      return modeStart(key, ladder, hint, moves, version, picture, recentSpeed(hint));
    },
    [info.auto, ladder, version, picture],
  );
  const [autoQuality, setAutoQuality] = useState<string>(() => startOf(mode));
  // the level picked is not in this file's ladder (any more): chosen anew, once
  const freshStart = useMemo(() => startOf(mode), [startOf, mode]);
  const autoKey = ladder.includes(autoQuality) ? autoQuality : freshStart;
  const quality = auto
    ? autoKey
    : qualities.includes(prefs.quality)
      ? prefs.quality
      : (qualities[0] ?? "original");
  // issue 673: what the server is told for this stream, by value like the rest
  const tell = told(decodes, version, quality !== "original" || drawnIn).join();
  const sent = useMemo(() => (tell ? (tell.split(",") as Codec[]) : NO_CODEC), [tell]);
  const resumable = item.resume_s > 30 && (!duration || item.resume_s < duration * 0.95);
  const [startAt, setStartAt] = useState<number | null>(
    resumable && !fromStart ? (resume ? item.resume_s : null) : 0,
  ); // null: asking

  // --- the stream ---------------------------------------------------------------------------------------
  const frameRef = useRef<HTMLElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<Hls | null>(null);
  // « Auto »: each segment's throughput (b/s, the transfer itself — not the wait for the media server)
  const samplesRef = useRef<number[]>([]);
  const gatheredRef = useRef<Gathered>({ bytes: 0, ms: 0 });
  const segmentRef = useRef<Arriving | null>(null); // the one on its way
  const positionRef = useRef(0);
  const driftRef = useRef(0);
  /** Where the film itself is, whatever the stream's clock says. */
  const filmTime = useCallback(
    () => Math.max(0, (videoRef.current?.currentTime ?? 0) + driftRef.current),
    [],
  );
  const firstRef = useRef(true);
  const streamRef = useRef<StreamStarted | null>(null);
  const tRef = useRef(t);
  tRef.current = t;
  const [stream, setStream] = useState<StreamStarted | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // 027 (#11): Chromecast, and AirPlay through Safari's own HLS — the TV cannot draw our subtitles: burnt in
  const cast = useCast();
  const casting = cast.state.connected;
  const [videoElement, setVideoElement] = useState<HTMLVideoElement | null>(null);
  useEffect(() => setVideoElement(videoRef.current), []);
  const airplay = useAirPlay(videoElement);
  const nativeHls = airPlayCapable();
  const burn = prefs.burn || casting || airplay.wireless;
  const burntSize = burn ? prefs.subtitleSize : 100;
  const castTicket = useRef<string | null>(null);
  const title = item.parent_title ? `${item.parent_title} · ${item.label ?? ""} ${item.title}` : item.title;

  useEffect(() => {
    const video = videoRef.current;
    if (startAt === null || !video || casting) return; // while casting, the TV plays
    // ``attempt`` restarts the same stream after a failure
    void attempt;
    let cancelled = false;
    let hls: Hls | null = null;
    let ticket: string | null = null;
    const from = firstRef.current ? startAt : positionRef.current;
    firstRef.current = false;
    positionRef.current = from; // kept should it fail before the first picture
    driftRef.current = 0;
    setFailure(null);
    let recovered = false;
    let watch = 0;
    /** The formats this stream sends as they are are too much for this device: without them, from here. */
    const without = (started: StreamStarted): boolean => {
      const failed = demanding(started, versionRef.current, sent);
      if (cancelled || !failed.length) return false;
      setRefused((current) => {
        const next = [...new Set([...current, ...failed])];
        saveRefused(next);
        return next;
      });
      return true;
    };
    /** No picture at all, or a good part of its frames lost: the device does not follow. */
    const watchFrames = (started: StreamStarted) => {
      if (!demanding(started, versionRef.current, sent).length) return;
      let last = framesOf(video);
      let at = video.currentTime;
      watch = window.setInterval(() => {
        const now = framesOf(video);
        const played = video.currentTime - at;
        const seen = last;
        last = now;
        at = video.currentTime;
        // a hidden page draws nothing, a faster speed or a seek skips frames
        if (!now || !seen || document.hidden || video.paused || video.seeking) return;
        if (video.playbackRate > 1 || played < 3 || played > (2 * WATCH_FRAMES_MS) / 1000) return;
        const shown = now.total - seen.total;
        const lost = now.dropped - seen.dropped;
        if (shown === 0 || lost > shown * 0.4) without(started);
      }, WATCH_FRAMES_MS);
    };
    // Safari plays the stream itself: its errors come from the element
    const onNativeError = () => {
      const started = streamRef.current;
      if (cancelled || hls || !started) return;
      if (!without(started)) setFailure(tRef.current("media:player.error.stream"));
    };
    video.addEventListener("error", onNativeError);
    startStream(objectId, {
      item: item.external_id,
      version: versionIndex,
      quality,
      audio,
      subtitle,
      burn,
      subtitle_size: burntSize,
      boost: prefs.boost,
      decodes: sent,
      duration_s: duration,
      remote: nativeHls, // Safari: the playlist an Apple TV can fetch too (AirPlay)
    })
      .then((started) => {
        if (cancelled) {
          void stopStream(started.ticket);
          return;
        }
        ticket = started.ticket;
        streamRef.current = started;
        setStream(started);
        const url = streamUrl(started);
        watchFrames(started);
        if (nativeHls && started.remote_playlist && video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = started.remote_playlist; // Safari plays HLS itself, and hands it to AirPlay
          video.addEventListener(
            "loadedmetadata",
            () => {
              video.currentTime = from;
              video.play().catch(() => undefined);
            },
            { once: true },
          );
        } else if (Hls.isSupported()) {
          hls = new Hls({
            enableWorker: false,
            startPosition: from,
            // a short buffer first: the picture shows sooner (Plex's segments are 10 s, several MB each); a
            // file sent as it is comes faster than it plays: more ahead, for a connection that wavers
            maxBufferLength: started.video === "copy" ? 60 : 30,
            maxMaxBufferLength: started.video === "copy" ? 180 : 90,
            backBufferLength: 60,
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            // the browser refuses a format it said it plays
            if (data.details === Hls.ErrorDetails.BUFFER_ADD_CODEC_ERROR && without(started)) return;
            if (!data.fatal) return;
            if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
              if (recovered && without(started)) return;
              recovered = true;
              hls?.recoverMediaError();
              return;
            }
            setFailure(tRef.current("media:player.error.stream"));
          });
          hls.on(Hls.Events.MANIFEST_PARSED, () => {
            video.play().catch(() => undefined);
          });
          hls.on(Hls.Events.INIT_PTS_FOUND, (_event, data) => {
            driftRef.current = driftOf(data.initPTS, data.timescale);
          });
          samplesRef.current = [];
          gatheredRef.current = { bytes: 0, ms: 0 };
          segmentRef.current = null;
          hls.on(Hls.Events.FRAG_LOADING, (_event, data) => {
            segmentRef.current = data.frag.stats;
          });
          hls.on(Hls.Events.FRAG_LOADED, (_event, data) => {
            const { bps, rest } = gather(gatheredRef.current, data.frag.stats);
            gatheredRef.current = rest;
            if (bps === null) return;
            samplesRef.current = [...samplesRef.current.slice(-5), bps];
            const steady = throughput(samplesRef.current);
            if (steady) rememberSpeed(steady, connectionHint());
          });
          hls.loadSource(url);
          hls.attachMedia(video);
          hlsRef.current = hls;
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = url; // Safari plays HLS itself
          video.addEventListener(
            "loadedmetadata",
            () => {
              video.currentTime = from;
              video.play().catch(() => undefined);
            },
            { once: true },
          );
        } else {
          setFailure(tRef.current("media:player.error.browser"));
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        const code = error instanceof ApiError ? error.code : undefined;
        setFailure(
          tRef.current(
            code === "media.player_denied"
              ? "media:player.error.denied"
              : code === "media.player_unlinked"
                ? "media:player.error.unlinked"
                : "media:player.error.start",
          ),
        );
      });
    return () => {
      cancelled = true;
      window.clearInterval(watch);
      video.removeEventListener("error", onNativeError);
      hlsRef.current = null;
      hls?.destroy();
      video.removeAttribute("src");
      video.load();
      if (ticket) {
        void reportTimeline(ticket, "stopped", positionRef.current, duration);
        void stopStream(ticket);
      }
      streamRef.current = null;
      setStream(null);
    };
  }, [
    startAt,
    casting,
    attempt,
    objectId,
    item.external_id,
    versionIndex,
    quality,
    audio,
    subtitle,
    burn,
    burntSize,
    prefs.boost,
    sent,
    duration,
    nativeHls,
  ]);

  // 027 (#11): casting — a stream of its own, fetched by the TV through its remote playlist
  const castLoad = cast.load;
  useEffect(() => {
    if (!casting || startAt === null) return;
    void attempt;
    let cancelled = false;
    let ticket: string | null = null;
    const from = positionRef.current || startAt;
    setFailure(null);
    startStream(objectId, {
      item: item.external_id,
      version: versionIndex,
      quality,
      audio,
      subtitle,
      burn,
      subtitle_size: burntSize,
      boost: prefs.boost,
      duration_s: duration,
      remote: true,
    })
      .then(async (started) => {
        if (cancelled || !started.remote_playlist) {
          void stopStream(started.ticket);
          return;
        }
        ticket = started.ticket;
        castTicket.current = ticket;
        const base = info.cast_base_url ?? window.location.origin;
        await castLoad({ url: `${base}${started.remote_playlist}`, title, startAt: from });
      })
      .catch(() => {
        if (!cancelled) setFailure(tRef.current("media:player.error.cast"));
      });
    return () => {
      cancelled = true;
      castTicket.current = null;
      if (ticket) {
        void reportTimeline(ticket, "stopped", positionRef.current, duration);
        void stopStream(ticket);
      }
    };
  }, [
    casting,
    startAt,
    attempt,
    objectId,
    item.external_id,
    versionIndex,
    quality,
    audio,
    subtitle,
    burn,
    burntSize,
    prefs.boost,
    duration,
    info.cast_base_url,
    title,
    castLoad,
  ]);

  // --- the video's state --------------------------------------------------------------------------------
  const [localPaused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(false);
  const [localTime, setTime] = useState(0);
  // while casting, the TV's position and state are the player's
  const time = casting ? cast.state.time : localTime;
  const paused = casting ? cast.state.paused : localPaused;
  useEffect(() => {
    if (casting && cast.state.time > 0) positionRef.current = cast.state.time;
  }, [casting, cast.state.time]);
  useEffect(() => {
    if (!casting) return;
    const tell = () => {
      const ticket = castTicket.current;
      if (ticket)
        void reportTimeline(ticket, paused ? "paused" : "playing", positionRef.current, duration).catch(
          () => undefined,
        );
    };
    tell();
    const timer = window.setInterval(tell, REPORT_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [casting, paused, duration]);
  // leaving the player ends the cast too (its stream stops with the page)
  const castEnd = cast.end;
  const castingRef = useRef(casting);
  castingRef.current = casting;
  useEffect(
    () => () => {
      if (castingRef.current) castEnd();
    },
    [castEnd],
  );
  const [buffered, setBuffered] = useState(0);
  const [ended, setEnded] = useState(false);
  const report = useCallback(
    (state?: PlaybackState) => {
      const video = videoRef.current;
      const current = streamRef.current;
      if (!video || !current) return;
      const now: PlaybackState = state ?? (video.paused ? "paused" : "playing");
      const at = filmTime();
      void reportTimeline(current.ticket, now, at, duration).catch(() => undefined);
    },
    [duration, filmTime],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.volume = prefs.volume;
    video.muted = prefs.muted;
    video.playbackRate = prefs.rate;
  }, [prefs.volume, prefs.muted, prefs.rate]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const onTime = () => {
      if (!streamRef.current) return; // the element emptied between two streams: not where the member is
      positionRef.current = filmTime();
      setTime(positionRef.current);
      const ranges = video.buffered;
      for (let i = 0; i < ranges.length; i += 1) {
        if (ranges.start(i) <= video.currentTime + 0.5 && ranges.end(i) >= video.currentTime) {
          setBuffered(ranges.end(i) + driftRef.current);
        }
      }
    };
    const onPlay = () => {
      setPaused(false);
      setEnded(false);
      report("playing");
    };
    const onPause = () => {
      setPaused(true);
      report("paused");
    };
    const onWaiting = () => setWaiting(true);
    const onPlaying = () => setWaiting(false);
    const onEnded = () => {
      setEnded(true);
      report("stopped");
    };
    const onRate = () => {
      if (video.playbackRate !== prefs.rate) video.playbackRate = prefs.rate;
    };
    video.addEventListener("timeupdate", onTime);
    video.addEventListener("progress", onTime);
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("waiting", onWaiting);
    video.addEventListener("playing", onPlaying);
    video.addEventListener("ended", onEnded);
    video.addEventListener("loadedmetadata", onRate);
    return () => {
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("progress", onTime);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("waiting", onWaiting);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("ended", onEnded);
      video.removeEventListener("loadedmetadata", onRate);
    };
  }, [report, filmTime, prefs.rate]);

  // « Auto »: the quality is lowered to what the measured throughput carries when the first picture does not
  // come, when the film is about to run dry, or when it stops (twice within a minute, or for more than a few
  // seconds); a steady throughput well above what plays raises it again. Each change restarts the stream where it
  // was: a higher level waits longer after each fall, and one that failed soon after being reached waits ten
  // minutes.
  const [notice, setNotice] = useState<string | null>(null);
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const switchedRef = useRef({
    at: 0,
    up: false,
    lowered: 0,
    ceiling: null as { kbps: number; at: number } | null,
  });
  const original = originalKbps(version, picture);
  useEffect(() => {
    const video = videoRef.current;
    if (!auto || !video || casting || !stream) return;
    let played = false;
    let seekedAt = 0;
    let timer = 0;
    const stalls: number[] = [];
    const startedAt = Date.now();
    const kbpsOf = (key: string) => QUALITY_INFO[key]?.kbps ?? original;
    const label = (key: string) => {
      const cap = QUALITY_INFO[key];
      return cap ? bitrateLabel(cap.kbps) : tRef.current("media:player.quality.original");
    };
    // the connection as it is now — the segment on its way, else the last one —, not as it was: a collapse
    // must not hide behind the fast segments before it (and hls.js, asked too early, answers 0.5 Mb/s)
    const estimate = () => {
      const segment = segmentRef.current;
      const coming = segment?.loading.end ? null : arriving(segment, performance.now());
      return coming ?? samplesRef.current.at(-1) ?? arriving(segment, performance.now());
    };
    const neededKbps = () => kbpsOf(qualityRef.current);
    const ahead = () => {
      const ranges = video.buffered;
      for (let i = 0; i < ranges.length; i += 1) {
        if (ranges.start(i) <= video.currentTime + 0.5 && ranges.end(i) >= video.currentTime)
          return ranges.end(i) - video.currentTime;
      }
      return 0;
    };
    const lower = () => {
      window.clearTimeout(timer);
      const from = qualityRef.current;
      const next = stepDown(
        ladder,
        from,
        streamRef.current?.bitrate_kbps ?? null,
        estimate(),
        tuning.lower_margin,
      );
      if (!next || next === from) return;
      const switched = switchedRef.current;
      // reached by a raise not three minutes ago: that level is too much for this connection
      const now = Date.now();
      const failed = switched.up && now - switched.at < 180_000;
      const ceiling = failed ? { kbps: kbpsOf(from), at: now } : switched.ceiling;
      switchedRef.current = { at: now, up: false, lowered: switched.lowered + 1, ceiling };
      setAutoQuality(next);
      setNotice(tRef.current("media:player.quality.lowered", { quality: label(next) }));
    };
    /** The picture stopped though the file itself arrives well faster than it plays: not the connection. */
    const elsewhere = () => {
      const speed = estimate();
      return streamRef.current?.video === "copy" && speed !== null && speed > neededKbps() * 1500;
    };
    const raise = () => {
      const now = Date.now();
      const switched = switchedRef.current;
      if (!played || video.paused || video.seeking || connectionHint().saveData) return;
      if (stalls.some((at) => now - at < 60_000)) return;
      if (ahead() < 12) return; // not while the buffer is thin
      const ceiling =
        switched.ceiling && now - switched.ceiling.at < CEILING_MS ? switched.ceiling.kbps : null;
      const speed = throughput(samplesRef.current);
      const direct = playsAsIs(version, picture);
      const next = stepUp(ladder, qualityRef.current, speed, original, ceiling, tuning.raise_margin, direct);
      const spare = next !== null && speed !== null && speed > kbpsOf(next) * 3000;
      const held = now - Math.max(startedAt, switched.at);
      if (held < holdFor(tuning, switched.lowered, spare) * 1000) return; // a while on each quality
      if (!next) return;
      switchedRef.current = { ...switched, at: now, up: true };
      setAutoQuality(next);
      setNotice(tRef.current("media:player.quality.raised", { quality: label(next) }));
    };
    const check = window.setInterval(() => {
      const left = (video.duration || Number.POSITIVE_INFINITY) - video.currentTime;
      const eta = arrivesIn(segmentRef.current, performance.now());
      const dry = runningDry(ahead(), left, estimate(), neededKbps(), eta);
      if (played && !video.paused && !video.seeking && dry) lower();
      else raise();
    }, 2_000);
    const first = window.setInterval(() => {
      if (played) window.clearInterval(first);
      else if (!video.paused && Date.now() - startedAt >= FIRST_PICTURE_MS) {
        const speed = estimate();
        if (speed !== null && speed < neededKbps() * 1000) lower();
      }
    }, 1_000);
    const onPlaying = () => {
      played = true;
      window.clearTimeout(timer);
    };
    const onSeeking = () => {
      seekedAt = Date.now();
    };
    const onWaiting = () => {
      const now = Date.now();
      if (!played || video.seeking || now - seekedAt < 3_000) return; // a seek's wait is not a stall
      stalls.push(now);
      while (stalls.length && now - (stalls[0] ?? now) > 60_000) stalls.shift();
      if (stalls.length >= 2) {
        if (!elsewhere()) lower();
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!video.paused && video.readyState < 3 && !elsewhere()) lower();
      }, 6_000);
    };
    video.addEventListener("playing", onPlaying);
    video.addEventListener("seeking", onSeeking);
    video.addEventListener("waiting", onWaiting);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(check);
      window.clearInterval(first);
      video.removeEventListener("playing", onPlaying);
      video.removeEventListener("seeking", onSeeking);
      video.removeEventListener("waiting", onWaiting);
    };
  }, [auto, casting, stream, ladder, original, tuning, version, picture]);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 6_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  // where the member is, every few seconds and when the page goes away (resume point, activity)
  useEffect(() => {
    if (!stream) return;
    const timer = window.setInterval(() => report(), REPORT_EVERY_MS);
    const leave = () => {
      report("stopped");
      void stopStream(stream.ticket);
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("pagehide", leave);
    };
  }, [stream, report]);

  // --- text subtitles, drawn here -----------------------------------------------------------------------
  const [cues, setCues] = useState<Cue[]>([]);
  const textSubtitles = stream?.subtitles === "text";
  useEffect(() => {
    setCues([]);
    const video = videoRef.current;
    if (!stream || !textSubtitles || !video) return;
    let alive = true;
    const load = (seek: boolean) => {
      fetchCues(stream.ticket, filmTime(), seek)
        .then((list) => {
          if (alive) setCues((previous) => mergeCues(previous, list));
        })
        .catch(() => undefined);
    };
    load(false);
    const timer = window.setInterval(() => load(false), CUES_EVERY_MS);
    const onSeeked = () => load(true);
    video.addEventListener("seeked", onSeeked);
    return () => {
      alive = false;
      window.clearInterval(timer);
      video.removeEventListener("seeked", onSeeked);
    };
  }, [stream, textSubtitles, filmTime]);
  const showing = cues.filter((c) => c.start_s <= time && time < c.end_s);

  // --- controls -----------------------------------------------------------------------------------------
  const [active, setActive] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  // the settings menu opens on its main list (⚙) or straight on the chapters (the « Chapters » button)
  const [menuStart, setMenuStart] = useState<"main" | "chapters">("main");
  const openMenu = (start: "main" | "chapters") => {
    if (menuOpen && menuStart === start) setMenuOpen(false);
    else {
      setMenuStart(start);
      setMenuOpen(true);
    }
  };
  const hideTimer = useRef<number | undefined>(undefined);
  const poke = useCallback(() => {
    setActive(true);
    window.clearTimeout(hideTimer.current);
    hideTimer.current = window.setTimeout(() => setActive(false), HIDE_AFTER_MS);
  }, []);
  useEffect(() => () => window.clearTimeout(hideTimer.current), []);
  const visible = active || paused || menuOpen || !stream || ended;

  const castPlayOrPause = cast.playOrPause;
  const castSeek = cast.seek;
  const toggle = useCallback(() => {
    if (casting) {
      castPlayOrPause();
      return;
    }
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) video.play().catch(() => undefined);
    else video.pause();
  }, [casting, castPlayOrPause]);
  const seek = useCallback(
    (to: number) => {
      if (casting) {
        const limit = duration ?? cast.state.duration;
        castSeek(Math.max(0, limit ? Math.min(to, limit - 1) : to));
        poke();
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      const limit = duration ?? video.duration;
      const at = Math.max(0, Number.isFinite(limit) ? Math.min(to, limit - 1) : to);
      video.currentTime = Math.max(0, at - driftRef.current);
      poke();
    },
    [duration, poke, casting, castSeek, cast.state.duration],
  );
  // chapters: the previous one goes back to the start of this one first (past its first 3 seconds)
  const chapters = item.chapters;
  const hasChapters = chapters.length > 1;
  const chapterNow = chapterAt(chapters, time);
  const chapterStep = (step: 1 | -1) => {
    const index = chapterNow ? chapters.indexOf(chapterNow) : -1;
    if (step < 0 && chapterNow && time - chapterNow.start_s > 3) return seek(chapterNow.start_s);
    const target = chapters[index + step];
    if (target) seek(target.start_s);
  };
  const chapterName = chapterNow
    ? (chapterNow.label ?? t("media:player.chapter", { number: chapters.indexOf(chapterNow) + 1 }))
    : null;
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setFullscreen(document.fullscreenElement === frameRef.current);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);
  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
    else void frameRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);
  const pipSupported = typeof document !== "undefined" && "pictureInPictureEnabled" in document;
  const togglePip = () => {
    const video = videoRef.current;
    if (!video) return;
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => undefined);
    else void video.requestPictureInPicture?.().catch(() => undefined);
  };
  const textTracks = version?.subtitles ?? [];
  const toggleSubtitles = useCallback(() => {
    if (subtitle) {
      setSubtitle(null);
      return;
    }
    const preferred =
      textTracks.find((s) => s.language === prefs.subtitleLanguage && !s.forced) ?? textTracks[0];
    if (preferred) setSubtitle(preferred.id);
  }, [subtitle, textTracks, prefs.subtitleLanguage]);

  // --- markers: intro, credits, next episode ------------------------------------------------------------
  const intro = item.markers.find((m) => m.kind === "intro" && time >= m.start_s && time < m.end_s - 1);
  const credits = item.markers.find((m) => m.kind === "credits" && time >= m.start_s && time < m.end_s - 1);
  const finalCredits = credits && (!duration || credits.end_s >= duration - 5);
  const [nextDismissed, setNextDismissed] = useState(false);
  const offerNext = Boolean(item.next_id) && !nextDismissed && (Boolean(finalCredits) || ended);
  const [countdown, setCountdown] = useState(NEXT_COUNTDOWN_S);
  useEffect(() => {
    if (!offerNext || !prefs.autoplayNext || paused) {
      setCountdown(NEXT_COUNTDOWN_S);
      return;
    }
    const timer = window.setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(timer);
  }, [offerNext, prefs.autoplayNext, paused]);
  useEffect(() => {
    if (offerNext && prefs.autoplayNext && countdown === 0 && item.next_id) onEpisode(item.next_id);
  }, [offerNext, prefs.autoplayNext, countdown, item.next_id, onEpisode]);

  // --- keyboard -----------------------------------------------------------------------------------------
  useRemote(frameRef, {
    enabled: tv,
    visible,
    asks: [
      startAt === null,
      failure,
      offerNext,
      ended,
      menuOpen,
      Boolean(intro || (credits && !finalCredits)),
    ].join(),
    actions: {
      toggle,
      move: (seconds) => seek(filmTime() + seconds),
      show: poke,
      exit: onExit,
      closeMenu: () => setMenuOpen(false),
      next: item.next_id ? () => item.next_id && onEpisode(item.next_id) : null,
      previous: item.previous_id ? () => item.previous_id && onEpisode(item.previous_id) : null,
    },
  });
  const onKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (tv && (event.key.startsWith("Arrow") || event.key === "Escape")) return; // the remote's (useRemote)
    const target = event.target as HTMLElement;
    const inControl = target.closest("button, input, [role='dialog']") !== null;
    const video = videoRef.current;
    if (!video) return;
    const key = event.key;
    if ((key === " " || key === "k") && !inControl) toggle();
    else if ((key === "ArrowLeft" || key === "j") && !(inControl && target.tagName === "INPUT"))
      seek(filmTime() - 10);
    else if ((key === "ArrowRight" || key === "l") && !(inControl && target.tagName === "INPUT"))
      seek(filmTime() + 10);
    else if (key === "ArrowUp" && !inControl)
      updatePrefs({ volume: Math.min(1, prefs.volume + 0.1), muted: false });
    else if (key === "ArrowDown" && !inControl) updatePrefs({ volume: Math.max(0, prefs.volume - 0.1) });
    else if (key === "m") updatePrefs({ muted: !prefs.muted });
    else if (key === "f") toggleFullscreen();
    else if (key === "c") toggleSubtitles();
    else if ((key === "," || key === "PageUp") && hasChapters) chapterStep(-1);
    else if ((key === "." || key === "PageDown") && hasChapters) chapterStep(1);
    else if (key === "Escape") {
      if (menuOpen) setMenuOpen(false);
      else if (!document.fullscreenElement) onExit();
      else return;
    } else return;
    event.preventDefault();
    poke();
  };

  const total = duration ?? (stream ? (videoRef.current?.duration ?? 0) : 0);
  const percent = total > 0 ? (time / total) * 100 : 0;
  const bufferedPercent = total > 0 ? Math.min(100, (buffered / total) * 100) : 0;
  const [hover, setHover] = useState<{ x: number; at: number } | null>(null);
  const subtitleTrack = trackById(textTracks, subtitle);
  // 027 (#13): the chapter under the pointer, its picture — or the server's preview of that moment
  const hoverChapter = hover
    ? item.chapters.find((c) => hover.at >= c.start_s && hover.at < c.end_s)
    : undefined;
  const hoverPicture =
    hover && stream
      ? version?.previews
        ? playerImage(stream.ticket, version.previews, Math.round(hover.at / 5) * 5)
        : hoverChapter?.image
          ? playerImage(stream.ticket, hoverChapter.image)
          : null
      : null;

  return (
    <section
      ref={frameRef}
      className="player"
      data-visible={visible}
      data-tv={tv || undefined}
      data-waiting={waiting && !paused}
      onPointerMove={poke}
      onKeyDown={onKeyDown}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: focusable so the shortcuts work at once
      tabIndex={0}
      aria-label={t("media:player.label", { title })}
      style={{ "--player-subtitle-scale": prefs.subtitleSize / 100 } as CSSProperties}
    >
      {/* biome-ignore lint/a11y/useMediaCaption: subtitles are drawn by the player from the service's tracks */}
      <video
        ref={videoRef}
        className="player-video"
        playsInline
        onClick={() => {
          if (menuOpen) setMenuOpen(false);
          else toggle();
        }}
        onDoubleClick={toggleFullscreen}
      />

      {casting || airplay.wireless ? (
        <div className="player-casting" role="status">
          <Icon name={casting ? "cast" : "airplay"} size={44} />
          <p>
            {t("media:player.castingTo", {
              device: casting ? (cast.state.device ?? "Chromecast") : "AirPlay",
            })}
          </p>
          {casting ? (
            <button type="button" className="player-pill" onClick={cast.end}>
              {t("media:player.castStop")}
            </button>
          ) : null}
        </div>
      ) : null}

      {showing.length > 0 && !casting && !airplay.wireless ? (
        <div className="player-subtitles" aria-live="off">
          {showing.map((cue) => (
            <p key={cueKey(cue)}>{cue.text}</p>
          ))}
        </div>
      ) : null}

      {paused && stream && !casting && !failure && !ended && !menuOpen ? (
        // a browser may refuse to start with sound unasked (a link opened directly): one press does
        <button
          type="button"
          className="player-center-play"
          onClick={toggle}
          aria-label={t("media:player.play")}
        >
          <Icon name="play" size={40} />
        </button>
      ) : null}

      {waiting && !paused && !casting ? (
        <div className="player-spinner" role="status" aria-label={t("media:player.loading")} />
      ) : null}
      {notice ? (
        <div className="player-notice" role="status">
          {notice}
        </div>
      ) : null}

      {startAt === null ? (
        <div className="player-resume" role="dialog" aria-label={t("media:player.resume.title")}>
          <p>{t("media:player.resume.title")}</p>
          <div>
            <button
              type="button"
              className="player-pill"
              data-primary
              onClick={() => setStartAt(item.resume_s)}
            >
              <Icon name="play" size={18} />
              {t("media:player.resume.from", { time: clock(item.resume_s) })}
            </button>
            <button type="button" className="player-pill" onClick={() => setStartAt(0)}>
              <Icon name="replay" size={18} />
              {t("media:player.resume.start")}
            </button>
          </div>
        </div>
      ) : null}

      {failure ? (
        <div className="player-failure" role="alert">
          <Icon name="alert" size={28} />
          <p>{failure}</p>
          <div>
            <button
              type="button"
              className="player-pill"
              data-primary
              onClick={() => setAttempt((n) => n + 1)}
            >
              <Icon name="sync" size={18} />
              {t("media:player.retry")}
            </button>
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
        <div className="player-title">
          <strong>{item.parent_title ?? item.title}</strong>
          {item.parent_title ? (
            <span>
              {item.label} · {item.title}
            </span>
          ) : item.year ? (
            <span>{item.year}</span>
          ) : null}
        </div>
      </div>

      {intro ? (
        <button type="button" className="player-pill player-skip" onClick={() => seek(intro.end_s)}>
          {t("media:player.skipIntro")}
          <Icon name="skip-forward" size={18} />
        </button>
      ) : credits && !finalCredits ? (
        <button type="button" className="player-pill player-skip" onClick={() => seek(credits.end_s)}>
          {t("media:player.skipCredits")}
          <Icon name="skip-forward" size={18} />
        </button>
      ) : null}

      {offerNext && item.next_id ? (
        <div className="player-next" role="dialog" aria-label={t("media:player.next.title")}>
          <p>
            {t("media:player.next.title")} · <strong>{item.next_label}</strong>
          </p>
          <div>
            <button
              type="button"
              className="player-pill"
              data-primary
              onClick={() => item.next_id && onEpisode(item.next_id)}
            >
              <Icon name="skip-forward" size={18} />
              {prefs.autoplayNext && !paused
                ? t("media:player.next.in", { seconds: countdown })
                : t("media:player.next.play")}
            </button>
            <button type="button" className="player-pill" onClick={() => setNextDismissed(true)}>
              {t("media:player.next.stay")}
            </button>
          </div>
        </div>
      ) : ended ? (
        <div className="player-ended" role="dialog" aria-label={t("media:player.ended")}>
          <button type="button" className="player-pill" data-primary onClick={() => seek(0)}>
            <Icon name="replay" size={18} />
            {t("media:player.replay")}
          </button>
          <button type="button" className="player-pill" onClick={onExit}>
            {t("media:player.back")}
          </button>
        </div>
      ) : null}

      <div className="player-bottom" aria-hidden={!visible}>
        <div
          className="player-bar"
          style={{ "--played": `${percent}%`, "--buffered": `${bufferedPercent}%` } as CSSProperties}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const fraction = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
            setHover({ x: fraction * 100, at: fraction * total });
          }}
          onPointerLeave={() => setHover(null)}
        >
          {[...item.chapters.slice(1), ...item.markers].map((m) =>
            total > 0 ? (
              <span
                key={`${m.kind}-${m.start_s}`}
                className="player-mark"
                data-kind={m.kind}
                aria-hidden="true"
                style={
                  m.kind === "chapter"
                    ? { left: `${(m.start_s / total) * 100}%` }
                    : {
                        left: `${(m.start_s / total) * 100}%`,
                        width: `${((m.end_s - m.start_s) / total) * 100}%`,
                      }
                }
              />
            ) : null,
          )}
          {hoverChapter && total > 0 ? (
            <span
              className="player-chapter-hover"
              aria-hidden="true"
              style={{
                left: `${(hoverChapter.start_s / total) * 100}%`,
                width: `${((hoverChapter.end_s - hoverChapter.start_s) / total) * 100}%`,
              }}
            />
          ) : null}
          {hover ? (
            <span className="player-hover" style={{ left: `${hover.x}%` }} aria-hidden="true">
              {hoverPicture ? (
                <img src={hoverPicture} alt="" onError={(e) => e.currentTarget.remove()} />
              ) : null}
              {hoverChapter ? (
                <small>
                  {hoverChapter.label ??
                    t("media:player.chapter", { number: item.chapters.indexOf(hoverChapter) + 1 })}
                </small>
              ) : null}
              <span>{clock(hover.at)}</span>
            </span>
          ) : null}
          <input
            type="range"
            min={0}
            max={Math.max(1, Math.floor(total))}
            step={1}
            value={Math.floor(time)}
            onChange={(event) => seek(Number(event.target.value))}
            aria-label={t("media:player.position")}
            aria-valuetext={t("media:player.positionOf", { time: clock(time), total: clock(total) })}
          />
        </div>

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
            onClick={() => seek(time - 10)}
            aria-label={t("media:player.rewind")}
          >
            <Icon name="replay-10" size={22} />
          </button>
          <button
            type="button"
            className="player-icon"
            onClick={() => seek(time + 30)}
            aria-label={t("media:player.forward")}
          >
            <Icon name="forward-10" size={22} />
          </button>
          {hasChapters ? (
            <>
              <button
                type="button"
                className="player-icon"
                onClick={() => chapterStep(-1)}
                aria-label={t("media:player.previousChapter")}
                title={t("media:player.previousChapter")}
              >
                <Icon name="chevron-left" size={24} />
              </button>
              <button
                type="button"
                className="player-icon"
                onClick={() => chapterStep(1)}
                aria-label={t("media:player.nextChapter")}
                title={t("media:player.nextChapter")}
              >
                <Icon name="chevron-right" size={24} />
              </button>
            </>
          ) : null}
          {item.previous_id ? (
            <button
              type="button"
              className="player-icon"
              onClick={() => item.previous_id && onEpisode(item.previous_id)}
              aria-label={t("media:player.previous")}
            >
              <Icon name="skip-back" size={22} />
            </button>
          ) : null}
          {item.next_id ? (
            <button
              type="button"
              className="player-icon"
              onClick={() => item.next_id && onEpisode(item.next_id)}
              aria-label={t("media:player.nextEpisode", { label: item.next_label ?? "" })}
            >
              <Icon name="skip-forward" size={22} />
            </button>
          ) : null}
          <div className="player-volume">
            <button
              type="button"
              className="player-icon"
              onClick={() => (casting ? cast.toggleMute() : updatePrefs({ muted: !prefs.muted }))}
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
              value={casting ? (cast.state.muted ? 0 : cast.state.volume) : prefs.muted ? 0 : prefs.volume}
              onChange={(event) =>
                casting
                  ? cast.setVolume(Number(event.target.value))
                  : updatePrefs({ volume: Number(event.target.value), muted: false })
              }
              aria-label={t("media:player.volume")}
              style={{ "--level": `${(prefs.muted ? 0 : prefs.volume) * 100}%` } as CSSProperties}
            />
          </div>
          <span className="player-time">
            {clock(time)} / {clock(total)}
          </span>
          {chapterName && hasChapters ? <span className="player-chapter-now">{chapterName}</span> : null}
          <span className="player-spacer" />
          {hasChapters ? (
            <button
              type="button"
              className="player-icon"
              data-on={(menuOpen && menuStart === "chapters") || undefined}
              aria-expanded={menuOpen && menuStart === "chapters"}
              aria-label={t("media:player.chapters")}
              title={chapterName ?? t("media:player.chapters")}
              onClick={() => openMenu("chapters")}
            >
              <Icon name="chapters" size={22} />
            </button>
          ) : null}
          {textTracks.length ? (
            <button
              type="button"
              className="player-icon"
              data-on={Boolean(subtitle)}
              onClick={toggleSubtitles}
              aria-pressed={Boolean(subtitle)}
              aria-label={t("media:player.subtitles")}
              title={subtitleTrack?.label}
            >
              <Icon name="captions" size={22} />
            </button>
          ) : null}
          <div className="player-menu-anchor">
            <button
              type="button"
              className="player-icon"
              aria-expanded={menuOpen && menuStart === "main"}
              aria-label={t("media:player.settings")}
              onClick={() => openMenu("main")}
            >
              <Icon name="settings" size={22} />
            </button>
            {menuOpen ? (
              <SettingsMenu
                key={menuStart}
                start={menuStart}
                position={time}
                info={info}
                stream={stream}
                toHevc={decodes.includes("to_hevc")}
                converted={
                  stream?.video !== "transcode" || quality !== "original"
                    ? null
                    : drawnIn
                      ? "subtitle"
                      : playsAsIs(version, decodes)
                        ? null
                        : "codec"
                }
                versionIndex={versionIndex}
                quality={auto ? mode : quality}
                qualities={[...AUTO_MODES, ...qualities]}
                autoQuality={quality}
                audio={audio}
                subtitle={subtitle}
                prefs={prefs}
                onVersion={(index) => {
                  setVersionIndex(index);
                  setAudio(initialAudio(item.versions[index]));
                  setSubtitle(null);
                }}
                onQuality={(key) => {
                  // a mode picked starts where it would have started
                  if (isAuto(key) && key !== mode) setAutoQuality(startOf(key));
                  updatePrefs({ quality: key });
                }}
                onAudio={setAudio}
                onSubtitle={(id) => {
                  setSubtitle(id);
                  const language = trackById(textTracks, id)?.language ?? null;
                  updatePrefs({ subtitleLanguage: id ? language : null });
                }}
                onPrefs={updatePrefs}
                onSeek={seek}
                onClose={() => setMenuOpen(false)}
              />
            ) : null}
          </div>
          {cast.state.ready || casting ? (
            // shown wherever the browser can cast; dimmed while no device is found (Chrome's own
            // dialog, opened by a press, keeps looking)
            <button
              type="button"
              className="player-icon"
              data-off-tv
              data-on={casting}
              data-idle={!casting && !cast.state.available}
              aria-pressed={casting}
              onClick={casting ? cast.end : cast.request}
              aria-label={
                casting
                  ? t("media:player.castStop")
                  : cast.state.available
                    ? t("media:player.cast")
                    : t("media:player.castNoDevice")
              }
              title={cast.state.available || casting ? undefined : t("media:player.castNoDevice")}
            >
              <Icon name="cast" size={22} />
            </button>
          ) : null}
          {airplay.available ? (
            <button
              type="button"
              className="player-icon"
              data-off-tv
              data-on={airplay.wireless}
              onClick={airplay.pick}
              aria-label={t("media:player.airplay")}
            >
              <Icon name="airplay" size={22} />
            </button>
          ) : null}
          {pipSupported && !casting ? (
            <button
              type="button"
              className="player-icon"
              data-off-tv
              onClick={togglePip}
              aria-label={t("media:player.pip")}
            >
              <Icon name="pip" size={22} />
            </button>
          ) : null}
          <button
            type="button"
            className="player-icon"
            data-off-tv
            onClick={toggleFullscreen}
            aria-label={fullscreen ? t("media:player.exitFullscreen") : t("media:player.fullscreen")}
          >
            <Icon name={fullscreen ? "exit-fullscreen" : "fullscreen"} size={22} />
          </button>
        </div>
      </div>
    </section>
  );
}
