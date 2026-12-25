import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";

/**
 * Issue 666: how much of a series is here — the episodes missing, those to come and their dates — as its journey
 * tells it. Shared by the portal's title page, the phone app and the TV.
 */
export interface EpisodeDue {
  season: number;
  episode: number;
  title: string | null;
  /** when it airs; ``null``: no date announced yet */
  at: string | null;
}
export interface SeriesEpisodes {
  here: number;
  total: number;
  partial: boolean;
  missing_count: number;
  missing: EpisodeDue[];
  coming: EpisodeDue[];
}
interface Known {
  id: string;
  kind: string;
  position?: number | null;
}

/** The seasons to offer: the library's, then those it has nothing of yet but which are missing or to come. */
export function seasonsOf<C extends Known>(
  children: C[],
  told: SeriesEpisodes | null | undefined,
): Array<{ id: string | null; position: number | null; title?: string; child?: C }> {
  const seasons = children.filter((c) => c.kind === "season");
  const known = new Set(seasons.map((s) => s.position));
  const more = new Set([...(told?.missing ?? []), ...(told?.coming ?? [])].map((e) => e.season));
  return [
    ...seasons.map((child) => ({ id: child.id, position: child.position ?? null, child })),
    ...[...more]
      .filter((n) => !known.has(n))
      .sort((a, b) => a - b)
      .map((position) => ({ id: null, position })),
  ];
}

/** A season's episodes in order: the library's, and between them those missing or to come. */
export function episodesOf<C extends Known>(
  children: C[],
  told: SeriesEpisodes | null | undefined,
  season: number | null | undefined,
): Array<{ key: string; child?: C; due?: EpisodeDue }> {
  const due = new Map(
    [...(told?.missing ?? []), ...(told?.coming ?? [])]
      .filter((e) => e.season === season)
      .map((e) => [e.episode, e] as const),
  );
  const rows: Array<{ key: string; child?: C; due?: EpisodeDue; at: number }> = children
    .filter((c) => c.kind === "episode")
    .map((child) => {
      const at = child.position ?? Number.POSITIVE_INFINITY;
      const found = due.get(at);
      due.delete(at);
      return { key: child.id, child, at, ...(found ? { due: found } : {}) };
    });
  if (due.size) {
    rows.push(
      ...[...due.values()].map((e) => ({ key: `due-${e.season}-${e.episode}`, due: e, at: e.episode })),
    );
    rows.sort((a, b) => (a.at === b.at ? 0 : a.at - b.at));
  }
  return rows;
}

/** The words for it: a series' own line (« 2/8 episodes · next on Jan 1 »), an episode's name and date. */
export function useEpisodeWords() {
  const t = useT();
  const format = useFormat();
  return {
    /** what the header says of a series here — nothing when it is whole and nothing more is announced */
    line: (told: SeriesEpisodes | null | undefined): string | null => {
      if (!told) return null;
      const next = told.coming.find((e) => e.at);
      const date = next?.at ? format.near(next.at) : "";
      if (told.partial)
        return [
          t("media:journey.compact.count", { here: told.here, total: told.total }),
          next ? t("media:journey.compact.next", { date }) : null,
        ]
          .filter(Boolean)
          .join(" · ");
      return next ? t("media:journey.compact.season", { n: next.season, date }) : null;
    },
    name: (due: EpisodeDue): string =>
      `${due.episode}. ${due.title ?? t("media:center.title.episode", { n: due.episode })}`,
    /** « Airs on … », « Aired on … · not here yet », or no date yet */
    when: (due: EpisodeDue): string =>
      !due.at
        ? t("media:center.title.noDate")
        : t(Date.parse(due.at) > Date.now() ? "media:center.title.airs" : "media:center.title.aired", {
            date: format.date(due.at, "medium"),
          }),
  };
}
