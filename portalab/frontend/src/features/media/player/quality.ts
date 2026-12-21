import type { PlayerTrack, PlayerVersion } from "./api";

/** Plex's qualities (027, #2): the cap in kbps and the size they convert to. */
export const QUALITY_INFO: Record<string, { kbps: number; width: number; height: number } | null> = {
  original: null,
  "20m": { kbps: 20_000, width: 1920, height: 1080 },
  "12m": { kbps: 12_000, width: 1920, height: 1080 },
  "10m": { kbps: 10_000, width: 1920, height: 1080 },
  "8m": { kbps: 8_000, width: 1920, height: 1080 },
  "4m": { kbps: 4_000, width: 1280, height: 720 },
  "3m": { kbps: 3_000, width: 1280, height: 720 },
  "2m": { kbps: 2_000, width: 1280, height: 720 },
  "1500k": { kbps: 1_500, width: 854, height: 480 },
  "720k": { kbps: 720, width: 640, height: 360 },
  "320k": { kbps: 320, width: 426, height: 240 },
};

/** H.264 plays in every browser: such a file streams as it is — anything else (HEVC, AV1, MPEG-2…) is
 * converted to H.264 by the media server, as Plex's own web player does. */
export function browserFriendly(version: PlayerVersion | undefined): boolean {
  const codec = (version?.video_codec ?? "h264").toLowerCase();
  return codec === "h264" || codec === "avc" || codec === "avc1";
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

/** The steps « Auto » moves on: « original » and the conversions lighter than it (a heavier one is never
 * better than the file itself). */
export function autoLadder(qualities: string[], version: PlayerVersion | undefined): string[] {
  const top = originalKbps(version);
  return qualities.filter((key) => {
    const info = QUALITY_INFO[key];
    return info === null || (info !== undefined && info.kbps < top);
  });
}

/** What « original » weighs: the file itself, or its conversion at full quality (~20 Mb/s in 1080p). */
export function originalKbps(version: PlayerVersion | undefined): number {
  const source = version?.bitrate_kbps ?? null;
  if (browserFriendly(version)) return source ?? 20_000;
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
  downlink?: number | undefined; // Mb/s, as the browser estimates it (Chrome caps it at 10)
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
): string {
  const start = autoStart(qualities, hint, tuning.mobile_start_kbps);
  if (mode !== "auto:smooth" || browserFriendly(version)) return start;
  const capped = within(qualities, SMOOTH_CONVERTED_START);
  const kbps = (key: string) => QUALITY_INFO[key]?.kbps ?? Infinity;
  return capped && kbps(capped) < kbps(start) ? capped : start;
}

/** Where « Auto » starts: the file as it is on a good connection, a converted quality on a phone's network. */
export function autoStart(qualities: string[], hint: ConnectionHint, mobileStartKbps = 4_000): string {
  const fallback = qualities[0] ?? "original";
  let budget: number | null = null; // kb/s
  if (hint.saveData) budget = 1_500;
  else if (hint.effectiveType === "slow-2g" || hint.effectiveType === "2g") budget = 320;
  else if (hint.effectiveType === "3g") budget = 1_500;
  else if (hint.type === "cellular")
    budget = Math.min(hint.downlink ? hint.downlink * 600 : mobileStartKbps, mobileStartKbps);
  else if (hint.downlink && hint.downlink < 8) budget = hint.downlink * 600;
  if (budget === null) return fallback;
  return within(qualities, budget) ?? fallback;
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
 * already failed in this session; ``null`` when none.
 */
export function stepUp(
  qualities: string[],
  current: string,
  estimateBps: number | null,
  original: number,
  ceiling: number | null = null,
  margin = 60,
): string | null {
  if (!estimateBps || estimateBps <= 0) return null;
  const kbps = (key: string) => QUALITY_INFO[key]?.kbps ?? original;
  const now = kbps(current);
  const budget = (estimateBps / 1000) * (margin / 100);
  const fits = qualities
    .filter((key) => kbps(key) > now && kbps(key) <= budget && (ceiling === null || kbps(key) < ceiling))
    .sort((a, b) => kbps(b) - kbps(a));
  return fits[0] ?? null;
}

/** A steady figure from the last segments' throughput (b/s): their median, ``null`` under three. */
export function throughput(samples: readonly number[]): number | null {
  if (samples.length < 3) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)] ?? null;
}

export function bitrateLabel(kbps: number): string {
  return kbps >= 1000 ? `${Number((kbps / 1000).toFixed(1))} Mb/s` : `${kbps} kb/s`;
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
