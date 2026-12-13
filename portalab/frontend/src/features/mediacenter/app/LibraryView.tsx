import { useMemo, useState } from "react";
import { useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type CatalogFilters, type MediaCard, useCatalogPage } from "../../media/api";
import { CardView, useCategories } from "../shared";
import { GENRE_KINDS, useGenreLabel, useGenres } from "./genres";
import { AppTop } from "./home";
import { MediaTabs } from "./mediaTabs";
import { BottomSheet, Chips, Sentinel, useApp } from "./ui";

/**
 * The library in the phone app (issue 548): every title, a grid that goes on as one scrolls, its kind in chips,
 * its order, and a sheet of filters (genre, decade, seen or not, available, for me) that says how many
 * titles they leave before one applies them. The filters live in the address: back finds them again.
 */
const DECADES = ["2020", "2010", "2000", "1990", "1980", "older"] as const;
type Seen = "" | "unseen" | "started" | "finished";
type Sort = "added" | "title" | "year";

export interface Draft {
  genre: string;
  decade: string;
  seen: Seen;
  availability: "" | "available" | "unavailable";
  mine: boolean;
}

export function toFilters(kind: string, sort: Sort, d: Draft): CatalogFilters {
  const f: CatalogFilters = { sort };
  if (kind) f.kind = kind;
  if (d.genre) f.genre = d.genre;
  if (d.decade === "older") f.year_to = 1979;
  else if (d.decade) {
    f.year_from = Number(d.decade);
    f.year_to = Number(d.decade) + 9;
  }
  if (d.seen) f.seen = d.seen;
  if (d.availability) f.availability = d.availability;
  if (d.mine) f.age = "mine";
  return f;
}

export function LibraryView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const categories = useCategories();
  const format = useFormat();
  const genreLabel = useGenreLabel();
  const { open, peek } = useApp();
  const [params, setParams] = useSearchParams();
  const kind = params.get("kind") ?? "";
  const sort = (params.get("sort") as Sort | null) ?? "added";
  const applied: Draft = {
    genre: params.get("genre") ?? "",
    decade: params.get("decade") ?? "",
    seen: (params.get("seen") as Seen | null) ?? "",
    availability: (params.get("availability") as Draft["availability"] | null) ?? "",
    mine: params.get("mine") === "1",
  };
  const [sheet, setSheet] = useState(false);
  const filters = toFilters(kind, sort, applied);
  const page = useCatalogPage(filters);
  const items = useMemo(() => (page.data?.pages.flatMap((p) => p.items) ?? []) as MediaCard[], [page.data]);
  const total = page.data?.pages[0]?.total;
  const count = [applied.genre, applied.decade, applied.seen, applied.availability, applied.mine].filter(
    Boolean,
  ).length;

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
          <Chips
            label={t("media:center.sections")}
            value={kind || "home"}
            onChange={(value) => set({ kind: value === "home" ? "" : value })}
            options={categories.map((c) => ({
              value: c.key,
              label: c.key === "home" ? t("media:center.chip.all") : t(`media:center.tab.${c.key}`),
            }))}
          />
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
          <label className="mc-select">
            <span className="mc-sr">{t("media:center.library.sort")}</span>
            <Icon name="lines" size={16} />
            <select
              value={sort}
              onChange={(event) => set({ sort: event.target.value === "added" ? "" : event.target.value })}
            >
              <option value="added">{t("media:center.library.sortAdded")}</option>
              <option value="title">{t("media:center.library.sortTitle")}</option>
              <option value="year">{t("media:center.library.sortYear")}</option>
            </select>
          </label>
        </div>
        {count ? (
          <div className="mc-active-filters">
            {applied.genre ? (
              <ActiveFilter label={genreLabel(applied.genre)} onClear={() => set({ genre: "" })} />
            ) : null}
            {applied.decade ? (
              <ActiveFilter
                label={t(`media:center.filters.decade.${applied.decade}`)}
                onClear={() => set({ decade: "" })}
              />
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
          applied={applied}
          onClose={() => setSheet(false)}
          onApply={(d) => {
            set({
              genre: d.genre,
              decade: d.decade,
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
  applied,
  onClose,
  onApply,
  format,
}: {
  kind: string;
  sort: Sort;
  applied: Draft;
  onClose: () => void;
  onApply: (draft: Draft) => void;
  format: (n: number) => string;
}) {
  const t = useT();
  const [draft, setDraft] = useState<Draft>(applied);
  const genreLabel = useGenreLabel();
  const ranked = useGenres(GENRE_KINDS.includes(kind) ? kind : undefined).data ?? [];
  // how many titles these filters leave, before applying them
  const preview = useCatalogPage(toFilters(kind, sort, draft));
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
          <button
            type="button"
            className="mc-button"
            onClick={() => setDraft({ genre: "", decade: "", seen: "", availability: "", mine: false })}
          >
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
      <section className="mc-filter">
        <h3>{t("media:center.filters.decades")}</h3>
        <Chips
          wrap
          label={t("media:center.filters.decades")}
          value={draft.decade}
          onChange={(decade) => patch({ decade: decade === draft.decade ? "" : decade })}
          options={DECADES.map((d) => ({ value: d, label: t(`media:center.filters.decade.${d}`) }))}
        />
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
