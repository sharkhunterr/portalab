import { useQuery } from "@tanstack/react-query";
import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { api } from "../../api/client";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { imageUrl, type MediaCard, type ShelfName, useCatalogPage, useSection, useShelf } from "../media/api";
import { type Metadata, metadataImage, normalize } from "../media/detail/Enrichment";
import { episodesOf, useEpisodeWords } from "../media/detail/episodes";
import { useJourney } from "../media/detail/Journey";
import { useLeavingFlag } from "../media/detail/Leaving";
import { coverOf, openBook, toggle, useListen, useListenValue } from "../media/listen/store";
import { useInterests } from "../onboarding/interests";
import { seedOf } from "./shuffle";
import { useSpatialNav } from "./spatial";

/**
 * POC « Media Center » (issue 548): what the TV screen and the phone app share — the sections and their rows, a
 * title's card, its artwork, its facts, its sheet and its first action (watch, listen, read, play).
 */
export type Variant = "tv" | "app";
export type Category = "home" | "movie" | "series" | "audiobook" | "book" | "game";
export interface Row {
  key: string;
  shelf?: ShelfName;
  kind?: string;
  catalog?: string;
  /** issue 659: the kinds kept of a shelf that cannot be asked for some kinds only (recommended, leaving) */
  only?: string[];
}

export const CATEGORIES: { key: Category; icon: string }[] = [
  { key: "home", icon: "home" },
  { key: "movie", icon: "film" },
  { key: "series", icon: "tv" },
  { key: "audiobook", icon: "headphones" },
  { key: "book", icon: "book-open" },
  { key: "game", icon: "gamepad" },
];
/** The sections the member came for (« home » always; the other kinds are left out of their lists). */
export function useCategories() {
  const { wants } = useInterests();
  return CATEGORIES.filter((c) => c.key === "home" || wants(c.key));
}
export const kindRows = (kind: string): Row[] => [
  { key: "continue", shelf: "continue", kind }, // issue 620: where I stopped, of this kind only
  { key: "new", shelf: "new", kind },
  { key: "released", shelf: "released", kind },
  { key: "library", catalog: kind },
  { key: "leaving", shelf: "leaving", kind }, // issue 110: what the library's cleanup will delete
];
export const ROWS: Record<Category, Row[]> = {
  home: [
    { key: "continue", shelf: "continue" },
    { key: "new", shelf: "new" },
    { key: "movies", shelf: "new", kind: "movie" },
    { key: "series", shelf: "new", kind: "series" },
    { key: "audiobooks", shelf: "new", kind: "audiobook" },
    { key: "games", shelf: "new", kind: "game" },
    { key: "books", shelf: "new", kind: "book" },
    { key: "recommended", shelf: "recommended" },
    { key: "leaving", shelf: "leaving" }, // issue 110: what the library's cleanup will delete
  ],
  movie: kindRows("movie"),
  series: kindRows("series"),
  audiobook: kindRows("audiobook"),
  book: kindRows("book"),
  game: kindRows("game"),
};
/**
 * Issue 659: the rows of the kinds ticked in the app — all of them: the home's rows; one: its own rows; some:
 * where I stopped, what is new and what came out of those kinds together, then each one's newest, what is
 * recommended and what leaves, of those kinds only.
 */
export function rowsOf(kinds: string[], every: string[]): Row[] {
  if (every.every((k) => kinds.includes(k))) return ROWS.home;
  const [one] = kinds;
  if (kinds.length === 1 && one) return kindRows(one);
  const kind = kinds.join(",");
  return [
    { key: "continue", shelf: "continue", kind },
    { key: "new", shelf: "new", kind },
    { key: "released", shelf: "released", kind },
    ...ROWS.home.filter((row) => row.kind && kinds.includes(row.kind)),
    { key: "recommended", shelf: "recommended", only: kinds },
    { key: "leaving", shelf: "leaving", only: kinds },
  ];
}
export const READ = new Set(["book", "comic", "manga", "magazine"]);

// --- the rows ------------------------------------------------------------------------------------------
export interface RowProps {
  row: Row;
  variant: Variant;
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
  onPeek?: ((card: MediaCard, from: HTMLElement) => void) | undefined;
  /** how far I got in each title (the phone shows it under « Continue ») */
  progress?: Record<string, Resume> | undefined;
}

/** Where I stand in a title: the share done (0–100) and, for what plays, the seconds left. */
export interface Resume {
  percent: number;
  left: number | null;
}

/** « Continue »'s line under a card: what it is (its episode, else its kind) and what is left of it. */
export function useResumeLine() {
  const t = useT();
  return (card: MediaCard, resume: Resume | undefined) => {
    const what = card.episode ?? t(`media:kind.${card.kind}`);
    if (!resume) return what;
    if (READ.has(card.kind))
      return `${what} · ${t("media:center.resume.read", { percent: Math.round(resume.percent) })}`;
    if (resume.left === null || resume.left < 60) return what;
    const minutes = Math.round(resume.left / 60);
    const time =
      minutes >= 60
        ? `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`
        : `${minutes} min`;
    return `${what} · ${t("media:center.resume.left", { time })}`;
  };
}

/** Issue 620: the app's library showing a row's whole content (its kind, its order, what I started) — or none
 *  when the library has no such view (what is recommended to me). */
export function libraryOf(row: Row): string | null {
  const query = new URLSearchParams();
  if (row.catalog) query.set("kind", row.catalog);
  else {
    if (row.shelf === "continue") query.set("seen", "started");
    else if (row.shelf === "released") query.set("sort", "year");
    else if (row.shelf !== "new") return null;
    if (row.kind && !row.kind.includes(",")) query.set("kind", row.kind); // several: the whole library
  }
  const search = query.toString();
  return `/app/library${search ? `?${search}` : ""}`;
}

export function RowView(props: RowProps) {
  return props.row.catalog ? <CatalogRow {...props} /> : <ShelfRow {...props} />;
}

function ShelfRow(props: RowProps) {
  const shelf = useShelf(props.row.shelf ?? "new", props.row.kind);
  const { only } = props.row;
  const items = (shelf.data?.items ?? []) as MediaCard[];
  return (
    <RowBody
      {...props}
      items={only ? items.filter((card) => only.includes(card.kind)) : items}
      loading={shelf.isPending}
    />
  );
}

/** « In the library »: titles drawn from the whole library (issue 659), not always the first by name — others at
 *  each visit, the same ones while it lasts and when coming back from a title. */
function CatalogRow(props: RowProps) {
  const { key } = useLocation();
  const [seed] = useState(() => seedOf(key));
  const catalog = useCatalogPage({ kind: props.row.catalog ?? "", sort: "random", seed });
  const items = (catalog.data?.pages[0]?.items ?? []) as MediaCard[];
  return <RowBody {...props} items={items} loading={catalog.isPending} />;
}

function RowBody({
  row,
  variant,
  onFocus,
  onOpen,
  onPeek,
  progress,
  items,
  loading,
}: RowProps & { items: MediaCard[]; loading: boolean }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const line = useResumeLine();
  // issue 110: under a title leaving the library, when it goes
  const goes = (card: MediaCard) =>
    card.at
      ? t("media:widget.leaving.on", { when: format.relative((Date.parse(card.at) - Date.now()) / 1000) })
      : t("media:widget.leaving.someday");
  const playing = useListenValue((state) => state.objectId);
  const all = variant === "app" ? libraryOf(row) : null; // the phone's « See all »: the library, filtered
  const size =
    row.key === "new" && (!row.kind || row.kind.includes(","))
      ? "large"
      : row.key === "continue"
        ? "resume"
        : undefined;
  if (loading)
    return (
      <Track title={null} size={size}>
        {Array.from({ length: 8 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
          <span key={i} className="mc-card mc-card--ghost" />
        ))}
      </Track>
    );
  const shown = items.filter((card) => card.available !== false || row.shelf === "continue").slice(0, 24);
  if (!shown.length) return null;
  return (
    <Track
      title={t(`media:center.row.${row.key}`)}
      size={size}
      more={
        all
          ? { label: t("media:center.today.all"), onMore: () => navigate(all, { viewTransition: true }) }
          : undefined
      }
    >
      {shown.map((card) =>
        row.key === "continue" && card.id === playing ? (
          <LiveResume
            key={card.id}
            card={card}
            variant={variant}
            onFocus={onFocus}
            onOpen={onOpen}
            onPeek={onPeek}
          />
        ) : (
          <CardView
            key={card.id}
            card={card}
            variant={variant}
            resume={row.key === "continue"}
            onFocus={onFocus}
            onOpen={onOpen}
            onPeek={onPeek}
            percent={progress?.[card.id]?.percent}
            sub={row.key === "continue" && progress ? line(card, progress[card.id]) : undefined}
            flag={row.shelf === "leaving" ? { icon: "trash", label: goes(card), tone: "danger" } : undefined}
          />
        ),
      )}
    </Track>
  );
}

export function Track({
  title,
  size,
  more,
  children,
}: {
  title: string | null;
  size?: "large" | "resume" | undefined;
  /** issue 620: « See all » at the row's top right — the whole of what the row samples */
  more?: { label: string; onMore: () => void } | undefined;
  children: ReactNode;
}) {
  const heading = <h2 className="mc-row__title">{title ?? "\u00a0"}</h2>;
  return (
    <section
      className="mc-row"
      data-size={size}
      aria-label={title ?? undefined}
      aria-busy={title === null || undefined}
    >
      {more ? (
        <header className="mc-row__head">
          {heading}
          <button type="button" className="mc-link mc-row__more" onClick={more.onMore}>
            {more.label}
            <Icon name="chevron-right" size={16} />
          </button>
        </header>
      ) : (
        heading
      )}
      <div className="mc-row__track">{children}</div>
    </section>
  );
}

/** « Continue »'s card of the audiobook playing: how far I am, as I listen (to the half percent, so the page is
 * not drawn again at every tick). */
function LiveResume({
  card,
  ...props
}: Pick<RowProps, "variant" | "onFocus" | "onOpen" | "onPeek"> & { card: MediaCard }) {
  const line = useResumeLine();
  const percent = useListenValue((s) =>
    s.duration > 0 ? Math.round((s.position / s.duration) * 200) / 2 : 0,
  );
  const left = useListenValue((s) => (s.duration > 0 ? Math.round((s.duration - s.position) / 60) * 60 : -1));
  const resume = percent ? { percent, left: left >= 0 ? left : null } : undefined;
  return <CardView card={card} resume {...props} percent={resume?.percent} sub={line(card, resume)} />;
}

export function CardView({
  card,
  variant,
  resume = false,
  onFocus,
  onOpen,
  onPeek,
  percent,
  sub: told,
  place,
  flag,
}: {
  card: MediaCard;
  variant: Variant;
  resume?: boolean;
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
  onPeek?: ((card: MediaCard, from: HTMLElement) => void) | undefined;
  percent?: number | undefined;
  /** the line under its title, when the row tells more than its year (« Continue ») */
  sub?: string | undefined;
  /** issue 624: its number in its series or saga — the figure on the poster, the words said for it */
  place?: { figure: string; label: string } | undefined;
  /** issue 110: a word on its poster's top (« leaving in 3 days »), as the portal's leaving shelf */
  flag?: { icon: string; label: string; tone?: string } | undefined;
}) {
  const t = useT();
  const format = useFormat();
  const press = useLongPress(onPeek ? (el) => onPeek(card, el) : undefined);
  const tenth = (value: number) => format.number(Math.round(value * 10) / 10);
  // #57: a title leaving the library says so on its poster, wherever it shows
  const leaving = useLeavingFlag()(card.id);
  const badge = flag ?? (leaving ? { icon: "trash", label: leaving, tone: "danger" } : undefined);
  const src = imageUrl(card.image_id);
  const sub = told ?? card.episode ?? (card.year ? String(card.year) : t(`media:kind.${card.kind}`));
  return (
    <button
      type="button"
      data-nav
      className="mc-card"
      data-kind={card.kind}
      onFocus={() => onFocus(card)}
      onMouseEnter={variant === "tv" ? () => onFocus(card) : undefined}
      onClick={(event) => {
        if (press.fired()) return;
        onOpen(card, event.currentTarget);
      }}
      {...press.handlers}
    >
      <span className="mc-card__art">
        {src ? (
          <img src={src} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="mc-card__placeholder">
            <Icon name={iconOf(card.kind)} size={32} />
          </span>
        )}
        {percent ? (
          <span className="mc-card__progress" aria-hidden="true">
            <span style={{ inlineSize: `${Math.min(100, Math.max(2, percent))}%` }} />
          </span>
        ) : null}
        {place ? (
          <span className="mc-card__place">
            <span aria-hidden="true">{place.figure}</span>
            <span className="visually-hidden">{place.label}</span>
          </span>
        ) : null}
        {badge ? (
          <span className="mc-card__flag" data-tone={badge.tone}>
            <Icon name={badge.icon} size={11} />
            <span>{badge.label}</span>
          </span>
        ) : null}
        {/* issue 620: its provider's rating (out of 10), a small badge on the poster */}
        {card.rating ? (
          <span className="mc-card__rate mc-card__rate--badge" data-under={percent ? true : undefined}>
            <Icon name="star" size={10} />
            <span aria-hidden="true">{tenth(card.rating)}</span>
            <span className="visually-hidden">
              {t("media:center.card.rating", { value: tenth(card.rating) })}
            </span>
          </span>
        ) : null}
        {resume ? (
          <span className="mc-card__play" aria-hidden="true">
            <Icon name="play" size={18} />
          </span>
        ) : null}
      </span>
      <span className="mc-card__title">{card.title}</span>
      <span className="mc-card__sub">
        <span>{sub}</span>
        {/* issue 620: the members' rating (out of 5) beside the year */}
        {card.members ? (
          <span className="mc-card__rate mc-card__rate--members">
            <Icon name="users" size={11} />
            <span aria-hidden="true">{tenth(card.members)}</span>
            <span className="visually-hidden">
              {t("media:center.card.members", { value: tenth(card.members) })}
            </span>
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function iconOf(kind: string): string {
  if (kind === "movie") return "film";
  if (kind === "series" || kind === "episode" || kind === "season") return "tv";
  if (kind === "audiobook") return "headphones";
  if (kind === "game") return "gamepad";
  if (READ.has(kind)) return "book-open";
  return "clapperboard";
}

// --- the TV's banner: the title in focus, its backdrop behind the whole screen ---------------------------
export function useSettled<T>(value: T, delay = 220): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export interface Detail {
  available?: boolean | null;
  overview?: string | null;
  genres?: string[] | null;
}

/** The title in focus: its details and its enriched metadata (the backdrop), asked only once settled. */
export function useArtwork(card: MediaCard | null) {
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

export function Facts({ card, genres }: { card: MediaCard; genres?: string[] | null | undefined }) {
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

// --- a title's sheet: what it is, and the button that plays it ------------------------------------------
export function Sheet({
  card,
  variant,
  onClose,
}: {
  card: MediaCard;
  variant: Variant;
  onClose: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const primaryOf = usePrimary(variant === "tv" ? "tv" : true);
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
  const tvSeries = variant === "tv" && (card.kind === "series" || card.kind === "season");
  // a series on the TV: its episodes in the sheet itself — « Episodes » goes down to them
  const primary = tvSeries
    ? {
        label: t("media:center.episodes"),
        icon: "tv",
        run: () => panel.current?.querySelector<HTMLElement>("[data-episode]")?.focus(),
      }
    : primaryOf(card, onClose);
  const drag = useDragDown(panel, onClose);
  const overview = metadata?.overview ?? detail?.overview ?? "";
  return (
    <div
      className="mc-sheet"
      data-variant={variant}
      data-kind={kind}
      role="dialog"
      aria-modal="true"
      aria-label={card.title}
    >
      <button
        type="button"
        className="mc-sheet__scrim"
        aria-label={t("media:center.close")}
        onClick={onClose}
      />
      <div ref={panel} className="mc-sheet__panel">
        {variant === "app" ? <span className="mc-sheet__grabber" aria-hidden="true" {...drag} /> : null}
        <div className="mc-sheet__art" aria-hidden="true" {...(variant === "app" ? drag : {})}>
          {backdrop || poster ? (
            <img
              src={backdrop ?? poster ?? ""}
              alt=""
              data-blur={(!backdrop && kind !== "episode") || undefined}
            />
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
              {variant === "app" ? (
                <button
                  type="button"
                  data-nav
                  className="mc-button"
                  onClick={() => navigate(`/app/title/${card.id}`)}
                >
                  <Icon name="info" size={20} />
                  {t("media:center.details")}
                </button>
              ) : null}
              <button type="button" data-nav className="mc-button mc-button--ghost" onClick={onClose}>
                <Icon name="back" size={20} />
                {t("media:center.back")}
              </button>
            </div>
            {tvSeries ? <TvEpisodes id={card.id} kind={card.kind} /> : null}
          </div>
        </div>
      </div>
    </div>
  );
}

interface Child {
  id: string;
  kind: string;
  title: string;
  position?: number | null;
  available?: boolean | null;
  image_id?: string | null;
  duration_s?: number | null;
}

/** A series' seasons and episodes on the TV, within reach of the remote: a season, then its episodes in a row. */
function TvEpisodes({ id, kind }: { id: string; kind: string }) {
  const t = useT();
  const navigate = useNavigate();
  const own = (useSection(id, "info").data?.data ?? {}) as { children?: Child[] };
  const told = useJourney(id).data?.episodes; // issue 666: what is missing, what is to come
  const words = useEpisodeWords();
  const seasons = kind === "series" ? (own.children ?? []).filter((c) => c.kind === "season") : [];
  const [season, setSeason] = useState<string | null>(null);
  const first = seasons.find((s) => (s.position ?? 0) > 0) ?? seasons[0];
  const chosen = kind === "season" ? id : (season ?? first?.id ?? null);
  const section = useSection(chosen ?? "", "info");
  const episodes = episodesOf(
    (kind === "season" ? own.children : ((section.data?.data ?? {}) as { children?: Child[] }).children) ??
      [],
    told,
    kind === "season"
      ? (told?.coming[0] ?? told?.missing[0])?.season // a season's journey tells its own episodes only
      : seasons.find((s) => s.id === chosen)?.position,
  );
  return (
    <div className="mc-tv-episodes">
      {seasons.length > 1 ? (
        <fieldset className="mc-tv-episodes__seasons">
          <legend className="mc-sr">{t("media:center.title.seasons")}</legend>
          {seasons.map((s) => (
            <button
              key={s.id}
              type="button"
              data-nav
              className="mc-chip"
              aria-pressed={s.id === chosen}
              onClick={() => setSeason(s.id)}
              onFocus={() => setSeason(s.id)}
            >
              {s.position === 0
                ? t("media:center.title.specials")
                : s.position
                  ? t("media:center.title.season", { n: s.position })
                  : s.title}
            </button>
          ))}
        </fieldset>
      ) : null}
      <ol className="mc-tv-episodes__row">
        {episodes.map(({ key, child: episode, due }) => {
          if (!episode)
            return due ? (
              <li key={key}>
                {/* nothing to play yet, but the remote goes through it: the row scrolls to the last one */}
                <button type="button" data-nav className="mc-tv-episode" aria-disabled="true">
                  <span className="mc-tv-episode__still" aria-hidden="true">
                    <Icon name="calendar" size={28} />
                  </span>
                  <strong>{words.name(due)}</strong>
                  <small>{words.when(due)}</small>
                </button>
              </li>
            ) : null;
          const still = imageUrl(episode.image_id);
          const available = episode.available !== false;
          return (
            <li key={key}>
              <button
                type="button"
                data-nav
                data-episode
                className="mc-tv-episode"
                disabled={!available}
                onClick={() => navigate(`/tv/watch/${episode.id}`)}
              >
                <span className="mc-tv-episode__still">
                  {still ? <img src={still} alt="" loading="lazy" /> : <Icon name="tv" size={28} />}
                  {available ? (
                    <span className="mc-card__play" aria-hidden="true">
                      <Icon name="play" size={18} />
                    </span>
                  ) : null}
                </span>
                <strong>
                  {episode.position ? `${episode.position}. ` : ""}
                  {episode.title}
                </strong>
                <small>
                  {[
                    episode.duration_s ? `${Math.round(episode.duration_s / 60)} min` : null,
                    available ? null : due ? words.when(due) : t("media:center.unavailable"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

// --- a title's first action: watch, listen, play, read — what its kind calls for ------------------------
export interface Action {
  label: string;
  icon: string;
  run: () => void;
}

/** A title's first action — ``app``: the phone app's players (``true``), the TV's (``"tv"``), else the portal's. */
export function usePrimary(app: boolean | "tv" = false) {
  const t = useT();
  const navigate = useNavigate();
  const base = app === "tv" ? "/tv" : app ? "/app" : null;
  return useCallback(
    (card: MediaCard, done?: () => void): Action | null => {
      const kind = card.kind;
      if (kind === "movie" || kind === "episode")
        return {
          label: t("media:center.watch"),
          icon: "play",
          run: () => navigate(base ? `${base}/watch/${card.id}` : `/media/${card.id}/watch`),
        };
      if (kind === "audiobook")
        return {
          label: t("media:center.listen"),
          icon: "headphones",
          run: () => {
            void openBook(card.id, { title: card.title, image: card.image_id ?? null });
            done?.();
          },
        };
      if (kind === "game")
        return {
          label: t("media:center.play"),
          icon: "gamepad",
          run: () => window.location.assign(base ? `${base}/game/${card.id}` : `/media/${card.id}/play`),
        };
      if (READ.has(kind))
        return {
          label: t("media:center.read"),
          icon: "book-open",
          run: () => window.location.assign(base ? `${base}/read/${card.id}` : `/media/${card.id}/read`),
        };
      if (kind === "series")
        return {
          label: t("media:center.episodes"),
          icon: "tv",
          run: () => navigate(base === "/app" ? `/app/title/${card.id}` : `/media/${card.id}`),
        };
      return null;
    },
    [t, navigate, base],
  );
}

export function useDragDown(panel: { current: HTMLElement | null }, onClose: () => void) {
  const start = useRef<number | null>(null);
  const offset = useRef(0);
  const settle = (closing: boolean) => {
    const el = panel.current;
    start.current = null;
    if (!el) return;
    el.style.transition = "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1)";
    el.style.transform = closing ? "translateY(100%)" : "";
    if (closing) window.setTimeout(onClose, 200);
  };
  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      start.current = event.clientY;
      offset.current = 0;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (panel.current) panel.current.style.transition = "none";
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (start.current === null || !panel.current) return;
      offset.current = Math.max(0, event.clientY - start.current);
      panel.current.style.transform = `translateY(${offset.current}px)`;
    },
    onPointerUp: () => settle(offset.current > 110),
    onPointerCancel: () => settle(false),
  };
}

export function Listening() {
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
      {coverOf(listen.image) ? (
        <img src={coverOf(listen.image) ?? ""} alt="" />
      ) : (
        <Icon name="headphones" size={18} />
      )}
      <span className="mc-listening__title">{listen.title}</span>
      <Icon name={listen.playing ? "pause" : "play"} size={18} />
    </button>
  );
}

/** A finger held on a card (half a second) peeks at it instead of opening it. The click that follows the
 * finger's lifting is swallowed, wherever it lands — the peek may have opened right under the finger. */
export function useLongPress(onLong: ((el: HTMLElement) => void) | undefined) {
  const timer = useRef<number | null>(null);
  const fired = useRef(false);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const swallow = (event: Event) => {
    event.stopPropagation();
    event.preventDefault();
  };
  const release = () => {
    cancel();
    if (fired.current)
      window.setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 400);
  };
  return {
    fired: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
    handlers: onLong
      ? {
          onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
            fired.current = false;
            origin.current = { x: event.clientX, y: event.clientY };
            const el = event.currentTarget;
            cancel();
            timer.current = window.setTimeout(() => {
              fired.current = true;
              window.addEventListener("click", swallow, { capture: true, once: true });
              navigator.vibrate?.(12);
              onLong(el);
            }, 480);
          },
          onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
            const o = origin.current;
            if (o && Math.hypot(event.clientX - o.x, event.clientY - o.y) > 10) cancel();
          },
          onPointerUp: release,
          onPointerCancel: release,
          onContextMenu: (event: { preventDefault: () => void }) => event.preventDefault(),
        }
      : {},
  };
}
