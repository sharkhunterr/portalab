import type { PlayerTrack, PlayerVersion } from "./api";
import { type Codec, playsAsIs } from "./codecs";

/**
 * Plex's qualities (027, #2): the cap in kb/s and the picture it gives, measured (issue 673) — Plex shrinks it as
 * the bitrate falls. ``hevc``: its height when converted to HEVC, which needs fewer bits for the same picture.
 */
export const QUALITY_INFO: Record<
  string,
  { kbps: number; width: number; height: number; hevc?: number } | null
> = {
  original: null,
  "20m": { kbps: 20_000, width: 1920, height: 1080 },
  "12m": { kbps: 12_000, width: 1920, height: 1080 },
  "10m": { kbps: 10_000, width: 1920, height: 1080 },
  "8m": { kbps: 8_000, width: 1920, height: 1080 },
  "6m": { kbps: 6_000, width: 1920, height: 1080 },
  "4m": { kbps: 4_000, width: 1280, height: 720, hevc: 1080 },
  "3m": { kbps: 3_000, width: 1280, height: 720 },
  "2m": { kbps: 2_000, width: 1024, height: 576, hevc: 720 },
  "1500k": { kbps: 1_500, width: 854, height: 480, hevc: 576 },
  "720k": { kbps: 720, width: 480, height: 270, hevc: 404 },
  "320k": { kbps: 320, width: 320, height: 180 },
};

/** The height a conversion shows (its usual name: 1080p…), never above the file's own. */
export function qualityHeight(
  key: string,
  version: PlayerVersion | undefined,
  toHevc: boolean,
): number | null {
  const info = QUALITY_INFO[key];
  if (!info) return null;
  const width = version?.width ?? 1920;
  const own = width > 1300 ? 1080 : width > 1100 ? 720 : 576;
  return Math.min((toHevc ? info.hevc : undefined) ?? info.height, own);
}

/**
 * The qualities offered for a file: « original », then every conversion up to its own size — whatever its
 * bitrate: one picked by hand is converted (a 1080p HEVC to 1080p H.264, as Plex's apps do), at the member's
 * own risk on a slow connection.
 */
export function qualitiesFor(allowed: string[], version: PlayerVersion | undefined): string[] {
  const width = version?.width ?? null;
  return allowed.filter((key) => {
    const info = QUALITY_INFO[key];
    if (info === undefined) return false;
    return info === null || !width || info.width <= width * 1.05; // never larger than the file
  });
}

/** The steps « Auto » moves on: « original » and the conversions clearly lighter than it (another is never better
 * than the file itself). */
export function autoLadder(
  qualities: string[],
  version: PlayerVersion | undefined,
  decodes: readonly Codec[] = [],
): string[] {
  const top = originalKbps(version, decodes);
  return qualities.filter((key) => {
    const info = QUALITY_INFO[key];
    return info === null || (info !== undefined && info.kbps < top * 0.85);
  });
}

/** What « original » weighs: the file itself where this device plays it (issue 673: HEVC and AV1 too, when it
 * ``decodes`` them), or its conversion to H.264 at full quality (~20 Mb/s in 1080p). */
export function originalKbps(version: PlayerVersion | undefined, decodes: readonly Codec[] = []): number {
  const source = version?.bitrate_kbps ?? null;
  if (playsAsIs(version, decodes)) return source ?? 20_000;
  return Math.max(20_000, Math.round((source ?? 0) * 1.5));
}

/**
 * « Auto » (the default): the player picks the quality from the connection, then lowers it when the picture
 * keeps stopping — a film converted at its full ~20 Mb/s does not get through a home's upload and a phone's
 * 4G, a lower one does.
 */
export const AUTO = "auto";

/**
 * Issue 659: « Auto » in three ways the member picks (remembered with the quality): balanced — the
 * administrator's profile, as before —, quality first — up soon, down late —, or smooth first — up late, down
 * soon, a conversion started at a lighter level.
 */
export const AUTO_MODES = [AUTO, "auto:quality", "auto:smooth"] as const;
export type AutoMode = (typeof AUTO_MODES)[number];
export const isAuto = (key: string): key is AutoMode => (AUTO_MODES as readonly string[]).includes(key);

export interface ConnectionHint {
  type?: string | undefined;
  effectiveType?: string | undefined;
  saveData?: boolean | undefined;
}

/** The browser's own idea of the connection (Chrome, Android); nothing elsewhere. */
export function connectionHint(): ConnectionHint {
  const nav = globalThis.navigator as (Navigator & { connection?: ConnectionHint }) | undefined;
  return nav?.connection ?? {};
}

/** The best of ``qualities`` (« original » excepted) within ``kbps``, else the lowest one. */
function within(qualities: string[], kbps: number): string | undefined {
  const capped = qualities.filter((key) => QUALITY_INFO[key]);
  return capped.find((key) => (QUALITY_INFO[key]?.kbps ?? Infinity) <= kbps) ?? capped[capped.length - 1];
}

/** How « Auto » moves (the administrator's profile, issue 655): margins in %, the wait in seconds, the start in kb/s. */
export interface AutoTuning {
  raise_margin: number;
  lower_margin: number;
  hold_s: number;
  mobile_start_kbps: number;
}

/** « Prudent », the default profile. */
export const CAREFUL: AutoTuning = {
  raise_margin: 60,
  lower_margin: 70,
  hold_s: 60,
  mobile_start_kbps: 4_000,
};

/** « Auto · quality first »: the administrator's « quality » profile (issue 655). */
export const QUALITY_FIRST: AutoTuning = {
  raise_margin: 80,
  lower_margin: 85,
  hold_s: 25,
  mobile_start_kbps: 8_000,
};

/** « Auto · smooth first »: a higher level only with ample room, down as soon as the picture stops. */
export const SMOOTH: AutoTuning = {
  raise_margin: 45,
  lower_margin: 55,
  hold_s: 120,
  mobile_start_kbps: 2_000,
};

/** Smooth first: a file the server converts starts at most there (kb/s), not at its full ~20 Mb/s. */
export const SMOOTH_CONVERTED_START = 8_000;

/** The phone's « data saver »: never more than this, whatever the connection carries. */
export const SAVE_DATA_KBPS = 1_500;

/** How the mode picked moves: balanced is the administrator's profile (``server``). */
export function tuningOf(mode: AutoMode, server: AutoTuning): AutoTuning {
  return mode === "auto:quality" ? QUALITY_FIRST : mode === "auto:smooth" ? SMOOTH : server;
}

/** Where a mode starts: smooth first caps a conversion's start, the others start from the connection only. */
export function modeStart(
  mode: AutoMode,
  qualities: string[],
  hint: ConnectionHint,
  tuning: AutoTuning,
  version: PlayerVersion | undefined,
  decodes: readonly Codec[] = [],
  measuredBps: number | null = null,
): string {
  const measured = measuredBps === null ? null : (measuredBps / 1000) * (tuning.lower_margin / 100);
  const weight = originalKbps(version, decodes);
  const start = autoStart(qualities, hint, tuning.mobile_start_kbps, weight, measured);
  if (mode !== "auto:smooth" || playsAsIs(version, decodes)) return start;
  const capped = within(qualities, SMOOTH_CONVERTED_START);
  const kbps = (key: string) => QUALITY_INFO[key]?.kbps ?? Infinity;
  return capped && kbps(capped) < kbps(start) ? capped : start;
}

/**
 * Where « Auto » starts: what the connection carried a moment ago (``measured``, kb/s, its margin taken), else the
 * file as it is — or, on a phone's network, a converted quality within ``mobileStartKbps`` unless the file is light
 * enough (``original``, kb/s) for it.
 *
 * Issue 673: the browser's own estimate (``downlink``) is not used: Chrome says 1.4 Mb/s on a home's network, and
 * films started there at 720 kb/s. The first segments tell the truth, and lower the quality at once if needed.
 */
export function autoStart(
  qualities: string[],
  hint: ConnectionHint,
  mobileStartKbps = 4_000,
  original = Number.POSITIVE_INFINITY,
  measured: number | null = null,
): string {
  const fallback = qualities[0] ?? "original";
  let budget: number | null = measured; // kb/s
  if (hint.saveData) budget = Math.min(SAVE_DATA_KBPS, measured ?? SAVE_DATA_KBPS);
  else if (budget === null && hint.type === "cellular") {
    const slow = hint.effectiveType === "slow-2g" || hint.effectiveType === "2g";
    budget = slow ? 320 : hint.effectiveType === "3g" ? 1_500 : mobileStartKbps;
  }
  if (budget === null) return fallback;
  const weight = QUALITY_INFO[fallback]?.kbps ?? original;
  return weight <= budget ? fallback : (within(qualities, budget) ?? fallback);
}

/**
 * The quality below ``current`` once the picture stopped: what the measured throughput carries (with room to
 * spare), else half the bitrate; ``null`` when it is already the lowest.
 */
export function stepDown(
  qualities: string[],
  current: string,
  currentKbps: number | null,
  estimateBps: number | null,
  margin = 70,
): string | null {
  const now = QUALITY_INFO[current]?.kbps ?? currentKbps ?? 20_000;
  const lower = qualities.filter((key) => (QUALITY_INFO[key]?.kbps ?? Infinity) < now);
  if (!lower.length) return null;
  const target =
    estimateBps && estimateBps > 0 ? Math.min((estimateBps / 1000) * (margin / 100), now * 0.75) : now * 0.5;
  return within(lower, target) ?? null;
}

/**
 * The quality above ``current`` the measured throughput carries with a wide margin (``margin`` %: a stream
 * restarted for nothing costs a few seconds), the best of them — under ``ceiling`` (kb/s), the level that
 * failed lately; ``null`` when none is worth it (a third more, or the file). ``direct``: « original » is the file
 * itself — nothing lost, nothing to convert —, so a little less room is asked for it.
 */
export function stepUp(
  qualities: string[],
  current: string,
  estimateBps: number | null,
  original: number,
  ceiling: number | null = null,
  margin = 60,
  direct = false,
): string | null {
  if (!estimateBps || estimateBps <= 0) return null;
  const kbps = (key: string) => QUALITY_INFO[key]?.kbps ?? original;
  const now = kbps(current);
  const budget = (key: string) => {
    const share = direct && !QUALITY_INFO[key] ? Math.min(90, margin + 15) : margin;
    return (estimateBps / 1000) * (share / 100);
  };
  const worth = (key: string) => (QUALITY_INFO[key] ? kbps(key) >= now * 1.3 : kbps(key) > now);
  const fits = qualities
    .filter((key) => worth(key) && kbps(key) <= budget(key) && (ceiling === null || kbps(key) < ceiling))
    .sort((a, b) => kbps(b) - kbps(a));
  return fits[0] ?? null;
}

/** Seconds on a quality before a higher one: a third of it when there is room to spare (a connection that came
 * back), twice as long after each time the quality had to be lowered (each change restarts the stream). */
export function holdFor(tuning: AutoTuning, lowered: number, spare: boolean): number {
  const hold = spare ? Math.max(15, tuning.hold_s / 3) : tuning.hold_s;
  return hold * Math.min(4, 2 ** lowered);
}

/** The picture is about to stop: the segment on its way (``eta``, seconds) comes after what is left ahead, or
 * very little is left and it arrives slower than it plays. With more ahead, a short dip passes unseen. */
export function runningDry(
  ahead: number,
  left: number,
  speedBps: number | null,
  neededKbps: number,
  eta: number | null = null,
): boolean {
  if (speedBps === null || left <= ahead + 10) return false;
  const speed = speedBps / 1000;
  if (eta !== null && eta > ahead && ahead < 20) return speed < neededKbps * 1.5; // a busy scene weighs more than the film
  return ahead < 8 && speed < neededKbps;
}

// --- what the connection carried lately (this browser, this address of the portal) ---------------------------
const SPEED = "portalab.player.speed";
const SPEED_LASTS_MS = 30 * 60_000;

export function rememberSpeed(bps: number, hint: ConnectionHint, now = Date.now()): void {
  try {
    const seen = { bps: Math.round(bps), at: now, type: hint.type ?? null };
    globalThis.localStorage?.setItem(SPEED, JSON.stringify(seen));
  } catch {
    // storage refused: the next film measures again
  }
}

/** The throughput measured in the last half hour on the same kind of network (b/s). */
export function recentSpeed(hint: ConnectionHint, now = Date.now()): number | null {
  try {
    const seen = JSON.parse(globalThis.localStorage?.getItem(SPEED) ?? "null") as Record<
      string,
      unknown
    > | null;
    if (!seen || typeof seen.bps !== "number" || typeof seen.at !== "number") return null;
    const fresh = now - seen.at < SPEED_LASTS_MS && now >= seen.at && seen.type === (hint.type ?? null);
    return fresh && seen.bps > 0 ? seen.bps : null;
  } catch {
    return null;
  }
}

/** A steady figure from the last segments' throughput (b/s): their median, ``null`` under ``least``. */
export function throughput(samples: readonly number[], least = 3): number | null {
  if (samples.length < Math.max(1, least)) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

export function bitrateLabel(kbps: number): string {
  return kbps >= 1000 ? `${Number((kbps / 1000).toFixed(1))} Mb/s` : `${kbps} kb/s`;
}

/** Small segments (a low quality's hold a second of film) add up until they tell something: on their own they were
 * never counted, and « Auto » stayed at the bottom for good. */
export interface Gathered {
  bytes: number;
  ms: number;
}
const TELLING_BYTES = 200_000;

/** Adds a segment's transfer: the throughput (b/s) once there is enough of it, and what is still to be told. */
export function gather(
  so: Gathered,
  stats: { loaded: number; loading: { first: number; end: number } },
): { bps: number | null; rest: Gathered } {
  const bytes = so.bytes + stats.loaded;
  const ms = so.ms + Math.max(0, stats.loading.end - stats.loading.first);
  if (bytes < TELLING_BYTES) return { bps: null, rest: { bytes, ms } };
  return { bps: (bytes * 8 * 1000) / Math.max(ms, 5), rest: { bytes: 0, ms: 0 } };
}

export interface Arriving {
  loaded: number;
  total?: number;
  loading: { first: number; end: number };
}

/** How fast a segment is arriving (b/s), before it is all there; ``null``: too early to tell, or the server has
 * not begun to send it. Next to nothing after a while tells too: the connection has collapsed. */
export function arriving(stats: Arriving | null | undefined, now: number): number | null {
  if (!stats?.loading.first) return null;
  const ms = (stats.loading.end || now) - stats.loading.first;
  if (stats.loaded < 100_000 && ms < 3_000) return null;
  return ms < 20 ? null : (stats.loaded * 8 * 1000) / ms;
}

/** Seconds until the segment on its way is all there, at the speed it comes; ``null``: unknown, or done. */
export function arrivesIn(stats: Arriving | null | undefined, now: number): number | null {
  const speed = stats?.loading.end ? null : arriving(stats, now);
  if (speed === null || !stats?.total) return null;
  return speed > 0 ? ((stats.total - stats.loaded) * 8) / speed : Number.POSITIVE_INFINITY;
}

/** The subtitle to start with: the one the member chose on the service, else their last language's. */
export function initialSubtitle(version: PlayerVersion | undefined, language: string | null): string | null {
  const tracks = version?.subtitles ?? [];
  const selected = tracks.find((t) => t.selected);
  if (selected) return selected.id;
  if (!language) return null;
  return tracks.find((t) => t.language === language && !t.forced)?.id ?? null;
}

export function initialAudio(version: PlayerVersion | undefined): string | null {
  const tracks = version?.audio ?? [];
  return (tracks.find((t) => t.selected) ?? tracks.find((t) => t.default) ?? tracks[0])?.id ?? null;
}

export function trackById(tracks: PlayerTrack[] | undefined, id: string | null): PlayerTrack | undefined {
  return id ? tracks?.find((t) => t.id === id) : undefined;
}

/** « 1:02:03 » or « 4:05 ». */
export function clock(seconds: number): string {
  const total = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
