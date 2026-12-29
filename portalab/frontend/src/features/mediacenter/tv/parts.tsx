import { type ReactNode, useEffect, useRef, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import type { MediaCard } from "../../media/api";
import type { Metadata } from "../../media/detail/Enrichment";
import { type ChartName, useChart } from "../app/charts";
import { CardView, Track } from "../shared";
import { useSpatialNav } from "../spatial";
import { useTvOpen } from "./nav";

/** Issue 672 — what the TV's screens are made of. */

export function lengthOf(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${String(rest).padStart(2, "0")}` : ""}`;
}

/** Pictures taking each other's place behind the screen: the next one loads first, then fades in over the last. */
export function Backdrop({ src, blur = false }: { src: string | null; blur?: boolean }) {
  const [layers, setLayers] = useState<{ src: string; blur: boolean }[]>([]);
  useEffect(() => {
    if (!src) return setLayers([]);
    let live = true;
    const image = new Image();
    image.onload = () => {
      if (live) setLayers((now) => [...now.filter((l) => l.src !== src).slice(-1), { src, blur }]);
    };
    image.src = src;
    return () => {
      live = false;
    };
  }, [src, blur]);
  return (
    <div className="mc-backdrop" aria-hidden="true">
      {layers.map((layer) => (
        <img
          key={layer.src}
          src={layer.src}
          alt=""
          className={layer.blur ? "mc-backdrop__image mc-backdrop__image--blur" : "mc-backdrop__image"}
        />
      ))}
      <span className="mc-backdrop__veil" />
    </div>
  );
}

/** A title in figures: the public's rating, the members', its length, its age rating. */
export function Scores({
  vote,
  votes,
  members,
  reviews,
  minutes,
  age,
}: {
  vote?: number | null | undefined;
  votes?: number | null | undefined;
  members?: number | null | undefined;
  /** how many members rated it, when known */
  reviews?: number | undefined;
  minutes?: number | null | undefined;
  age?: number | null | undefined;
}) {
  const t = useT();
  const format = useFormat();
  const tenth = (value: number) => format.number(Math.round(value * 10) / 10);
  if (!vote && !members && !minutes && (age == null || age < 0)) return null;
  return (
    <ul className="tv-scores">
      {vote ? (
        <li className="tv-score" data-key="vote">
          <Icon name="star" size={20} />
          <span className="mc-sr">{t("media:center.title.vote")}</span>
          <strong>{tenth(vote)}</strong>
          <small>/10{votes ? ` · ${t("media:enriched.votes", { count: votes })}` : ""}</small>
        </li>
      ) : null}
      {members ? (
        <li className="tv-score" data-key="members">
          <Icon name="users" size={20} />
          <span className="mc-sr">{t("media:center.reviews.others")}</span>
          <strong>{tenth(members)}</strong>
          <small>/5{reviews ? ` · ${t("media:center.title.reviewsCount", { count: reviews })}` : ""}</small>
        </li>
      ) : null}
      {minutes ? (
        <li className="tv-score">
          <Icon name="clock" size={20} />
          <strong>{lengthOf(minutes)}</strong>
        </li>
      ) : null}
      {age != null && age >= 0 ? (
        <li className="tv-age">
          <span className="mc-sr">{t("media:age.label", { age })}</span>
          <span aria-hidden="true">{age ? `${age}+` : t("media:center.title.allAges")}</span>
        </li>
      ) : null}
    </ul>
  );
}

/** What it is, in words: its date (or its year), its kind, its seasons and episodes, its genres. */
export function Words({
  card,
  meta,
  genres,
  released,
}: {
  card: Pick<MediaCard, "kind" | "year" | "episode">;
  meta?: Pick<Metadata, "seasons" | "episodes" | "genres"> | null | undefined;
  genres?: string[] | null | undefined;
  released?: string | null | undefined;
}) {
  const t = useT();
  const format = useFormat();
  const date = released ? new Date(released) : null;
  const kinds = meta?.genres.length ? meta.genres : (genres ?? []);
  const words = [
    card.episode ?? null,
    date && !Number.isNaN(date.getTime()) ? format.date(date, "long") : card.year ? String(card.year) : null,
    t(`media:kind.${card.kind}`),
    card.kind === "series" && meta?.seasons ? t("media:enriched.seasons", { count: meta.seasons }) : null,
    card.kind === "series" && meta?.episodes ? t("media:enriched.episodes", { count: meta.episodes }) : null,
    kinds.slice(0, 3).join(", ") || null,
  ].filter((word): word is string => Boolean(word));
  return (
    <p className="mc-facts">
      {words.map((word) => (
        <span key={word}>{word}</span>
      ))}
    </p>
  );
}

/** One part of a page, brought up whole when the remote enters it. */
export function Block({
  title,
  children,
  className,
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={className ? `tv-block ${className}` : "tv-block"}
      data-block
      data-row={title}
      aria-label={title}
    >
      <h2 className="mc-row__title">{title}</h2>
      {children}
    </section>
  );
}

/** A row of the library's titles; nothing when there are too few to make one. */
export function Cards({
  title,
  cards,
  least = 1,
  onFocus,
}: {
  title: string;
  cards: MediaCard[];
  least?: number;
  onFocus?: ((card: MediaCard) => void) | undefined;
}) {
  const open = useTvOpen();
  if (cards.length < least) return null;
  return (
    <Track title={title}>
      {cards.map((card) => (
        <CardView
          key={card.id}
          card={card}
          variant="tv"
          onFocus={onFocus ?? (() => {})}
          onOpen={(c, from) => open(c, from)}
        />
      ))}
    </Track>
  );
}

/** One of « Discover »'s lists: the library's titles only (one plays them, a remote does not ask for them). */
export function ChartCards({
  name,
  kind,
  title,
  onFocus,
}: {
  name: ChartName;
  kind: string;
  title: string;
  onFocus?: (card: MediaCard) => void;
}) {
  const chart = useChart(name, kind);
  const cards = (chart.data ?? []).flatMap((item) => (item.card ? [item.card] : []));
  return <Cards title={title} cards={cards} least={3} onFocus={onFocus} />;
}

/** Something over the page (a text, a video, my rating): the remote stays in it, « back » closes it and gives the
 *  focus back. The page's own navigation is to be off meanwhile. */
export function TvDialog({
  label,
  onClose,
  children,
  wide = false,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  useSpatialNav(panel, { enabled: true, onBack: onClose });
  useEffect(() => {
    const before = document.activeElement;
    const inside = panel.current;
    (
      inside?.querySelector<HTMLElement>("[data-first]") ?? inside?.querySelector<HTMLElement>("[data-nav]")
    )?.focus({ preventScroll: true });
    return () => {
      if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div className="tv-dialog" role="dialog" aria-modal="true" aria-label={label}>
      <button
        type="button"
        tabIndex={-1}
        className="tv-dialog__scrim"
        aria-label={t("media:center.close")}
        onClick={onClose}
      />
      <div ref={panel} className="tv-dialog__panel" data-wide={wide || undefined}>
        {children}
      </div>
    </div>
  );
}

/** A long text read whole: the arrows scroll it, OK or « back » closes it. */
export function TextDialog({ title, text, onClose }: { title: string; text: string; onClose: () => void }) {
  return (
    <TvDialog label={title} onClose={onClose}>
      <h2>{title}</h2>
      <button
        type="button"
        data-nav
        className="tv-text"
        onClick={onClose}
        onKeyDown={(event) => {
          const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
          if (!step) return;
          event.preventDefault();
          event.currentTarget.scrollBy({ top: step * 160, behavior: "smooth" });
        }}
      >
        {text}
      </button>
    </TvDialog>
  );
}
