import { useQuery } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../api/client";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { useSite } from "../../shell/site/site";
import { imageUrl, type MediaCard, type ShelfName, useCatalogPage, useShelf } from "../media/api";
import { type Metadata, metadataImage, normalize } from "../media/detail/Enrichment";
import { openBook, toggle, useListen } from "../media/listen/store";
import { useSpatialNav } from "./spatial";
import "./mediacenter.css";

/**
 * POC « Media Center »: the library as a living room screen (``tv``: a remote's arrows and OK, a banner that
 * follows the title in focus) or as a phone app (``app``: a swiped banner, rows under the thumb, tabs at the
 * bottom). Both read the same shelves; a title opens a sheet whose first button plays it the way its kind
 * calls for (watch, listen, read, play).
 */
type Variant = "tv" | "app";
type Category = "home" | "movie" | "series" | "audiobook" | "book" | "game";
interface Row {
  key: string;
  shelf?: ShelfName;
  kind?: string;
  catalog?: string;
}

const CATEGORIES: { key: Category; icon: string }[] = [
  { key: "home", icon: "home" },
  { key: "movie", icon: "film" },
  { key: "series", icon: "tv" },
  { key: "audiobook", icon: "headphones" },
  { key: "book", icon: "book-open" },
  { key: "game", icon: "gamepad" },
];
const kindRows = (kind: string): Row[] => [
  { key: "new", shelf: "new", kind },
  { key: "released", shelf: "released", kind },
  { key: "library", catalog: kind },
];
const ROWS: Record<Category, Row[]> = {
  home: [
    { key: "continue", shelf: "continue" },
    { key: "new", shelf: "new" },
    { key: "movies", shelf: "new", kind: "movie" },
    { key: "series", shelf: "new", kind: "series" },
    { key: "audiobooks", shelf: "new", kind: "audiobook" },
    { key: "games", shelf: "new", kind: "game" },
    { key: "books", shelf: "new", kind: "book" },
    { key: "recommended", shelf: "recommended" },
  ],
  movie: kindRows("movie"),
  series: kindRows("series"),
  audiobook: kindRows("audiobook"),
  book: kindRows("book"),
  game: kindRows("game"),
};
const READ = new Set(["book", "comic", "manga", "magazine"]);

export default function MediaCenter({ variant }: { variant: Variant }) {
  const t = useT();
  const navigate = useNavigate();
  const site = useSite();
  const root = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<Category>("home");
  const [focused, setFocused] = useState<MediaCard | null>(null);
  const [open, setOpen] = useState<MediaCard | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const tv = variant === "tv";

  const close = useCallback(() => {
    setOpen(null);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }, []);
  const back = useCallback(() => {
    if (open) close();
    else if (category !== "home") setCategory("home");
    else navigate("/");
  }, [open, close, category, navigate]);
  // TV: the banner stays, the rows slide under it — the row in focus comes up first, its title centred
  const rows = useRef<HTMLElement>(null);
  const reveal = useCallback((element: HTMLElement) => {
    const track = element.closest<HTMLElement>(".mc-row__track");
    if (track)
      track.scrollTo({
        left: element.offsetLeft - (track.clientWidth - element.offsetWidth) / 2,
        behavior: "smooth",
      });
    const row = element.closest<HTMLElement>(".mc-row");
    rows.current?.scrollTo({ top: row ? row.offsetTop : 0, behavior: "smooth" });
  }, []);
  useSpatialNav(root, { enabled: tv && !open, onBack: back, reveal });

  // the TV starts on the first title, as a remote expects (again on each section)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section focuses its first title
  useEffect(() => {
    if (!tv) return;
    const timer = window.setInterval(() => {
      const scope = root.current;
      if (!scope || (document.activeElement && scope.contains(document.activeElement))) {
        window.clearInterval(timer);
        return;
      }
      const first = scope.querySelector<HTMLElement>("button.mc-card");
      if (first) {
        first.focus({ preventScroll: true });
        window.clearInterval(timer);
      }
    }, 150);
    return () => window.clearInterval(timer);
  }, [tv, category]);

  const choose = (card: MediaCard, from: HTMLElement) => {
    opener.current = from;
    setOpen(card);
  };

  return (
    <div ref={root} className="mc" data-variant={variant}>
      {tv ? <Backdrop card={focused} /> : null}
      <header className="mc-top">
        <span className="mc-brand">
          {site.logo ? <img src={site.logo} alt="" /> : <Icon name="sparkles" size={22} />}
          <span>{site.name}</span>
        </span>
        {tv ? (
          <nav className="mc-tabs" aria-label={t("media:center.sections")}>
            {CATEGORIES.map((c) => (
              <button
                key={c.key}
                type="button"
                data-nav
                className="mc-tab"
                aria-current={c.key === category ? "page" : undefined}
                onClick={() => setCategory(c.key)}
                onFocus={() => setCategory(c.key)}
              >
                <Icon name={c.icon} size={18} />
                {t(`media:center.tab.${c.key}`)}
              </button>
            ))}
          </nav>
        ) : null}
        <span className="mc-top__end">
          <Listening />
          {tv ? <Clock /> : null}
          <button
            type="button"
            data-nav
            className="mc-icon-button"
            aria-label={t("media:center.search")}
            onClick={() => navigate("/search")}
          >
            <Icon name="search" size={20} />
          </button>
          <button
            type="button"
            data-nav
            className="mc-icon-button"
            aria-label={t("media:center.exit")}
            onClick={() => navigate("/")}
          >
            <Icon name="close" size={20} />
          </button>
        </span>
      </header>

      {tv ? <TvHero card={focused} /> : <AppHero category={category} onOpen={choose} />}

      <main ref={rows} className="mc-rows" key={category}>
        {ROWS[category].map((row) => (
          <RowView
            key={`${row.key}-${row.kind ?? ""}`}
            row={row}
            onFocus={setFocused}
            onOpen={choose}
            variant={variant}
          />
        ))}
      </main>

      {!tv ? (
        <nav className="mc-bottom" aria-label={t("media:center.sections")}>
          {CATEGORIES.map((c) => (
            <button
              key={c.key}
              type="button"
              className="mc-bottom__tab"
              aria-current={c.key === category ? "page" : undefined}
              onClick={() => {
                setCategory(c.key);
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            >
              <Icon name={c.icon} size={22} />
              <span>{t(`media:center.tab.${c.key}`)}</span>
            </button>
          ))}
        </nav>
      ) : null}

      {open ? <Sheet card={open} variant={variant} onClose={close} /> : null}
    </div>
  );
}

// --- the rows ------------------------------------------------------------------------------------------
interface RowProps {
  row: Row;
  variant: Variant;
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}

function RowView(props: RowProps) {
  return props.row.catalog ? <CatalogRow {...props} /> : <ShelfRow {...props} />;
}

function ShelfRow(props: RowProps) {
  const shelf = useShelf(props.row.shelf ?? "new", props.row.kind);
  return <RowBody {...props} items={(shelf.data?.items ?? []) as MediaCard[]} loading={shelf.isPending} />;
}

function CatalogRow(props: RowProps) {
  const catalog = useCatalogPage({ kind: props.row.catalog ?? "" });
  const items = (catalog.data?.pages[0]?.items ?? []) as MediaCard[];
  return <RowBody {...props} items={items} loading={catalog.isPending} />;
}

function RowBody({
  row,
  variant,
  onFocus,
  onOpen,
  items,
  loading,
}: RowProps & { items: MediaCard[]; loading: boolean }) {
  const t = useT();
  if (loading)
    return (
      <Track title={null}>
        {Array.from({ length: 8 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
          <span key={i} className="mc-card mc-card--ghost" />
        ))}
      </Track>
    );
  const shown = items.filter((card) => card.available !== false || row.shelf === "continue").slice(0, 24);
  if (!shown.length) return null;
  return (
    <Track title={t(`media:center.row.${row.key}`)}>
      {shown.map((card) => (
        <CardView key={card.id} card={card} variant={variant} onFocus={onFocus} onOpen={onOpen} />
      ))}
    </Track>
  );
}

function Track({ title, children }: { title: string | null; children: ReactNode }) {
  return (
    <section className="mc-row" aria-label={title ?? undefined} aria-busy={title === null || undefined}>
      <h2 className="mc-row__title">{title ?? "\u00a0"}</h2>
      <div className="mc-row__track">{children}</div>
    </section>
  );
}

function CardView({
  card,
  variant,
  onFocus,
  onOpen,
}: {
  card: MediaCard;
  variant: Variant;
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}) {
  const src = imageUrl(card.image_id);
  return (
    <button
      type="button"
      data-nav
      className="mc-card"
      data-kind={card.kind}
      onFocus={() => onFocus(card)}
      onMouseEnter={variant === "tv" ? () => onFocus(card) : undefined}
      onClick={(event) => onOpen(card, event.currentTarget)}
    >
      <span className="mc-card__art">
        {src ? (
          <img src={src} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="mc-card__placeholder">
            <Icon name={iconOf(card.kind)} size={32} />
          </span>
        )}
      </span>
      <span className="mc-card__title">{card.title}</span>
    </button>
  );
}

function iconOf(kind: string): string {
  if (kind === "movie") return "film";
  if (kind === "series" || kind === "episode" || kind === "season") return "tv";
  if (kind === "audiobook") return "headphones";
  if (kind === "game") return "gamepad";
  if (READ.has(kind)) return "book-open";
  return "clapperboard";
}

// --- the TV's banner: the title in focus, its backdrop behind the whole screen ---------------------------
function useSettled<T>(value: T, delay = 220): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

interface Detail {
  available?: boolean | null;
  overview?: string | null;
  genres?: string[] | null;
}

/** The title in focus: its details and its enriched metadata (the backdrop), asked only once settled. */
function useArtwork(card: MediaCard | null) {
  const id = card?.id ?? "";
  const detail = useQuery({
    queryKey: ["media", "detail", id],
    enabled: id !== "",
    retry: false,
    staleTime: 60_000,
    queryFn: async () =>
      (await api.GET("/api/v1/media/{object_id}", { params: { path: { object_id: id } } })).data as
        | Detail
        | undefined,
  });
  const metadata = useQuery({
    queryKey: ["media", id, "metadata"],
    enabled: id !== "",
    retry: false,
    staleTime: 10 * 60_000,
    queryFn: async (): Promise<Metadata | null> => {
      try {
        const raw = (
          await api.GET("/api/v1/media/{object_id}/metadata", { params: { path: { object_id: id } } })
        ).data as Partial<Metadata> | undefined;
        return raw?.title ? normalize(raw) : null;
      } catch {
        return null;
      }
    },
  });
  const data = id ? metadata.data : undefined;
  return {
    detail: id ? detail.data : undefined,
    metadata: data ?? undefined,
    backdrop: data ? metadataImage(data.backdrop ?? data.backdrops[0], "w1280") : null,
  };
}

function Backdrop({ card }: { card: MediaCard | null }) {
  const settled = useSettled(card);
  const { backdrop } = useArtwork(settled);
  const poster = imageUrl(settled?.image_id);
  return (
    <div className="mc-backdrop" aria-hidden="true">
      {backdrop ? (
        <img key={backdrop} src={backdrop} alt="" className="mc-backdrop__image" />
      ) : poster ? (
        <img key={poster} src={poster} alt="" className="mc-backdrop__image mc-backdrop__image--blur" />
      ) : null}
      <span className="mc-backdrop__veil" />
    </div>
  );
}

function Facts({ card, genres }: { card: MediaCard; genres?: string[] | null | undefined }) {
  const t = useT();
  const facts = [
    card.episode ?? null,
    card.year ? String(card.year) : null,
    t(`media:kind.${card.kind}`),
    ...(genres ?? []).slice(0, 2),
  ].filter(Boolean);
  return (
    <p className="mc-facts">
      {facts.map((fact, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of words
        <span key={i}>{fact}</span>
      ))}
    </p>
  );
}

function TvHero({ card }: { card: MediaCard | null }) {
  const t = useT();
  const settled = useSettled(card);
  const { detail, metadata } = useArtwork(settled);
  if (!settled) return <section className="mc-hero" />;
  const overview = metadata?.overview ?? detail?.overview ?? "";
  return (
    <section className="mc-hero" aria-live="polite" key={settled.id}>
      <h1 className="mc-hero__title">{settled.title}</h1>
      <Facts card={settled} genres={metadata?.genres ?? detail?.genres} />
      {overview ? <p className="mc-hero__overview">{overview}</p> : null}
      <p className="mc-hero__hint">
        <kbd>OK</kbd> {t("media:center.hint")}
      </p>
    </section>
  );
}

// --- the phone's banner: the newest titles, swiped ------------------------------------------------------
function AppHero({
  category,
  onOpen,
}: {
  category: Category;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}) {
  const t = useT();
  const kind = category === "home" ? undefined : category;
  const shelf = useShelf("new", kind);
  const slides = ((shelf.data?.items ?? []) as MediaCard[]).filter((c) => c.image_id).slice(0, 6);
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    if (slides.length < 2) return;
    const timer = window.setInterval(() => {
      const el = track.current;
      if (!el) return;
      const next = (Math.round(el.scrollLeft / el.clientWidth) + 1) % slides.length;
      el.scrollTo({ left: next * el.clientWidth, behavior: "smooth" });
    }, 6000);
    return () => window.clearInterval(timer);
  }, [slides.length]);
  if (!slides.length) return null;
  return (
    <section className="mc-carousel" aria-label={t("media:center.row.new")}>
      <div
        ref={track}
        className="mc-carousel__track"
        onScroll={(event) =>
          setIndex(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))
        }
      >
        {slides.map((card) => {
          const src = imageUrl(card.image_id) ?? "";
          return (
            <article key={card.id} className="mc-slide">
              <img className="mc-slide__bg" src={src} alt="" aria-hidden="true" />
              <div className="mc-slide__body">
                <img className="mc-slide__poster" src={src} alt="" data-kind={card.kind} />
                <div className="mc-slide__text">
                  <span className="mc-slide__badge">{t("media:center.newBadge")}</span>
                  <h2>{card.title}</h2>
                  <Facts card={card} />
                  <button
                    type="button"
                    className="mc-button mc-button--primary"
                    onClick={(event) => onOpen(card, event.currentTarget)}
                  >
                    <Icon name="info" size={18} />
                    {t("media:center.more")}
                  </button>
                </div>
              </div>
            </article>
          );
        })}
      </div>
      <div className="mc-carousel__dots" aria-hidden="true">
        {slides.map((card, i) => (
          <span key={card.id} data-on={i === index || undefined} />
        ))}
      </div>
    </section>
  );
}

// --- a title's sheet: what it is, and the button that plays it ------------------------------------------
function Sheet({ card, variant, onClose }: { card: MediaCard; variant: Variant; onClose: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const panel = useRef<HTMLDivElement>(null);
  const { detail, metadata, backdrop } = useArtwork(card);
  const poster = imageUrl(card.image_id);
  useSpatialNav(panel, { enabled: true, onBack: onClose });
  useEffect(() => {
    // a remote needs a button in focus; a finger does not (no ring around « Watch » on a phone)
    if (variant !== "tv") return;
    panel.current?.querySelector<HTMLElement>("[data-nav]")?.focus({ preventScroll: true });
  }, [variant]);
  const available = detail?.available !== false;
  const kind = card.kind;
  const primary: { label: string; icon: string; run: () => void } | null =
    kind === "movie" || kind === "episode"
      ? { label: t("media:center.watch"), icon: "play", run: () => navigate(`/media/${card.id}/watch`) }
      : kind === "audiobook"
        ? {
            label: t("media:center.listen"),
            icon: "headphones",
            run: () => {
              void openBook(card.id, { title: card.title, image: poster });
              onClose();
            },
          }
        : kind === "game"
          ? {
              label: t("media:center.play"),
              icon: "gamepad",
              run: () => window.location.assign(`/media/${card.id}/play`),
            }
          : READ.has(kind)
            ? {
                label: t("media:center.read"),
                icon: "book-open",
                run: () => window.location.assign(`/media/${card.id}/read`),
              }
            : kind === "series"
              ? { label: t("media:center.episodes"), icon: "tv", run: () => navigate(`/media/${card.id}`) }
              : null;
  const overview = metadata?.overview ?? detail?.overview ?? "";
  return (
    <div className="mc-sheet" data-variant={variant} role="dialog" aria-modal="true" aria-label={card.title}>
      <button
        type="button"
        className="mc-sheet__scrim"
        aria-label={t("media:center.close")}
        onClick={onClose}
      />
      <div ref={panel} className="mc-sheet__panel">
        <div className="mc-sheet__art" aria-hidden="true">
          {backdrop || poster ? (
            <img src={backdrop ?? poster ?? ""} alt="" data-blur={!backdrop || undefined} />
          ) : null}
        </div>
        <div className="mc-sheet__body">
          {poster ? <img className="mc-sheet__poster" src={poster} alt="" data-kind={kind} /> : null}
          <div className="mc-sheet__text">
            <h2>{card.title}</h2>
            <Facts card={card} genres={metadata?.genres ?? detail?.genres} />
            {overview ? <p className="mc-sheet__overview">{overview}</p> : null}
            <div className="mc-sheet__actions">
              {primary ? (
                <button
                  type="button"
                  data-nav
                  className="mc-button mc-button--primary"
                  disabled={!available}
                  onClick={primary.run}
                >
                  <Icon name={primary.icon} size={20} />
                  {available ? primary.label : t("media:center.unavailable")}
                </button>
              ) : null}
              <button
                type="button"
                data-nav
                className="mc-button"
                onClick={() => navigate(`/media/${card.id}`)}
              >
                <Icon name="info" size={20} />
                {t("media:center.details")}
              </button>
              <button type="button" data-nav className="mc-button mc-button--ghost" onClick={onClose}>
                <Icon name="back" size={20} />
                {t("media:center.back")}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// --- small parts ---------------------------------------------------------------------------------------
function Clock() {
  const format = useFormat();
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <time className="mc-clock" dateTime={now.toISOString()}>
      {format.time(now)}
    </time>
  );
}

/** The audiobook playing, its pause button at hand (the portal's own mini player stays under this screen). */
function Listening() {
  const t = useT();
  const listen = useListen();
  if (!listen.objectId) return null;
  return (
    <button
      type="button"
      data-nav
      className="mc-listening"
      aria-label={t(listen.playing ? "media:listen.pause" : "media:listen.play")}
      onClick={() => toggle()}
    >
      {listen.image ? <img src={listen.image} alt="" /> : <Icon name="headphones" size={18} />}
      <span className="mc-listening__title">{listen.title}</span>
      <Icon name={listen.playing ? "pause" : "play"} size={18} />
    </button>
  );
}
