import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSite } from "../../../shell/site/site";
import { useMe } from "../../auth/useAuth";
import { chooseProfile } from "../../household/api";
import { imageUrl, type MediaCard, useMediaDetail } from "../../media/api";
import { useLeavingFlag } from "../../media/detail/Leaving";
import { airingName, type LiveAiring, type LiveChannel, liveImage } from "../../media/live/api";
import { useRadio } from "../../media/radio/api";
import { playRadio, stopRadio, useRadioPlayback } from "../../media/radio/store";
import { useTasteList } from "../../media/taste/api";
import { useCharts } from "../app/charts";
import { LiveRow } from "../app/live";
import { useProgress } from "../app/ui";
import {
  CATEGORIES,
  type Category,
  kindRows,
  Listening,
  type Row,
  RowView,
  rowsOf,
  useArtwork,
  useSettled,
} from "../shared";
import { useSpatialNav } from "../spatial";
import { useTvKinds } from "./kinds";
import { useReveal, useTvOpen, useTvPlace } from "./nav";
import { Backdrop, Cards, ChartCards, Scores, Words } from "./parts";

/** What the banner tells: a title, or a live channel and what it shows. */
type Shown = { card: MediaCard } | { channel: LiveChannel; airing: LiveAiring | undefined };

const CARDS = ".mc-rows [data-nav]:not([disabled])";
/** The first row's first card, once that row is known: one loading may still come above the others. */
function firstCard(scope: HTMLElement): HTMLElement | null {
  const rows = scope.querySelector(".mc-rows");
  return rows?.firstElementChild?.getAttribute("aria-busy") ? null : scope.querySelector<HTMLElement>(CARDS);
}

/** The living room screen: a banner following what is in focus, the rows sliding under it. */
export function TvHome() {
  const t = useT();
  const navigate = useNavigate();
  const open = useTvOpen();
  const site = useSite();
  const root = useRef<HTMLDivElement>(null);
  const rows = useRef<HTMLElement>(null);
  const [params, setParams] = useSearchParams();
  const kinds = useTvKinds();
  const categories = CATEGORIES.filter((c) => c.key === "home" || kinds.kinds.includes(c.key));
  const asked = params.get("section") ?? "home";
  const category = categories.find((c) => c.key === asked)?.key ?? "home";
  const [shown, setShown] = useState<Shown | null>(null);
  const household = (useMe().data?.household_profiles ?? 0) > 0;

  const choose = useCallback(
    (next: Category) => setParams(next === "home" ? {} : { section: next }, { replace: true }),
    [setParams],
  );
  const back = useCallback(() => {
    // from the rows, up to the sections first: one press too many never leaves
    const tabs = root.current?.querySelector<HTMLElement>(".mc-tab[aria-current]");
    if (rows.current?.contains(document.activeElement) && tabs) {
      tabs.focus({ preventScroll: true });
      rows.current?.scrollTo?.({ top: 0, behavior: "smooth" });
    } else if (category !== "home") choose("home");
    else navigate("/");
  }, [category, choose, navigate]);
  const reveal = useReveal(rows);
  useSpatialNav(root, { enabled: true, onBack: back, reveal });
  useTvPlace(root, firstCard, reveal, CARDS);

  // a section entered from its tab starts at its first row
  // biome-ignore lint/correctness/useExhaustiveDependencies: each section has its own rows
  useEffect(() => {
    if (!rows.current?.contains(document.activeElement)) rows.current?.scrollTo?.({ top: 0 });
  }, [category]);

  return (
    <div ref={root} className="mc tv-home" data-variant="tv">
      <HomeBackdrop shown={shown} />
      <header className="mc-top" data-row="top">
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
              data-id={c.key}
              className="mc-tab"
              aria-current={c.key === category ? "page" : undefined}
              onClick={() => choose(c.key)}
              onFocus={() => {
                if (c.key !== category) choose(c.key);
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
          {household ? (
            <TopButton
              icon="switch-account"
              label={t("media:center.me.switch")}
              run={() => chooseProfile()}
            />
          ) : null}
          <TopButton icon="search" label={t("media:center.search")} run={() => navigate("/tv/search")} />
          <TopButton
            icon="settings"
            label={t("media:center.tv.settings")}
            run={() => navigate("/tv/settings")}
          />
          <TopButton icon="logout" label={t("media:center.exit")} run={() => navigate("/")} />
          <Clock />
        </span>
      </header>

      <Hero shown={shown} />

      <main ref={rows} className="mc-rows" key={category}>
        <HomeRows
          category={category}
          asked={kinds.asked}
          list={category === "home" ? rowsOf(kinds.kinds, kinds.every) : kindRows(category)}
          shows={kinds.shows}
          onShow={setShown}
          onOpen={open}
        />
      </main>
    </div>
  );
}

function HomeRows({
  category,
  asked,
  list,
  shows,
  onShow,
  onOpen,
}: {
  category: Category;
  asked: string | undefined;
  list: Row[];
  shows: (kind: string) => boolean;
  onShow: (shown: Shown) => void;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
}) {
  const t = useT();
  const progress = useProgress().data;
  const season = useCharts().data?.season ?? null;
  const show = useCallback((card: MediaCard) => onShow({ card }), [onShow]);
  const home = category === "home";
  const kind = home ? (asked ?? "all") : category;
  const mine = ((useTasteList("later").data ?? []) as unknown as MediaCard[]).filter((card) =>
    home ? shows(card.kind) : card.kind === category,
  );
  const row = (r: Row) => (
    <RowView
      key={`${r.key}-${r.kind ?? ""}`}
      row={r}
      onFocus={show}
      onOpen={onOpen}
      variant="tv"
      progress={progress}
    />
  );
  return (
    <>
      {/* where I stopped first, then the media server's live TV channels (issue 553) */}
      {list.slice(0, 1).map(row)}
      {home ? <LiveRow variant="tv" onFocus={(channel, airing) => onShow({ channel, airing })} /> : null}
      <Cards title={t("media:center.tv.myList")} cards={mine.slice(0, 24)} onFocus={show} />
      {/* issue 548: the season's titles and what is trending — the library's own, to play now */}
      {season ? (
        <ChartCards
          name="theme"
          kind={kind}
          title={t(`media:center.discover.season.${season}.title`)}
          onFocus={show}
        />
      ) : null}
      <ChartCards
        name="trending"
        kind={kind}
        title={t("media:center.discover.chart.trending")}
        onFocus={show}
      />
      {list.slice(1).map(row)}
      <ChartCards
        name="timeless"
        kind={kind}
        title={t("media:center.discover.chart.timeless")}
        onFocus={show}
      />
    </>
  );
}

function HomeBackdrop({ shown }: { shown: Shown | null }) {
  const settled = useSettled(shown);
  const card = settled && "card" in settled ? settled.card : null;
  const { backdrop } = useArtwork(card);
  if (settled && !("card" in settled)) {
    const image = settled.airing?.image;
    return <Backdrop src={image ? liveImage(image) : null} />;
  }
  const poster = imageUrl(card?.image_id);
  return <Backdrop src={backdrop ?? poster} blur={!backdrop && card?.kind !== "episode"} />;
}

function Hero({ shown }: { shown: Shown | null }) {
  const settled = useSettled(shown);
  if (!settled) return <section className="mc-hero" />;
  return "card" in settled ? <TitleHero card={settled.card} /> : <LiveHero {...settled} />;
}

function TitleHero({ card }: { card: MediaCard }) {
  const { metadata } = useArtwork(card);
  const detail = useMediaDetail(card.id).data;
  const leaving = useLeavingFlag()(card.id);
  const overview = metadata?.overview ?? detail?.overview ?? "";
  return (
    <section className="mc-hero" aria-live="polite" key={card.id}>
      <h1 className="mc-hero__title">{card.title}</h1>
      <Scores
        vote={metadata?.vote_average ?? card.rating}
        members={card.members}
        minutes={metadata?.runtime_min}
        age={detail?.age_rating?.age ?? card.age}
      />
      <Words card={card} meta={metadata} genres={detail?.genres} />
      {leaving ? (
        <p className="tv-leaving">
          <Icon name="trash" size={16} />
          {leaving}
        </p>
      ) : null}
      {overview ? <p className="mc-hero__overview">{overview}</p> : null}
    </section>
  );
}

function LiveHero({ channel, airing }: { channel: LiveChannel; airing: LiveAiring | undefined }) {
  const t = useT();
  const format = useFormat();
  const name = airing ? airingName(airing) : null;
  return (
    <section className="mc-hero" aria-live="polite" key={channel.key + (airing?.begins_at ?? "")}>
      <h1 className="mc-hero__title">{name?.title ?? channel.name}</h1>
      <p className="mc-facts">
        <span>{`${channel.number} · ${channel.name}`}</span>
        {name?.sub ? <span>{name.sub}</span> : null}
        {airing ? (
          <span>{`${format.time(airing.begins_at)} – ${format.time(airing.ends_at)}`}</span>
        ) : (
          <span>{t("media:live.noGuide")}</span>
        )}
      </p>
      {airing?.summary ? <p className="mc-hero__overview">{airing.summary}</p> : null}
    </section>
  );
}

// --- the top bar -----------------------------------------------------------------------------------------
function TopButton({ icon, label, run }: { icon: string; label: string; run: () => void }) {
  return (
    <button
      type="button"
      data-nav
      data-id={icon}
      className="mc-icon-button"
      aria-label={label}
      title={label}
      onClick={run}
    >
      <Icon name={icon} size={20} />
    </button>
  );
}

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
      data-id="radio"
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
