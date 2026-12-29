import { useMemo, useRef } from "react";
import { useSearchParams } from "react-router";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import { type CatalogFilters, type MediaCard, useCatalogPage } from "../../media/api";
import { useGenreLabel, useGenres } from "../app/genres";
import { Sentinel } from "../app/ui";
import { CardView } from "../shared";
import { useSpatialNav } from "../spatial";
import { useTvKinds } from "./kinds";
import { useReveal, useTvBack, useTvOpen, useTvPlace } from "./nav";

const SORTS = [
  { value: "added", label: "sortAdded" },
  { value: "year", label: "sortYear" },
  { value: "title", label: "sortTitle" },
] as const;
const GENRES = 18;
const NEAR_END = 14; // titles left when the next page is asked for: the remote never waits at the end

/** Issue 672 — ``/tv/library``: every title, by kind, order and genre; the grid goes on as the remote goes down. */
export function TvLibrary() {
  const t = useT();
  const open = useTvOpen();
  const genreLabel = useGenreLabel();
  const root = useRef<HTMLDivElement>(null);
  const [params, setParams] = useSearchParams();
  const kinds = useTvKinds();
  const asked = params.get("kind") ?? "";
  const kind = kinds.kinds.includes(asked) ? asked : "";
  const sort = SORTS.find((s) => s.value === params.get("sort"))?.value ?? "added";
  const genre = params.get("genre") ?? "";
  const filters: CatalogFilters = { sort };
  const of = kind || kinds.asked;
  if (of) filters.kind = of;
  if (genre) filters.genre = genre;
  const catalog = useCatalogPage(filters);
  const genres = (useGenres(kind || undefined).data ?? []).slice(0, GENRES);
  const cards = useMemo(
    () => (catalog.data?.pages ?? []).flatMap((page) => page.items as MediaCard[]),
    [catalog.data],
  );
  const reveal = useReveal(root, 0.12);
  useSpatialNav(root, { enabled: true, onBack: useTvBack(), reveal });
  useTvPlace(root, ".tv-grid [data-nav]", reveal);
  const set = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch))
      if (value) next.set(key, value);
      else next.delete(key);
    setParams(next, { replace: true });
  };
  const more = () => {
    if (catalog.hasNextPage && !catalog.isFetchingNextPage) void catalog.fetchNextPage();
  };
  const chips = (label: string, options: { value: string; label: string }[], value: string, key: string) => (
    <fieldset className="tv-chips" data-track data-block="head" data-row={key}>
      <legend className="mc-sr">{label}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-nav
          data-id={option.value || "all"}
          className="mc-chip"
          aria-pressed={option.value === value}
          onClick={() => set(key === "kind" ? { kind: option.value, genre: "" } : { [key]: option.value })}
        >
          {option.label}
        </button>
      ))}
    </fieldset>
  );
  const everything = { value: "", label: t("media:center.chip.all") };
  return (
    <div ref={root} className="mc tv-page tv-library" data-variant="tv">
      <h1 className="tv-page__title">
        {kind ? t(`media:center.tab.${kind}`) : t("media:center.row.library")}
        {genre ? <span> · {genreLabel(genre)}</span> : null}
      </h1>
      {chips(
        t("media:center.sections"),
        [everything, ...kinds.kinds.map((k) => ({ value: k, label: t(`media:center.tab.${k}`) }))],
        kind,
        "kind",
      )}
      {chips(
        t("media:center.library.sort"),
        SORTS.map((s) => ({ value: s.value, label: t(`media:center.library.${s.label}`) })),
        sort,
        "sort",
      )}
      {genres.length
        ? chips(
            t("media:enriched.genres"),
            [everything, ...genres.map((g) => ({ value: g.key, label: genreLabel(g.key) }))],
            genre,
            "genre",
          )
        : null}
      {catalog.isError ? <FunctionalState state="unavailable" onRetry={() => catalog.refetch()} /> : null}
      <section className="tv-grid" data-block data-row="grid" aria-busy={catalog.isPending || undefined}>
        {cards.map((card, index) => (
          <CardView
            key={card.id}
            card={card}
            variant="tv"
            onFocus={() => {
              if (index > cards.length - NEAR_END) more();
            }}
            onOpen={(c, from) => open(c, from)}
          />
        ))}
      </section>
      {!catalog.isPending && !catalog.isError && !cards.length ? (
        <p className="mc-muted">{t("media:center.person.none")}</p>
      ) : null}
      <Sentinel enabled={Boolean(catalog.hasNextPage) && !catalog.isFetchingNextPage} onVisible={more} />
    </div>
  );
}
