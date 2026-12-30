import { useEffect, useState } from "react";
import type { PlayerVersion, StartRequest, StreamStarted } from "./api";

/**
 * What this device plays beyond H.264 and AAC (issue 673). The media server is told, and sends such a file as
 * it is — its own picture, HDR and 4K included, at its own bitrate — instead of a conversion several times
 * heavier. Asked for each file, at its size: a computer may decode HEVC in 1080p and not in 4K.
 */
export type Codec = NonNullable<StartRequest["decodes"]>[number];

const FRAMERATE = 24;
const ANSWER_WITHIN_MS = 1_500;

/** The names a codec goes by, for a picture of this width (``hev1``: the same HEVC, packed otherwise). */
function videoTypes(codec: Codec, width: number): string[] {
  const large = width > 1920;
  const hevc = (profile: string) =>
    ["hvc1", "hev1"].map((tag) => `video/mp4; codecs="${tag}.${profile}.L${large ? 153 : 123}.B0"`);
  if (codec === "hevc") return hevc("1.6");
  if (codec === "hevc10") return hevc("2.4");
  return [`video/mp4; codecs="av01.0.${large ? "13" : "09"}M.${codec === "av110" ? "10" : "08"}"`];
}

const AUDIO_TYPES: Partial<Record<Codec, string>> = {
  ac3: 'audio/mp4; codecs="ac-3"',
  eac3: 'audio/mp4; codecs="ec-3"',
  opus: 'audio/mp4; codecs="opus"',
  flac: 'audio/mp4; codecs="flac"',
};

/** ``native``: the video element plays the stream itself (Safari), not hls.js through Media Source. */
function accepts(type: string, native: boolean): boolean {
  try {
    if (native) return document.createElement("video").canPlayType(type) !== "";
    const scope = globalThis as { ManagedMediaSource?: typeof MediaSource; MediaSource?: typeof MediaSource };
    const source = scope.ManagedMediaSource ?? scope.MediaSource;
    return source?.isTypeSupported(type) ?? false;
  } catch {
    return false;
  }
}

/** Whether a picture of this size and bitrate plays without dropping frames, as far as the browser can tell. */
async function smooth(
  type: string,
  version: Pick<PlayerVersion, "width" | "height" | "bitrate_kbps">,
  native: boolean,
): Promise<boolean> {
  try {
    const asked = navigator.mediaCapabilities.decodingInfo({
      type: native ? "file" : "media-source",
      video: {
        contentType: type,
        width: version.width ?? 1920,
        height: version.height ?? 1080,
        bitrate: Math.max(version.bitrate_kbps ?? 8_000, 500) * 1000,
        framerate: FRAMERATE,
      },
    });
    const late = new Promise<null>((resolve) => window.setTimeout(() => resolve(null), ANSWER_WITHIN_MS));
    const answer = await Promise.race([asked, late]);
    return answer === null || (answer.supported && answer.smooth);
  } catch {
    return true; // no opinion: the codec itself is accepted
  }
}

function family(codec: string | null | undefined): "h264" | "hevc" | "av1" | null {
  const name = (codec ?? "h264").toLowerCase();
  if (name === "h264" || name === "avc" || name === "avc1") return "h264";
  if (name === "hevc" || name === "h265") return "hevc";
  return name === "av1" ? "av1" : null;
}

/** The codec a file's picture asks for: ``null`` when every browser plays it (H.264) or none does (MPEG-2…). */
export function pictureCodec(version: PlayerVersion | undefined): Codec | null {
  const kind = family(version?.video_codec);
  if (kind === null || kind === "h264") return null;
  // an unknown depth is taken for the more demanding one
  return (version?.bit_depth ?? 10) > 8 ? `${kind}10` : kind;
}

/** Whether the file's own picture plays on this device: H.264 everywhere, the others where decoded. */
export function playsAsIs(version: PlayerVersion | undefined, decodes: readonly Codec[] = []): boolean {
  if (family(version?.video_codec) === "h264") return true;
  const codec = pictureCodec(version);
  return codec !== null && decodes.includes(codec);
}

/** Whether a converted picture may be HEVC: better than H.264 at the same bitrate. Up to 1080p, 8 or 10 bits. */
async function takesHevc(native: boolean): Promise<boolean> {
  const picture = { width: 1920, height: 1080, bitrate_kbps: 10_000 };
  for (const codec of ["hevc", "hevc10"] as const) {
    const type = videoTypes(codec, picture.width).find((name) => accepts(name, native));
    if (!type || !(await smooth(type, picture, native))) return false;
  }
  return true;
}

/** What to tell the server of a stream: HEVC conversions only for a picture it converts — of a file this device
 * cannot play in HEVC as it is (in 4K), nothing is said, or it would be sent. */
export function told(
  decodes: readonly Codec[],
  version: PlayerVersion | undefined,
  encoded: boolean,
): Codec[] {
  const converts = encoded || (!playsAsIs(version, decodes) && family(version?.video_codec) !== "hevc");
  return decodes.filter((codec) => codec !== "to_hevc" || converts);
}

/** What the device decodes among what this file holds (its picture, any of its sound tracks). */
export async function decodable(version: PlayerVersion, native: boolean): Promise<Codec[]> {
  const out: Codec[] = [];
  const picture = pictureCodec(version);
  if (picture) {
    const type = videoTypes(picture, version.width ?? 0).find((name) => accepts(name, native));
    if (type && (await smooth(type, version, native))) out.push(picture);
  }
  if (await takesHevc(native)) out.push("to_hevc");
  const sounds = new Set(version.audio.map((track) => (track.codec ?? "").toLowerCase()));
  for (const [codec, type] of Object.entries(AUDIO_TYPES) as [Codec, string][]) {
    if (sounds.has(codec) && accepts(type, native)) out.push(codec);
  }
  return out;
}

/** ``decodable`` for each version of a title; ``null`` while the browser answers (an instant). */
export function useDecodable(versions: readonly PlayerVersion[], native: boolean): Codec[][] | null {
  const [codecs, setCodecs] = useState<Codec[][] | null>(null);
  useEffect(() => {
    let current = true;
    Promise.all(versions.map((version) => decodable(version, native).catch((): Codec[] => [])))
      .then((all) => {
        if (current) setCodecs(all);
      })
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [versions, native]);
  return codecs;
}

// --- a codec that does not play after all ------------------------------------------------------------------
const REFUSED = "portalab.player.refused";

/** The codecs that failed in this browser session: not asked again until it is reopened. */
export function loadRefused(): Codec[] {
  try {
    const stored: unknown = JSON.parse(globalThis.sessionStorage?.getItem(REFUSED) ?? "[]");
    return Array.isArray(stored) ? stored.filter((c): c is Codec => typeof c === "string") : [];
  } catch {
    return [];
  }
}

export function saveRefused(codecs: readonly Codec[]): void {
  try {
    globalThis.sessionStorage?.setItem(REFUSED, JSON.stringify(codecs));
  } catch {
    // storage refused: remembered by this page only
  }
}

/** What a stream sends as it is that some devices cannot play: what to do without when it fails. */
export function demanding(
  stream: StreamStarted,
  version: PlayerVersion | undefined,
  decodes: readonly Codec[],
): Codec[] {
  const converted = family(stream.video_codec) === "hevc" ? "to_hevc" : null;
  const picture = stream.video === "copy" ? pictureCodec(version) : converted;
  const sound = stream.audio === "copy" ? (stream.audio_codec ?? "").toLowerCase() : "";
  return decodes.filter((codec) => codec === picture || codec === sound);
}

/** Frames shown and dropped so far; ``null`` when the browser does not count them. */
export function framesOf(video: HTMLVideoElement): { total: number; dropped: number } | null {
  const quality = video.getVideoPlaybackQuality?.();
  return quality ? { total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames } : null;
}
