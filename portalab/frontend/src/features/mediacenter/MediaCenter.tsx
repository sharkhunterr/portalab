import "./mediacenter.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { useSite } from "../../shell/site/site";
import { imageUrl, type MediaCard } from "../media/api";
import { AppShell } from "./app/AppShell";
import {
  CATEGORIES,
  type Category,
  Facts,
  Listening,
  ROWS,
  RowView,
  Sheet,
  useArtwork,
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
  return variant === "app" ? <AppShell /> : <TvCenter />;
}

/** The living room screen: a remote's arrows and OK, a banner following the title in focus. */
function TvCenter() {
  const variant: Variant = "tv";
  const t = useT();
  const navigate = useNavigate();
  const site = useSite();
  const root = useRef<HTMLDivElement>(null);
  const [category, setCategory] = useState<Category>("home");
  const [focused, setFocused] = useState<MediaCard | null>(null);
  const [open, setOpen] = useState<MediaCard | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const tv = true;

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
      <Backdrop card={focused} />
      <header className="mc-top">
        <span className="mc-brand">
          {site.logo ? <img src={site.logo} alt="" /> : <Icon name="sparkles" size={22} />}
          <span>{site.name}</span>
        </span>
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
        <span className="mc-top__end">
          <Listening />
          <Clock />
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

      <TvHero card={focused} />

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
