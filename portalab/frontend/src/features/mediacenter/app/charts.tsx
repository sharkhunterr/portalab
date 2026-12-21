import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate, useParams, useSearchParams } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl, type MediaCard } from "../../media/api";
import { useAsk, useAskOptions } from "../../requests/api";
import { CardView, iconOf } from "../shared";
import { discoverOf, RequestSheet } from "./askTitle";
import { Screen, useGo } from "./kit";
import { BottomSheet, Chips, useApp } from "./ui";
import "./charts.css";

/**
 * « Discover »'s lists in the phone app (issue 549): what is trending this week, popular of all times, timeless,
 * and the season's theme — the databases' (TMDB, Hardcover, IGDB) crossed with the library by the server. The
 * library's titles come first, as its own cards (watch, read or play now); the others, marked « to request »,
 * open a sheet: a book or a game asked of the team in one gesture, a film or a series on its page.
 */

export type ChartName = "trending" | "popular" | "timeless" | "theme" | "provider";
export type OneKind = "all" | "movie" | "series" | "book" | "audiobook" | "game";
export const CHART_KINDS: OneKind[] = ["all", "movie", "series", "book", "audiobook", "game"];
/** A list's kinds: ``all``, one kind, or — issue 659, the app's filters — several separated by commas. */
export type ChartKind = string;

export interface ChartItem {
  kind: string;
  title: string;
  year: number | null;
  creators: string[];
  poster: string | null;
  card: MediaCard | null;
  route: string | null;
}

interface Charts {
  season: string | null;
  kinds: string[];
  /** issue 629: the streaming platforms told now (« netflix »), their lists' theme « netflix:FR » */
  platforms?: string[];
  country?: string | null;
}

/** The season's theme today and the kinds a database ranks. */
export function useCharts() {
  return useQuery({
    queryKey: ["media", "charts"],
    staleTime: 30 * 60_000,
    queryFn: async () => (await api.GET("/api/v1/media/charts")).data as Charts,
  });
}

/** One list of one kind (or of every kind in turn) — kept ten minutes, the server keeping it hours; ``limit``:
 * more of it than a rail shows (« See all »); ``theme``: a streaming platform's (« netflix:FR », issue 629). */
export function useChart(name: ChartName, kind: ChartKind, limit?: number, theme?: string) {
  return useQuery({
    queryKey: ["media", "charts", name, kind, limit ?? "rail", theme ?? ""],
    staleTime: 10 * 60_000,
    queryFn: async () =>
      ((
        await api.GET("/api/v1/media/charts/{name}", {
          params: {
            path: { name },
            query: { kind, ...(limit ? { limit } : {}), ...(theme ? { theme } : {}) },
          },
        })
      ).data?.items ?? []) as ChartItem[],
  });
}

/** The lists one can see whole, their name and what they are. */
export const CHART_PAGES: Record<string, { title: string; hint: string; ranked: boolean }> = {
  trending: {
    title: "media:center.discover.chart.trending",
    hint: "media:center.discover.chart.trendingHint",
    ranked: true,
  },
  popular: {
    title: "media:center.discover.chart.popular",
    hint: "media:center.discover.chart.popularHint",
    ranked: false,
  },
  timeless: {
    title: "media:center.discover.chart.timeless",
    hint: "media:center.discover.chart.timelessHint",
    ranked: false,
  },
};
const WHOLE = 60;

const KIND_ROW: Record<OneKind, string> = {
  all: "media:center.chip.all",
  movie: "media:center.row.movies",
  series: "media:center.row.series",
  book: "media:center.row.books",
  audiobook: "media:center.row.audiobooks",
  game: "media:center.row.games",
};
export const kindLabel = (kind: OneKind) => KIND_ROW[kind];

/** A list as a rail: its name and what it is, then its titles — numbered when it is a ranking; « See all »
 * opens it whole. */
export function ChartRail({
  name,
  kind,
  title,
  hint,
  theme,
  ranked = false,
}: {
  name: ChartName;
  kind: ChartKind;
  title: string;
  hint?: string | undefined;
  theme?: string | undefined;
  ranked?: boolean;
}) {
  const t = useT();
  const navigate = useNavigate();
  const chart = useChart(name, kind, undefined, theme);
  const items = chart.data ?? [];
  if (!chart.isPending && !items.length) return null;
  const whole = name in CHART_PAGES;
  return (
    <section className="mc-row mc-chart" aria-label={title} aria-busy={chart.isPending || undefined}>
      <header className="mc-chart__head">
        <div className="mc-row__head">
          <h2 className="mc-row__title">{title}</h2>
          {whole && items.length ? (
            <button
              type="button"
              className="mc-link mc-row__more"
              aria-label={`${t("media:center.today.all")} — ${title}`}
              onClick={() =>
                // several kinds: the whole list has its own chips (one kind each), from all of them
                navigate(
                  `/app/discover/${name}${kind === "all" || kind.includes(",") ? "" : `?kind=${kind}`}`,
                  {
                    viewTransition: true,
                  },
                )
              }
            >
              {t("media:center.today.all")}
              <Icon name="chevron-right" size={16} />
            </button>
          ) : null}
        </div>
        {hint ? <p className="mc-chart__hint">{hint}</p> : null}
      </header>
      <ChartTrack items={items} pending={chart.isPending} ranked={ranked} />
    </section>
  );
}

/** A list seen whole (« See all »): its titles as a grid, the kinds as chips, the ranking numbered. */
export function ChartView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { chart: name = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const charts = useCharts().data;
  const page = CHART_PAGES[name];
  const offered = CHART_KINDS.filter((k) => k === "all" || (charts?.kinds ?? []).includes(k));
  const asked = params.get("kind") as OneKind | null;
  const kind: OneKind = asked && offered.includes(asked) ? asked : "all";
  const chart = useChart((page ? name : "popular") as ChartName, kind, WHOLE);
  if (!page) return <Navigate to="/app/discover" replace />;
  const items = chart.data ?? [];
  return (
    <Screen
      title={t(page.title)}
      scrolled={scrolled}
      back="/app/discover"
      className="mc-chartpage"
      top={
        offered.length > 2 ? (
          <Chips
            label={t("media:center.discover.kinds")}
            options={offered.map((k) => ({ value: k, label: t(kindLabel(k)) }))}
            value={kind}
            onChange={(k) => setParams(k === "all" ? {} : { kind: k }, { replace: true })}
          />
        ) : undefined
      }
    >
      <p className="mc-chart__hint mc-chartpage__hint">{t(page.hint)}</p>
      <ChartGrid items={items} pending={chart.isPending} ranked={page.ranked} />
    </Screen>
  );
}

function ChartTrack({ items, pending, ranked }: { items: ChartItem[]; pending: boolean; ranked: boolean }) {
  return (
    <div className="mc-row__track">
      <ChartItems items={items} pending={pending} ranked={ranked} />
    </div>
  );
}

function ChartGrid({ items, pending, ranked }: { items: ChartItem[]; pending: boolean; ranked: boolean }) {
  return (
    <div className="mc-grid mc-chartgrid" aria-busy={pending || undefined}>
      <ChartItems items={items} pending={pending} ranked={ranked} ghosts={12} />
    </div>
  );
}

function ChartItems({
  items,
  pending,
  ranked,
  ghosts = 6,
}: {
  items: ChartItem[];
  pending: boolean;
  ranked: boolean;
  ghosts?: number;
}) {
  const t = useT();
  const { open, peek } = useApp();
  const [asking, setAsking] = useState<ChartItem | null>(null);
  return (
    <>
      {pending
        ? Array.from({ length: ghosts }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
            <span key={i} className="mc-card mc-card--ghost" />
          ))
        : items.map((item, index) => (
            <div
              key={item.card?.id ?? `${item.kind}-${item.route ?? item.title}`}
              className="mc-charted"
              data-ranked={ranked && index < 10 ? true : undefined}
            >
              {ranked && index < 10 ? (
                <>
                  <span className="mc-charted__rank" aria-hidden="true">
                    {index + 1}
                  </span>
                  <span className="mc-sr">{t("media:center.discover.rank", { rank: index + 1 })}</span>
                </>
              ) : null}
              {item.card ? (
                <CardView
                  card={item.card}
                  variant="app"
                  onFocus={() => {}}
                  onOpen={(card, el) => open(card, el)}
                  onPeek={(card) => peek(card)}
                />
              ) : (
                <OutsideCard item={item} onOpen={() => setAsking(item)} />
              )}
            </div>
          ))}
      {asking ? <AskSheet item={asking} onClose={() => setAsking(null)} /> : null}
    </>
  );
}

/** A title the library lacks, as a card of the same size — « to request » on its poster. */
function OutsideCard({ item, onOpen }: { item: ChartItem; onOpen: () => void }) {
  const t = useT();
  return (
    <button type="button" className="mc-card mc-card--outside" data-kind={item.kind} onClick={onOpen}>
      <span className="mc-card__art">
        {item.poster ? (
          <img src={item.poster} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="mc-card__placeholder">
            <Icon name={iconOf(item.kind)} size={32} />
          </span>
        )}
        <span className="mc-card__ask">
          <Icon name="plus" size={12} />
          {t("media:center.discover.ask")}
        </span>
      </span>
      <span className="mc-card__title">{item.title}</span>
      <span className="mc-card__sub">{item.year ? String(item.year) : t(`media:kind.${item.kind}`)}</span>
    </button>
  );
}

/** A title the library lacks: what it is, then asking for it — a book or a game of the team, in one gesture;
 * a film or a series on its page (seasons, quality, the request service's own choices). */
export function AskSheet({ item, onClose }: { item: ChartItem; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const ask = useAsk();
  const options = useAskOptions();
  // a film or a series: « See » opens its page in the app, « Request » asks for it right here
  const film = discoverOf(item.route);
  const [requesting, setRequesting] = useState(false);
  if (film && requesting)
    return <RequestSheet kind={film.kind} tmdb={film.tmdb} title={item.title} onClose={onClose} />;
  const team =
    item.kind !== "movie" && item.kind !== "series" && (options.data?.kinds ?? []).includes(item.kind);
  const facts = [item.year ? String(item.year) : null, t(`media:kind.${item.kind}`)].filter(Boolean);
  const sent = ask.isSuccess;
  return (
    <BottomSheet
      label={item.title}
      title={item.title}
      onClose={onClose}
      footer={
        <div className="mc-ask__actions">
          {team ? (
            <button
              type="button"
              className="mc-button mc-button--primary"
              disabled={ask.isPending || sent}
              onClick={() =>
                ask.mutate({
                  kind: item.kind,
                  title: item.title,
                  creators: item.creators,
                  year: item.year,
                  details: {},
                  ids: {},
                  note: null,
                  cover: item.poster,
                  sheet: item.route,
                })
              }
            >
              <Icon name={sent ? "check" : "send"} size={18} />
              {sent ? t("media:center.discover.asked") : t("media:center.discover.askTeam")}
            </button>
          ) : null}
          {film ? (
            <>
              <button
                type="button"
                className="mc-button"
                onClick={() => {
                  onClose();
                  go(item.route);
                }}
              >
                <Icon name="eye" size={18} />
                {t("media:center.ask.see")}
              </button>
              <button
                type="button"
                className="mc-button mc-button--primary"
                onClick={() => setRequesting(true)}
              >
                <Icon name="plus" size={18} />
                {t("media:center.ask.request")}
              </button>
            </>
          ) : item.route ? (
            <button
              type="button"
              className={team ? "mc-button" : "mc-button mc-button--primary"}
              onClick={() => {
                onClose();
                go(item.route);
              }}
            >
              <Icon name={team ? "external" : "plus"} size={18} />
              {team ? t("media:center.discover.see") : t("media:center.discover.seeAndAsk")}
            </button>
          ) : null}
        </div>
      }
    >
      <div className="mc-ask">
        <span className="mc-ask__art" data-kind={item.kind}>
          {item.poster ? <img src={item.poster} alt="" /> : <Icon name={iconOf(item.kind)} size={36} />}
        </span>
        <div className="mc-ask__text">
          <p className="mc-facts">
            {facts.map((fact) => (
              <span key={fact}>{fact}</span>
            ))}
          </p>
          {item.creators.length ? (
            <p className="mc-ask__by">
              {t("media:center.discover.by", { names: format.list(item.creators) })}
            </p>
          ) : null}
          <p className="mc-muted">{t("media:center.discover.notHere")}</p>
          {ask.isError ? (
            <p className="mc-ask__error" role="alert">
              {t("media:center.discover.askFailed")}
            </p>
          ) : null}
        </div>
      </div>
    </BottomSheet>
  );
}

const SEASON_ICON: Record<string, string> = {
  christmas: "gift",
  halloween: "ghost",
  valentine: "heart",
  summer: "sun",
};

/** The season's banner — its theme told, its titles under it, over the first one's poster. */
export function SeasonHero({ season, kind }: { season: string; kind: ChartKind }) {
  const t = useT();
  const chart = useChart("theme", kind);
  const items = chart.data ?? [];
  if (!chart.isPending && !items.length) return null;
  const first = items[0];
  const backdrop = first?.card ? imageUrl(first.card.image_id) : (first?.poster ?? null);
  return (
    <section
      className="mc-season"
      data-season={season}
      aria-label={t(`media:center.discover.season.${season}.title`)}
      aria-busy={chart.isPending || undefined}
    >
      {backdrop ? <img className="mc-season__backdrop" src={backdrop} alt="" aria-hidden="true" /> : null}
      <header className="mc-season__head">
        <span className="mc-season__icon" aria-hidden="true">
          <Icon name={SEASON_ICON[season] ?? "sparkles"} size={22} />
        </span>
        <span>
          <span className="mc-season__eyebrow">{t("media:center.discover.season.eyebrow")}</span>
          <h2 className="mc-season__title">{t(`media:center.discover.season.${season}.title`)}</h2>
          <p className="mc-season__lead">{t(`media:center.discover.season.${season}.lead`)}</p>
        </span>
      </header>
      <ChartTrack items={items} pending={chart.isPending} ranked={false} />
    </section>
  );
}
