import { useEffect, useMemo, useState } from "react";
import { useLocation, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type CatalogFilters, type MediaCard, useCatalogFacets, useCatalogPage } from "../../media/api";
import { CardView } from "../shared";
import { GENRE_KINDS, useGenreLabel, useGenres } from "./genres";
import { AppTop } from "./home";
import { KindFilters, useTicked } from "./kindFilters";
import { MediaTabs } from "./mediaTabs";
import { BottomSheet, Chips, Sentinel, useApp } from "./ui";

/**
 * The library in the phone app (issue 548): every title, a grid that goes on as one scrolls, its kind in chips,
 * its order, and a sheet of filters (genre, a games' platform, a span of years, seen or not, available, for
 * me) that says how many titles they leave before one applies them. The filters live in the address: back
 * finds them again.
 */
type Seen = "" | "unseen" | "started" | "finished";
type Sort = "random" | "added" | "title" | "year";

/**
 * Issue 659: the library shuffled by default — each visit its own order (the seed comes from the history
 * entry: back to the library finds the same order and the same place, coming again shuffles anew).
 */
export function seedOf(key: string): number {
  let hash = 0;
  for (const char of key) hash = (Math.imul(hash, 31) + (char.codePointAt(0) ?? 0)) | 0;
  return Math.abs(hash) % 2_147_483_647;
}

export interface Draft {
  genre: string;
  /** games only: the console or computer (the library's own word) */
  platform: string;
  /** a span of years, either end open; the same year twice is that year */
  from: string;
  to: string;
  seen: Seen;
  availability: "" | "available" | "unavailable";
  mine: boolean;
}

export const EMPTY: Draft = {
  genre: "",
  platform: "",
  from: "",
  to: "",
  seen: "",
  availability: "",
  mine: false,
};

/** The span as the member set it, its ends put in order (« 2005 → 1990 » is 1990–2005). */
export function span(d: Pick<Draft, "from" | "to">): { from?: number; to?: number } {
  const ends = [d.from, d.to].map((v) => (/^\d{4}$/.test(v) ? Number(v) : undefined));
  const [a, b] = ends;
  if (a !== undefined && b !== undefined && a > b) return { from: b, to: a };
  return { ...(a !== undefined ? { from: a } : {}), ...(b !== undefined ? { to: b } : {}) };
}

export function toFilters(kind: string, sort: Sort, d: Draft, seed = 0): CatalogFilters {
  const f: CatalogFilters = { sort };
  if (sort === "random") f.seed = seed;
  if (kind) f.kind = kind;
  if (d.genre) f.genre = d.genre;
  if (kind === "game" && d.platform) f.platform = d.platform;
  const years = span(d);
  if (years.from !== undefined) f.year_from = years.from;
  if (years.to !== undefined) f.year_to = years.to;
  if (d.seen) f.seen = d.seen;
  if (d.availability) f.availability = d.availability;
  if (d.mine) f.age = "mine";
  return f;
}

export function LibraryView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const genreLabel = useGenreLabel();
  const { open, peek } = useApp();
  const [params, setParams] = useSearchParams();
  const seed = seedOf(useLocation().key);
  // issue 659: the kinds ticked above, as on every page of the media tab — a link asking for some kinds
  // (« See all » of a row of films) ticks them
  const { whole, kind: ticked, pick } = useTicked();
  const linked = params.get("kind");
  useEffect(() => {
    if (linked === null) return;
    if (linked) pick(linked.split(","));
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete("kind");
        return next;
      },
      { replace: true },
    );
  }, [linked, pick, setParams]);
  const kind = linked ?? (whole ? "" : (ticked ?? ""));
  const sort = (params.get("sort") as Sort | null) ?? "random";
  const applied: Draft = {
    genre: params.get("genre") ?? "",
    platform: kind === "game" ? (params.get("platform") ?? "") : "",
    from: params.get("from") ?? "",
    to: params.get("to") ?? "",
    seen: (params.get("seen") as Seen | null) ?? "",
    availability: (params.get("availability") as Draft["availability"] | null) ?? "",
    mine: params.get("mine") === "1",
  };
  const [sheet, setSheet] = useState(false);
  const filters = toFilters(kind, sort, applied, seed);
  const page = useCatalogPage(filters);
  const items = useMemo(() => (page.data?.pages.flatMap((p) => p.items) ?? []) as MediaCard[], [page.data]);
  const total = page.data?.pages[0]?.total;
  const years = span(applied);
  const yearsLabel =
    years.from !== undefined && years.to !== undefined
      ? years.from === years.to
        ? String(years.from)
        : t("media:center.filters.years.range", { from: years.from, to: years.to })
      : years.from !== undefined
        ? t("media:center.filters.years.since", { from: years.from })
        : years.to !== undefined
          ? t("media:center.filters.years.until", { to: years.to })
          : "";
  const count = [
    applied.genre,
    applied.platform,
    yearsLabel,
    applied.seen,
    applied.availability,
    applied.mine,
  ].filter(Boolean).length;

  const set = (changes: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(changes)) {
          if (value) next.set(key, value);
          else next.delete(key);
        }
        return next;
      },
      { replace: true },
    );

  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.media")}>
        <MediaTabs />
        <div className="mc-library__bar">
          <KindFilters />
          <button
            type="button"
            className="mc-filter-button"
            aria-label={t("media:center.filters.open")}
            onClick={() => setSheet(true)}
          >
            <Icon name="sliders" size={18} />
            {count ? <span className="mc-filter-button__count">{count}</span> : null}
          </button>
        </div>
      </AppTop>
      <main className="mc-library">
        <div className="mc-library__head">
          <span className="mc-muted">
            {total !== undefined && total !== null ? t("media:center.library.count", { count: total }) : " "}
          </span>
          <span className="mc-library__order">
            <label className="mc-select">
              <span className="mc-sr">{t("media:center.library.sort")}</span>
              <Icon name="lines" size={16} />
              <select
                value={sort}
                onChange={(event) => set({ sort: event.target.value === "random" ? "" : event.target.value })}
              >
                <option value="random">{t("media:center.library.sortRandom")}</option>
                <option value="added">{t("media:center.library.sortAdded")}</option>
                <option value="title">{t("media:center.library.sortTitle")}</option>
                <option value="year">{t("media:center.library.sortYear")}</option>
              </select>
            </label>
            {sort === "random" ? (
              <button
                type="button"
                className="mc-select mc-library__shuffle"
                aria-label={t("media:center.library.shuffle")}
                title={t("media:center.library.shuffle")}
                // a new history entry, so a new seed: another order (back is not one step per shuffle)
                onClick={() => setParams((current) => new URLSearchParams(current), { replace: true })}
              >
                <Icon name="shuffle" size={16} />
              </button>
            ) : null}
          </span>
        </div>
        {count ? (
          <div className="mc-active-filters">
            {applied.genre ? (
              <ActiveFilter label={genreLabel(applied.genre)} onClear={() => set({ genre: "" })} />
            ) : null}
            {applied.platform ? (
              <ActiveFilter label={applied.platform} onClear={() => set({ platform: "" })} />
            ) : null}
            {yearsLabel ? (
              <ActiveFilter label={yearsLabel} onClear={() => set({ from: "", to: "" })} />
            ) : null}
            {applied.seen ? (
              <ActiveFilter
                label={t(`media:center.filters.seen.${applied.seen}`)}
                onClear={() => set({ seen: "" })}
              />
            ) : null}
            {applied.availability ? (
              <ActiveFilter
                label={t(`media:center.filters.availability.${applied.availability}`)}
                onClear={() => set({ availability: "" })}
              />
            ) : null}
            {applied.mine ? (
              <ActiveFilter label={t("media:center.filters.mine")} onClear={() => set({ mine: "" })} />
            ) : null}
          </div>
        ) : null}
        {page.isPending ? (
          <div className="mc-grid" aria-busy="true">
            {Array.from({ length: 12 }, (_, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
              <span key={i} className="mc-card mc-card--ghost" />
            ))}
          </div>
        ) : items.length ? (
          <div className="mc-grid">
            {items.map((card) => (
              <CardView
                key={card.id}
                card={card}
                variant="app"
                onFocus={() => {}}
                onOpen={(c, el) => open(c, el)}
                onPeek={(c) => peek(c)}
              />
            ))}
          </div>
        ) : (
          <div className="mc-empty">
            <Icon name="search" size={30} />
            <p>{t("media:center.library.empty")}</p>
          </div>
        )}
        <Sentinel enabled={Boolean(page.hasNextPage)} onVisible={() => void page.fetchNextPage()} />
        {page.isFetchingNextPage ? <p className="mc-muted mc-center">…</p> : null}
      </main>
      {sheet ? (
        <FilterSheet
          kind={kind}
          sort={sort}
          seed={seed}
          applied={applied}
          onClose={() => setSheet(false)}
          onApply={(d) => {
            set({
              genre: d.genre,
              platform: d.platform,
              from: d.from,
              to: d.to,
              seen: d.seen,
              availability: d.availability,
              mine: d.mine ? "1" : "",
            });
            setSheet(false);
          }}
          format={format.number}
        />
      ) : null}
    </>
  );
}

function ActiveFilter({ label, onClear }: { label: string; onClear: () => void }) {
  const t = useT();
  return (
    <button
      type="button"
      className="mc-chip mc-chip--active"
      onClick={onClear}
      aria-label={t("media:center.filters.clear", { label })}
    >
      {label}
      <Icon name="close" size={14} />
    </button>
  );
}

function FilterSheet({
  kind,
  sort,
  seed,
  applied,
  onClose,
  onApply,
  format,
}: {
  kind: string;
  sort: Sort;
  seed: number;
  applied: Draft;
  onClose: () => void;
  onApply: (draft: Draft) => void;
  format: (n: number) => string;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(applied);
  const genreLabel = useGenreLabel();
  const ranked = useGenres(GENRE_KINDS.includes(kind) ? kind : undefined).data ?? [];
  // the years the library spans for this kind, and a game's platforms, the most common first
  const facets = useCatalogFacets(kind && !kind.includes(",") ? kind : undefined).data;
  const platforms = kind === "game" ? [...(facets?.platforms ?? [])] : [];
  if (draft.platform && !platforms.includes(draft.platform)) platforms.unshift(draft.platform);
  const now = new Date().getFullYear();
  const high = Math.min(facets?.years?.max ?? now, now + 1);
  const low = Math.max(Math.min(facets?.years?.min ?? 1950, high), 1870);
  const years = Array.from({ length: high - low + 1 }, (_, i) => String(high - i));
  // how many titles these filters leave, before applying them
  const preview = useCatalogPage(toFilters(kind, sort, draft, seed));
  const left = preview.data?.pages[0]?.total;
  // 620: « Discover »'s genres (« Comédie », « Comedy », « Humour » one), the library's own word kept if chosen
  const genres = ranked.map((g) => g.key);
  if (draft.genre && !genres.includes(draft.genre)) genres.unshift(draft.genre);
  const patch = (changes: Partial<Draft>) => setDraft((d) => ({ ...d, ...changes }));
  return (
    <BottomSheet
      label={t("media:center.filters.title")}
      title={t("media:center.filters.title")}
      onClose={onClose}
      footer={
        <div className="mc-bsheet__buttons">
          <button type="button" className="mc-button" onClick={() => setDraft(EMPTY)}>
            {t("media:center.filters.reset")}
          </button>
          <button type="button" className="mc-button mc-button--primary" onClick={() => onApply(draft)}>
            {left !== undefined && left !== null
              ? t("media:center.filters.show", { count: left, formatted: format(left) })
              : t("media:center.filters.apply")}
          </button>
        </div>
      }
    >
      {genres.length ? (
        <section className="mc-filter">
          <h3>{t("media:center.filters.genre")}</h3>
          <Chips
            wrap
            label={t("media:center.filters.genre")}
            value={draft.genre}
            onChange={(genre) => patch({ genre: genre === draft.genre ? "" : genre })}
            options={genres.slice(0, 32).map((g) => ({ value: g, label: genreLabel(g) }))}
          />
        </section>
      ) : null}
      {platforms.length ? (
        <section className="mc-filter">
          <h3>{t("media:center.filters.platform")}</h3>
          <Chips
            wrap
            label={t("media:center.filters.platform")}
            value={draft.platform}
            onChange={(platform) => patch({ platform: platform === draft.platform ? "" : platform })}
            options={platforms.slice(0, 32).map((p) => ({ value: p, label: p }))}
          />
        </section>
      ) : null}
      <section className="mc-filter">
        <h3 id="mc-years-title">{t("media:center.filters.years.title")}</h3>
        <fieldset className="mc-years" aria-labelledby="mc-years-title">
          {(["from", "to"] as const).map((end) => (
            <label key={end} className="mc-years__end">
              <span>{t(`media:center.filters.years.${end}`)}</span>
              <select value={draft[end]} onChange={(event) => patch({ [end]: event.target.value })}>
                <option value="">{t("media:center.filters.years.any")}</option>
                {[...(draft[end] && !years.includes(draft[end]) ? [draft[end]] : []), ...years].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <Icon name="chevron-down" size={16} />
            </label>
          ))}
        </fieldset>
        <p className="mc-years__hint">{t("media:center.filters.years.hint")}</p>
      </section>
      <section className="mc-filter">
        <h3>{t("media:center.filters.seenTitle")}</h3>
        <Chips<Seen>
          wrap
          label={t("media:center.filters.seenTitle")}
          value={draft.seen}
          onChange={(seen) => patch({ seen })}
          options={(["", "unseen", "started", "finished"] as Seen[]).map((s) => ({
            value: s,
            label: s ? t(`media:center.filters.seen.${s}`) : t("media:center.chip.all"),
          }))}
        />
      </section>
      <section className="mc-filter">
        <h3>{t("media:center.filters.availabilityTitle")}</h3>
        <Chips<Draft["availability"]>
          wrap
          label={t("media:center.filters.availabilityTitle")}
          value={draft.availability}
          onChange={(availability) => patch({ availability })}
          options={(["", "available", "unavailable"] as Draft["availability"][]).map((a) => ({
            value: a,
            label: a ? t(`media:center.filters.availability.${a}`) : t("media:center.chip.all"),
          }))}
        />
      </section>
      <label className="mc-switch">
        <span>
          <strong>{t("media:center.filters.mine")}</strong>
          <small>{t("media:center.filters.mineHint")}</small>
        </span>
        <input
          type="checkbox"
          checked={draft.mine}
          onChange={(event) => patch({ mine: event.target.checked })}
        />
      </label>
    </BottomSheet>
  );
}
