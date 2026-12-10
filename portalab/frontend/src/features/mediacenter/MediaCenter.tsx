import "./mediacenter.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { useSite } from "../../shell/site/site";
import { useMe } from "../auth/useAuth";
import { chooseProfile } from "../household/api";
import { imageUrl, type MediaCard, useCatalogPage } from "../media/api";
import { useRadio } from "../media/radio/api";
import { playRadio, stopRadio, useRadioPlayback } from "../media/radio/store";
import { AppShell } from "./app/AppShell";
import { type ChartKind, type ChartName, useChart, useCharts } from "./app/charts";
import { LiveRow } from "./app/live";
import { FullPlayer, PLAYING } from "./app/players";
import { useProgress } from "./app/ui";
import { useMediaAppsOpen } from "./apps";
import {
  CardView,
  type Category,
  Facts,
  Listening,
  ROWS,
  RowView,
  Sheet,
  Track,
  useArtwork,
  useCategories,
  useSettled,
  type Variant,
} from "./shared";
import { useSpatialNav } from "./spatial";

/**
 * POC « Media Center » (issue 548): the library as a living room screen (``tv``: a remote's arrows and OK, a banner
 * that follows the title in focus) or as a phone app (``app``: see ``app/AppShell``). Both read the same
 * shelves; a title opens a sheet whose first button plays it the way its kind calls for.
 */
export default function MediaCenter({ variant }: { variant: Variant }) {
  const t = useT();
  // issue 548: the apps are a beta the administrator opens (Settings → Media) — closed, they are not opened
  const open = useMediaAppsOpen();
  if (open === undefined) return <FunctionalState state="loading" />;
  if (!open)
    return (
      <div className="mc-closed">
        <FunctionalState state="unavailable" label={t("shell:beta.closed")} />
        <Link to="/" className="ds-button ds-button--secondary">
          {t("shell:beta.backToPortal")}
        </Link>
      </div>
    );
  return variant === "app" ? <AppShell /> : <TvCenter />;
}

/** The TV: its home, or a film, a book, a game over the whole screen (``/tv/watch|read|game/<id>``). */
function TvCenter() {
  const location = useLocation();
  if (PLAYING.test(location.pathname))
    return <FullPlayer watching={/^\/tv\/(watch|live)\//.test(location.pathname)} />;
  return <TvHome />;
}

const CHART_KIND: Record<Category, string> = {
  home: "all",
  movie: "movie",
  series: "series",
  audiobook: "audiobook",
  book: "book",
  game: "game",
};

/** The living room screen: a remote's arrows and OK, a banner following the title in focus. */
function TvHome() {
  const variant: Variant = "tv";
  const t = useT();
  const categories = useCategories();
  const navigate = useNavigate();
  const site = useSite();
  const root = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<Category>("home");
  const [focused, setFocused] = useState<MediaCard | null>(null);
  const [open, setOpen] = useState<MediaCard | null>(null);
  const [searching, setSearching] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const tv = true;
  const progress = useProgress().data;
  const season = useCharts().data?.season ?? null;
  const household = (useMe().data?.household_profiles ?? 0) > 0;

  const close = useCallback(() => {
    setOpen(null);
    requestAnimationFrame(() => opener.current?.focus({ preventScroll: true }));
  }, []);
  const back = useCallback(() => {
    if (open) close();
    else if (searching) setSearching(false);
    else if (category !== "home") setCategory("home");
    else navigate("/");
  }, [open, close, searching, category, navigate]);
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
  }, [tv, category, searching]);

  const choose = (card: MediaCard, from: HTMLElement) => {
    opener.current = from;
    setOpen(card);
  };

  return (
    <div ref={root} className="mc" data-variant={variant}>
      <Backdrop card={focused} />
      <header className="mc-top">
        <span className="mc-brand">
          {site.logo ? <img src={site.logo} alt="" /> : <Icon name="sparkles" size={22} />}
          <span>{site.name}</span>
        </span>
        <nav className="mc-tabs" aria-label={t("media:center.sections")}>
          {categories.map((c) => (
            <button
              key={c.key}
              type="button"
              data-nav
              className="mc-tab"
              aria-current={c.key === category ? "page" : undefined}
              onClick={() => {
                setSearching(false);
                setCategory(c.key);
              }}
              onFocus={() => {
                if (!searching) setCategory(c.key);
              }}
            >
              <Icon name={c.icon} size={18} />
              {t(`media:center.tab.${c.key}`)}
            </button>
          ))}
        </nav>
        <span className="mc-top__end">
          <Listening />
          <TvRadio />
          <Clock />
          {household ? (
            <button
              type="button"
              data-nav
              className="mc-icon-button"
              aria-label={t("media:center.me.switch")}
              onClick={() => chooseProfile()}
            >
              <Icon name="switch-account" size={20} />
            </button>
          ) : null}
          <button
            type="button"
            data-nav
            className="mc-icon-button"
            aria-label={t("media:center.search")}
            aria-pressed={searching}
            onClick={() => setSearching((s) => !s)}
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

      <TvHero card={focused} />

      <main ref={rows} className="mc-rows" key={searching ? "search" : category}>
        {searching ? (
          <TvSearch onFocus={setFocused} onOpen={choose} />
        ) : (
          <>
            {/* issue 553: the media server's live TV channels, first on the TV's home */}
            {category === "home" ? <LiveRow variant="tv" /> : null}
            {ROWS[category].slice(0, category === "home" ? 1 : 0).map((row) => (
              <RowView
                key={`${row.key}-${row.kind ?? ""}`}
                row={row}
                onFocus={setFocused}
                onOpen={choose}
                variant={variant}
                progress={progress}
              />
            ))}
            {/* issue 548: the season's titles and what is trending — the library's own, to play now */}
            {season ? (
              <TvChart
                name="theme"
                kind={CHART_KIND[category]}
                title={t(`media:center.discover.season.${season}.title`)}
                onFocus={setFocused}
                onOpen={choose}
              />
            ) : null}
            <TvChart
              name="trending"
              kind={CHART_KIND[category]}
              title={t("media:center.discover.chart.trending")}
              onFocus={setFocused}
              onOpen={choose}
            />
            {ROWS[category].slice(category === "home" ? 1 : 0).map((row) => (
              <RowView
                key={`${row.key}-${row.kind ?? ""}`}
                row={row}
                onFocus={setFocused}
                onOpen={choose}
                variant={variant}
                progress={progress}
              />
            ))}
            <TvChart
              name="timeless"
              kind={CHART_KIND[category]}
              title={t("media:center.discover.chart.timeless")}
              onFocus={setFocused}
              onOpen={choose}
            />
          </>
        )}
      </main>

      {open ? <Sheet card={open} variant={variant} onClose={close} /> : null}
    </div>
  );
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

/** One of « Discover »'s lists on the TV — the library's titles only (one plays them, one does not ask for them
 * with a remote). */
function TvChart({
  name,
  kind,
  title,
  onFocus,
  onOpen,
}: {
  name: ChartName;
  kind: string;
  title: string;
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}) {
  const chart = useChart(name, kind as ChartKind);
  const cards = (chart.data ?? []).flatMap((item) => (item.card ? [item.card] : []));
  if (cards.length < 3) return null;
  return (
    <Track title={title}>
      {cards.map((card) => (
        <CardView key={card.id} card={card} variant="tv" onFocus={onFocus} onOpen={onOpen} />
      ))}
    </Track>
  );
}

/** The radio on the TV: on air, a button to listen (or stop) with what plays. */
function TvRadio() {
  const t = useT();
  const radio = useRadio().data;
  const playing = useRadioPlayback().open;
  if (!radio?.available || !radio.on_air) return null;
  const track = radio.current;
  return (
    <button
      type="button"
      data-nav
      className="mc-listening"
      aria-pressed={playing}
      aria-label={`${t("media:center.player.radio")} — ${t(playing ? "media:listen.pause" : "media:listen.play")}`}
      onClick={() => (playing ? stopRadio() : playRadio(true))}
    >
      <Icon name="radio" size={18} />
      <span className="mc-listening__title">
        {track?.title ?? radio.station ?? t("media:center.player.radio")}
      </span>
      <Icon name={playing ? "pause" : "play"} size={18} />
    </button>
  );
}

/** Searching the library from the sofa: the words typed (the TV's own keyboard), the titles found below. */
function TvSearch({
  onFocus,
  onOpen,
}: {
  onFocus: (card: MediaCard) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}) {
  const t = useT();
  const field = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    field.current?.focus();
  }, []);
  useEffect(() => {
    const timer = window.setTimeout(() => setQ(typed.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const found = useCatalogPage({ q });
  const cards = q ? ((found.data?.pages[0]?.items ?? []) as MediaCard[]) : [];
  return (
    <section className="mc-tv-search" aria-label={t("media:center.search")}>
      <label className="mc-tv-search__field">
        <Icon name="search" size={26} />
        <span className="mc-sr">{t("media:center.search")}</span>
        <input
          ref={field}
          data-nav
          type="search"
          value={typed}
          maxLength={100}
          placeholder={t("media:center.searchPlaceholder")}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {q && !found.isPending && !cards.length ? (
        <p className="mc-muted">{t("media:center.searchNone", { q })}</p>
      ) : null}
      {cards.length ? (
        <Track title={t("media:center.row.library")}>
          {cards.map((card) => (
            <CardView key={card.id} card={card} variant="tv" onFocus={onFocus} onOpen={onOpen} />
          ))}
        </Track>
      ) : null}
    </section>
  );
}
