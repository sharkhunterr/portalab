import type { PlayerTrack, PlayerVersion } from "./api";

/** Plex's qualities (027, #2): the cap in kbps and the height they convert to. */
export const QUALITY_INFO: Record<string, { kbps: number; height: number } | null> = {
  original: null,
  "20m": { kbps: 20_000, height: 1080 },
  "12m": { kbps: 12_000, height: 1080 },
  "10m": { kbps: 10_000, height: 1080 },
  "8m": { kbps: 8_000, height: 1080 },
  "4m": { kbps: 4_000, height: 720 },
  "3m": { kbps: 3_000, height: 720 },
  "2m": { kbps: 2_000, height: 720 },
  "1500k": { kbps: 1_500, height: 480 },
  "720k": { kbps: 720, height: 360 },
  "320k": { kbps: 320, height: 240 },
};

/** The qualities worth offering for a file: « original », then only those below its own bitrate. */
export function qualitiesFor(allowed: string[], version: PlayerVersion | undefined): string[] {
  const source = version?.bitrate_kbps ?? null;
  return allowed.filter((key) => {
    const info = QUALITY_INFO[key];
    if (info === undefined) return false;
    return info === null || source === null || info.kbps < source;
  });
}

/**
 * « Auto » (the default): the player picks the quality from the connection, then lowers it when the picture
 * keeps stopping — a film converted at its full ~20 Mb/s does not get through a home's upload and a phone's
 * 4G, a lower one does.
 */
export const AUTO = "auto";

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

/** Where « Auto » starts: the file as it is on a good connection, a converted quality on a phone's network. */
export function autoStart(qualities: string[], hint: ConnectionHint): string {
  const fallback = qualities[0] ?? "original";
  let budget: number | null = null; // kb/s
  if (hint.saveData) budget = 1_500;
  else if (hint.effectiveType === "slow-2g" || hint.effectiveType === "2g") budget = 320;
  else if (hint.effectiveType === "3g") budget = 1_500;
  else if (hint.type === "cellular") budget = Math.min(hint.downlink ? hint.downlink * 600 : 4_000, 4_000);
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
): string | null {
  const now = QUALITY_INFO[current]?.kbps ?? currentKbps ?? 20_000;
  const lower = qualities.filter((key) => (QUALITY_INFO[key]?.kbps ?? Infinity) < now);
  if (!lower.length) return null;
  const target =
    estimateBps && estimateBps > 0 ? Math.min((estimateBps / 1000) * 0.7, now * 0.75) : now * 0.5;
  return within(lower, target) ?? null;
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
