import type { CSSProperties } from "react";
import type { components } from "../../api/generated/schema";
import { Icon } from "../../design-system/components/Icon";

/** Issue 528: a newsletter's article cover — its letter's brand, title and period over its posters. */
export type CoverArt = components["schemas"]["NewsCoverOut"];

const WALL = 10; // the slots of the poster wall: five columns of two, the posters repeated to fill them

/**
 * Generated article covers (027 T095): articles carry no image, so each one gets a stable gradient derived
 * from its category (or slug) — the theme accents, hue-rotated by a stable amount, so the same category
 * always has the same colors in a given theme.
 * Decorative only: the title is always the accessible name.
 */
export function hueOf(seed: string): number {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + char.charCodeAt(0)) % 360;
  return hash;
}

export function coverStyle(seed: string, hue = hueOf(seed)): CSSProperties {
  return { "--cover-hue": String(hue), "--cover-mix": String(30 + (hue % 50)) } as CSSProperties;
}

/**
 * Issue 338: each channel its colour — the theme's accent turned by a hue of its own, spread by their order
 * (the golden angle: neighbours never look alike), the same on its badge, its cover and its chip.
 */
export function channelHues(channels: readonly { id: string; position?: number }[]): Map<string, number> {
  const ordered = [...channels].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  return new Map(ordered.map((c, index) => [c.id, Math.round((index * 137.508) % 360)]));
}

export function channelStyle(hue: number | undefined): CSSProperties | undefined {
  return hue === undefined ? undefined : ({ "--channel-hue": String(hue) } as CSSProperties);
}

/** Issue 528: a wall of the letter's posters, tilted — each slot falls back to the cover's colours. */
function PosterWall({ pictures }: { pictures: readonly string[] }) {
  const slots = Array.from({ length: WALL }, (_, i) => pictures[i % pictures.length] as string);
  return (
    <span className="news-cover__wall">
      {slots.map((src, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed wall, the same posters repeated
        <span key={i} className="news-cover__poster">
          <img
            src={src}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            onError={(event) => {
              event.currentTarget.hidden = true;
            }}
          />
        </span>
      ))}
    </span>
  );
}

/** Issue 528: no posters — an abstract backdrop, its shapes placed by the seed (the same letter, the same art). */
function Abstract({ seed }: { seed: string }) {
  const h = hueOf(seed);
  return (
    <svg
      className="news-cover__abstract"
      viewBox="0 0 160 90"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
    >
      <circle cx={100 + (h % 50)} cy={10 + (h % 30)} r={42} />
      <circle cx={20 + (h % 40)} cy={80 - (h % 25)} r={30} />
      <g fill="none" strokeWidth="0.6">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <path
            key={i}
            d={`M-10 ${50 + i * 7} C 40 ${20 + i * 7 + (h % 20)}, 110 ${80 + i * 5}, 170 ${30 + i * 8}`}
          />
        ))}
      </g>
    </svg>
  );
}

export function Cover({
  seed,
  label,
  hue,
  size = "md",
  art,
  picture,
}: {
  seed: string;
  label?: string;
  hue?: number | undefined;
  size?: "md" | "lg";
  art?: CoverArt | null | undefined;
  /** issue 548: the article's own first image — its cover, when it is not a newsletter's */
  picture?: string | null | undefined;
}) {
  const pictures = art?.pictures ?? [];
  return (
    <span
      className="news-cover"
      data-size={size}
      data-art={art ? (pictures.length ? "posters" : "abstract") : picture ? "picture" : undefined}
      style={coverStyle(seed, hue)}
      aria-hidden="true"
    >
      {!art && picture ? (
        <img className="news-cover__picture" src={picture} alt="" loading="lazy" decoding="async" />
      ) : art ? (
        <>
          {pictures.length ? <PosterWall pictures={pictures} /> : <Abstract seed={seed} />}
          <span className="news-cover__art">
            {art.brand ? <span className="news-cover__brand">{art.brand}</span> : null}
            <span className="news-cover__title">{art.title}</span>
            {art.period ? <span className="news-cover__period">{art.period}</span> : null}
          </span>
        </>
      ) : (
        <Icon name="newspaper" size={size === "lg" ? 44 : 28} />
      )}
      {label ? (
        <span
          className="news-cover__label"
          data-channel={hue !== undefined || undefined}
          style={channelStyle(hue)}
        >
          {label}
        </span>
      ) : null}
    </span>
  );
}

/** Reading time from the text length (≈ 200 words a minute, at least one). */
export function readingMinutes(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 200));
}
