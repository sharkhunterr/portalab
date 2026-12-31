import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import type { Stream } from "./api";

type Track = NonNullable<Stream["video_sent"]>;

const CODECS: Record<string, string> = {
  h264: "H.264",
  avc: "H.264",
  avc1: "H.264",
  hevc: "HEVC",
  h265: "HEVC",
  av1: "AV1",
  vp9: "VP9",
  vc1: "VC-1",
  mpeg2video: "MPEG-2",
  mpeg4: "MPEG-4",
  eac3: "E-AC3",
  truehd: "TrueHD",
  dca: "DTS",
  "dca-ma": "DTS-HD MA",
  dts: "DTS",
  opus: "Opus",
  vorbis: "Vorbis",
  mov_text: "TX3G",
  subrip: "SRT",
  hdmv_pgs_subtitle: "PGS",
};
const codecOf = (codec: string) => CODECS[codec.toLowerCase()] ?? codec.toUpperCase();

/** « 2160p » or « 4k » → « 4K », « 1080 » → « 1080p », « sd » → « SD ». */
export function sayQuality(resolution: string): string {
  const text = resolution.toLowerCase();
  if (text === "2160p" || text === "2160" || text === "4k") return "4K";
  if (/^\d+$/.test(text)) return `${text}p`;
  return text === "sd" ? "SD" : resolution;
}

/** « 6 » or « 5.1(side) » → « 5.1 », « 2 » → « stereo » — the words given for one and two channels. */
export function sayChannels(channels: string, words: { mono: string; stereo: string }): string {
  const text = channels.toLowerCase().replace(/\(.*\)/, "");
  if (text === "1" || text === "mono") return words.mono;
  if (text === "2" || text === "stereo") return words.stereo;
  return { "3": "2.1", "6": "5.1", "7": "6.1", "8": "7.1" }[text] ?? text;
}

function useWords() {
  const t = useT();
  const format = useFormat();
  const say = (key: string, values?: Record<string, string>) => t(`admin:board.stream.${key}`, values);
  const rate = (kbps: number) =>
    kbps >= 1000
      ? say("bitrate.mega", { value: format.number(Math.round(kbps / 100) / 10) })
      : say("bitrate.kilo", { value: format.number(kbps) });
  const picture = (track: Track | null | undefined) =>
    track
      ? [
          track.resolution ? sayQuality(track.resolution) : null,
          track.codec ? codecOf(track.codec) : null,
          track.dynamic_range && track.dynamic_range !== "SDR" ? track.dynamic_range : null,
        ]
          .filter(Boolean)
          .join(" ")
      : "";
  const sound = (track: Track | null | undefined) =>
    track
      ? [
          track.codec ? codecOf(track.codec) : null,
          track.channels ? sayChannels(track.channels, { mono: say("mono"), stereo: say("stereo") }) : null,
        ]
          .filter(Boolean)
          .join(" ")
      : "";
  const language = (value: string | null | undefined) => {
    if (!value || value === "und" || !/^[a-z]{2,3}$/.test(value)) return value === "und" ? null : value;
    try {
      return format.language(value);
    } catch {
      return value;
    }
  };
  return { say, rate, picture, sound, language, number: format.number };
}

const became = (before: string, after: string) =>
  before && after && before !== after ? `${before} → ${after}` : after || before;

const onCard = (stream: Stream) => Boolean(stream.decoder || stream.encoder);

/** Issue 679 — all that is known of how a play is (or was) streamed, as names and values. */
export function useStreamFacts(stream: Stream | null | undefined) {
  const { say, rate, picture, sound, language, number } = useWords();
  if (!stream) return [];
  const converted = stream.method === "transcode";
  // in a play that is converted, what was left as it is says so
  const kept = (handling: string | null | undefined) =>
    converted && handling && handling !== "transcode" ? say("kept") : null;
  // converted to what it was already (a lower bitrate, a burnt subtitle): the arrow would say nothing
  const again = (handling: string | null | undefined, before: string, after: string) =>
    handling === "transcode" && (!before || before === after) ? say("again") : null;
  const join = (...parts: Array<string | null | undefined>) => parts.filter(Boolean).join(" · ");
  const engine = (name: string | null | undefined) =>
    name ? (name === "GPU" ? say("engine.gpu") : name) : say("engine.cpu");
  const { decoder, encoder, subtitles_file: words, address, place } = stream;
  const facts: Array<[string, string]> = [
    ["method", say(`method.${stream.method}`)],
    [
      "video",
      join(
        became(picture(stream.video_file), picture(stream.video_sent)),
        kept(stream.video),
        again(stream.video, picture(stream.video_file), picture(stream.video_sent)),
      ),
    ],
    [
      "audio",
      join(
        language(stream.audio_sent?.language ?? stream.audio_file?.language),
        became(sound(stream.audio_file), sound(stream.audio_sent)),
        kept(stream.audio),
        again(stream.audio, sound(stream.audio_file), sound(stream.audio_sent)),
      ),
    ],
    [
      "subtitles",
      words
        ? join(
            language(words.language),
            words.codec ? codecOf(words.codec) : null,
            stream.subtitles === "burn" ? say("burn") : null,
            stream.subtitles === "transcode" ? say("converted") : null,
          )
        : "",
    ],
    [
      "engine",
      stream.video === "transcode"
        ? join(
            engine(decoder) === engine(encoder)
              ? engine(encoder)
              : say("engine.mixed", { decoder: engine(decoder), encoder: engine(encoder) }),
            stream.speed ? say("engine.speed", { speed: number(stream.speed) }) : null,
            stream.throttled ? say("engine.ahead") : null,
          )
        : "",
    ],
    [
      "bitrate",
      became(
        converted && stream.file_bitrate ? rate(stream.file_bitrate) : "",
        stream.bitrate ? rate(stream.bitrate) : "",
      ),
    ],
    ["bandwidth", stream.bandwidth ? say("reserved", { value: rate(stream.bandwidth) }) : ""],
    ["container", stream.container?.toUpperCase() ?? ""],
    [
      "network",
      stream.network
        ? join(
            say(`network.${stream.network}`),
            stream.secure == null ? null : say(stream.secure ? "secure" : "insecure"),
          )
        : "",
    ],
    ["address", address && stream.network === "portal" ? say("portalAddress", { address }) : (address ?? "")],
    [
      "place",
      place ? [...new Set([place.city, place.region, place.country].filter(Boolean))].join(", ") : "",
    ],
    ["app", join(stream.app, stream.platform)],
  ];
  return facts
    .filter(([, value]) => value)
    .map(([key, value]) => ({ key, label: say(`fact.${key}`), value }));
}

/** How a play is streamed at a glance: direct, or converted — a badge, or a dot and the word in a list. */
function Method({ stream, plain = false }: { stream: Stream; plain?: boolean }) {
  const { say } = useWords();
  return (
    <span className="board-stream__method" data-method={stream.method} data-plain={plain || undefined}>
      {plain ? null : <Icon name={stream.method === "transcode" ? "cpu" : "bolt"} size={13} />}
      {say(`method.${stream.method}`)}
      {plain && stream.video === "transcode" ? ` · ${say(onCard(stream) ? "gpu" : "cpu")}` : null}
    </span>
  );
}

/** At the corner of a play's card: how it is streamed and, under it, in what quality and at what rate. */
export function StreamBadge({ stream }: { stream: Stream }) {
  const { rate, sound } = useWords();
  const resolution = stream.video_sent?.resolution;
  const under = [
    resolution ? sayQuality(resolution) : stream.video_sent ? null : sound(stream.audio_sent),
    stream.bitrate ? rate(stream.bitrate) : null,
  ].filter(Boolean);
  return (
    <span className="board-stream__badge">
      <Method stream={stream} />
      {under.length ? <span className="admin-muted">{under.join(" · ")}</span> : null}
    </span>
  );
}

/** Among a card's actions: an « i » and its arrow, that unfold the streaming's details. */
export function StreamToggle({
  of,
  open,
  controls,
  onToggle,
}: {
  of: string;
  open: boolean;
  controls: string;
  onToggle: () => void;
}) {
  const { say } = useWords();
  return (
    <Button
      variant="ghost"
      className="board-stream__toggle"
      aria-expanded={open}
      aria-controls={open ? controls : undefined}
      onClick={onToggle}
    >
      <Icon name="info" size={16} />
      <Icon name={open ? "chevron-up" : "chevron-down"} size={13} />
      <span className="visually-hidden">
        {say("more")}: {of}
      </span>
    </Button>
  );
}

/** Everything known of how a play is streamed, under its card once unfolded. */
export function StreamDetails({ stream, id }: { stream: Stream; id: string }) {
  const facts = useStreamFacts(stream).filter((fact) => fact.key !== "method");
  return (
    <dl id={id} className="board-stream">
      {facts.map((fact) => (
        <div key={fact.key} data-fact={fact.key}>
          <dt>{fact.label}</dt>
          <dd>{fact.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** On a line of the history: how and in what quality, then from where — the rest once unfolded. */
export function StreamLine({ stream }: { stream: Stream }) {
  const { say, rate, picture, sound } = useWords();
  const what = [
    picture(stream.video_sent) || sound(stream.audio_sent),
    stream.bitrate ? rate(stream.bitrate) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const { address, place, network } = stream;
  const where =
    place?.city ?? place?.country ?? (network && network !== "remote" ? say(`network.${network}`) : null);
  return (
    <span className="board-stream board-stream--line">
      <Method stream={stream} plain />
      <span>{what}</span>
      {address && network !== "portal" ? <span>{address}</span> : null}
      {where ? <span>{where}</span> : null}
    </span>
  );
}
