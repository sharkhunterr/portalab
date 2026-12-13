import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../../media/api";
import { iconOf } from "../shared";
import { hueOf } from "./ui";
import "./genres.css";

/**
 * Issue 620: « Discover »'s genres — one vocabulary over every kind (« Comédie », « Comedy » and « Humour » one
 * genre; a game's platform none), each a tile: its colour, its name, how many titles of which kinds, and a fan of
 * its best known posters, a kind after the other. A tile opens the library on that genre.
 */

export interface Genre {
  key: string;
  count: number;
  kinds: Record<string, number>;
  shown: { id: string; kind: string; title: string; image_id: string }[];
}

export const GENRE_KINDS = ["movie", "series", "book", "audiobook", "game"];

/** The library's genres (of one kind), the most telling first — the server keeps them ten minutes. */
export function useGenres(kind?: string | undefined) {
  return useQuery({
    queryKey: ["media", "genres", kind ?? "all"],
    staleTime: 10 * 60_000,
    queryFn: async () =>
      ((
        await api.GET("/api/v1/media/genres", {
          params: { query: kind ? { kind: kind as "movie" } : {} },
        })
      ).data?.items ?? []) as Genre[],
  });
}

// a genre's colour: what it is (horror dark red, comedy sunny, science fiction cyan…) — else from its name
const HUE: Record<string, number> = {
  action: 25,
  adventure: 140,
  comedy: 85,
  drama: 255,
  thriller: 290,
  crime: 230,
  mystery: 305,
  horror: 15,
  scifi: 205,
  fantasy: 315,
  animation: 60,
  family: 50,
  romance: 350,
  history: 70,
  war: 110,
  biography: 40,
  documentary: 160,
  music: 330,
  western: 45,
  comics: 75,
  manga: 0,
  sport: 150,
  platform: 120,
  shooter: 30,
  fighting: 10,
  racing: 180,
  puzzle: 270,
  rpg: 285,
  strategy: 195,
  simulation: 175,
  arcade: 320,
};
const hue = (key: string) => HUE[key] ?? hueOf(key);

/** A genre's name as the member reads it — one of the genres, else the library's own word. */
export function useGenreLabel() {
  const t = useT();
  return (genre: string) => (genre in HUE ? t(`media:center.discover.genre.${genre}`) : genre);
}

export const isGenreKey = (genre: string) => genre in HUE;

/** The genres as tiles, the first ``first`` of them and the others on demand. */
export function GenreTiles({ kind, first = 10 }: { kind?: string | undefined; first?: number }) {
  const t = useT();
  const genres = useGenres(kind);
  const [all, setAll] = useState(false);
  const items = genres.data ?? [];
  if (genres.isPending)
    return (
      <div className="mc-gtiles" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
          <span key={i} className="mc-gtile mc-gtile--ghost" />
        ))}
      </div>
    );
  if (!items.length) return null;
  const shown = all ? items : items.slice(0, first);
  return (
    <>
      <ul className="mc-gtiles">
        {shown.map((genre) => (
          <li key={genre.key}>
            <GenreTile genre={genre} kind={kind} />
          </li>
        ))}
      </ul>
      {items.length > first ? (
        <button
          type="button"
          className="mc-gtiles__more mc-link"
          aria-expanded={all}
          onClick={() => setAll((open) => !open)}
        >
          {all
            ? t("media:center.discover.genresFewer")
            : t("media:center.discover.genresAll", { count: items.length })}
          <Icon name={all ? "chevron-up" : "chevron-down"} size={16} />
        </button>
      ) : null}
    </>
  );
}

function GenreTile({ genre, kind }: { genre: Genre; kind?: string | undefined }) {
  const t = useT();
  const navigate = useNavigate();
  const name = t(`media:center.discover.genre.${genre.key}`);
  const count = t("media:center.discover.genreCount", { count: genre.count });
  const kinds = Object.keys(genre.kinds).slice(0, 4);
  const posters = genre.shown.slice(0, 3);
  const query = new URLSearchParams({ genre: genre.key });
  if (kind) query.set("kind", kind);
  return (
    <button
      type="button"
      className="mc-gtile"
      data-posters={posters.length}
      style={{ "--g-hue": hue(genre.key) } as CSSProperties}
      aria-label={`${name}, ${count}`}
      onClick={() => navigate(`/app/library?${query}`, { viewTransition: true })}
    >
      <span className="mc-gtile__fan" aria-hidden="true">
        {posters.map((poster, index) => (
          <img
            key={poster.id}
            className="mc-gtile__poster"
            style={{ "--i": index } as CSSProperties}
            src={imageUrl(poster.image_id) ?? undefined}
            alt=""
            loading="lazy"
            decoding="async"
            data-kind={poster.kind}
          />
        ))}
      </span>
      <span className="mc-gtile__text" aria-hidden="true">
        <span className="mc-gtile__name">{name}</span>
        <span className="mc-gtile__meta">
          <span>{count}</span>
          <span className="mc-gtile__kinds">
            {kinds.map((k) => (
              <Icon key={k} name={iconOf(k)} size={12} />
            ))}
          </span>
        </span>
      </span>
    </button>
  );
}
