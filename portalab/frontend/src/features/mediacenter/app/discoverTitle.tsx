import { useState } from "react";
import { Navigate, useNavigate, useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { metadataImage, normalize } from "../../media/detail/Enrichment";
import { useDiscoverExtras } from "../../media/detail/Extras";
import { useLeavingFlag } from "../../media/detail/Leaving";
import {
  type Requestable,
  type RequestableDetails,
  useDiscoverRelated,
  useDiscoverTitle,
} from "../../media/discover/api";
import { Facts, Track } from "../shared";
import { canAsk, RequestSheet } from "./askTitle";
import { TitleBackdrop } from "./backdrop";
import { About, Cast, Scores, VideosView } from "./TitlePage";
import { trailersOf, useBackgroundTrailers, useTrailer } from "./trailer";

type Tab = "seasons" | "about" | "cast" | "videos";

/**
 * The phone app's page of a film or a series the library lacks (the portal's « discover » title), laid out as a
 * library title's page: backdrop, poster, facts and scores; « Request », which asks for it right here; then its
 * seasons (where each stands), what it is about (facts, keywords), who made it, its videos and pictures (from
 * the connected providers, as on the portal), and titles like it. Once the library has it, its own page opens.
 */
export function DiscoverTitleView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const { kind = "movie", tmdb = "" } = useParams();
  const title = useDiscoverTitle(kind, tmdb);
  const extras = useDiscoverExtras(kind, tmdb).data;
  const [tab, setTab] = useState<Tab | null>(null);
  const [asking, setAsking] = useState(false);
  const trailers = useBackgroundTrailers();
  const trailer = useTrailer(`${kind}/${tmdb}`, trailers ? trailersOf(extras?.videos) : [], tab === "videos");
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate("/app/media"));
  if (title.isError)
    return (
      <div className="mc-empty mc-empty--page">
        <Icon name="alert" size={32} />
        <p>{t("media:center.title.missing")}</p>
        <button type="button" className="mc-button" onClick={back}>
          {t("media:center.back")}
        </button>
      </div>
    );
  const data = title.data;
  if (!data) return <div className="mc-title mc-title--loading" aria-busy="true" />;
  // one page per title: the library's (with its journey) once it has it
  if (data.object_id) return <Navigate to={`/app/title/${data.object_id}`} replace />;

  const meta = normalize({ ...data.metadata, title: data.title });
  const poster = metadataImage(data.poster, "w342");
  const backdrops = [data.backdrop, meta.backdrop].flatMap((ref) => metadataImage(ref, "w1280") ?? []);
  const people = meta.people.length
    ? meta.people
    : data.cast.map((c) => ({ name: c.name, role: c.character, department: "cast", image: c.profile }));
  const tabs: Tab[] = [
    ...(data.seasons.length ? (["seasons"] as Tab[]) : []),
    "about",
    ...(people.length ? (["cast"] as Tab[]) : []),
    "videos",
  ];
  const current = tab && tabs.includes(tab) ? tab : (tabs[0] ?? "about");
  // as a library title's: the minimum age its certification stands for, else the certification as told
  const age = data.age ?? meta.certification ?? null;
  const open = canAsk(data);
  const state = data.request?.mine ? "mine" : data.request ? "asked" : data.status;
  return (
    <article className="mc-title mc-discover" data-kind={data.kind} aria-labelledby="mc-title-name">
      <TitleBackdrop
        key={data.tmdb_id}
        images={backdrops.length ? [...new Set(backdrops)] : poster ? [poster] : []}
        blur={!backdrops.length}
        trailer={trailer}
      />
      <div className="mc-title__bar" data-scrolled={scrolled || undefined}>
        <button type="button" className="mc-icon-button" aria-label={t("media:center.back")} onClick={back}>
          <Icon name="chevron-left" size={22} />
        </button>
        <span className="mc-title__bar-name" aria-hidden="true">
          {data.title}
        </span>
        <span className="mc-title__bar-end">
          {trailer.controls}
          {typeof navigator.share === "function" ? (
            <button
              type="button"
              className="mc-icon-button"
              aria-label={t("media:center.title.share")}
              onClick={() =>
                void navigator.share({ title: data.title, url: window.location.href }).catch(() => {})
              }
            >
              <Icon name="share" size={19} />
            </button>
          ) : null}
        </span>
      </div>

      <header className="mc-title__head">
        {poster ? <img className="mc-title__poster" src={poster} alt="" data-kind={data.kind} /> : null}
        <div className="mc-title__heading">
          <h1 id="mc-title-name">{data.title}</h1>
          {data.tagline || meta.tagline ? (
            <p className="mc-title__tagline">{data.tagline || meta.tagline}</p>
          ) : null}
          <Facts
            card={{ kind: data.kind, year: data.year } as Parameters<typeof Facts>[0]["card"]}
            genres={meta.genres.length ? meta.genres : data.genres}
          />
          <Scores
            id=""
            vote={meta.vote_average ?? data.rating}
            runtime={meta.runtime_min ?? data.runtime}
            age={age}
          />
        </div>
      </header>

      <section className="mc-title__cta">
        {open ? (
          <button
            type="button"
            className="mc-button mc-button--primary mc-button--block mc-button--big"
            onClick={() => setAsking(true)}
          >
            <Icon name="plus" size={20} />
            {t("media:center.ask.request")}
          </button>
        ) : (
          <button
            type="button"
            className="mc-button mc-button--block mc-button--big mc-title__stage"
            data-tone={state === "available" ? "available" : "requested"}
            onClick={() => navigate("/app/requests", { viewTransition: true })}
          >
            <Icon name={state === "available" ? "check" : "clock"} size={20} />
            {t(`media:discover.status.${state}`)}
          </button>
        )}
      </section>

      <div className="mc-segments" role="tablist" aria-label={t("media:center.title.sections")}>
        {tabs.map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={key === current}
            className="mc-segment"
            onClick={() => setTab(key)}
          >
            {key === "seasons" ? t("media:discover.seasons") : t(`media:center.title.tab.${key}`)}
          </button>
        ))}
      </div>
      <div className="mc-title__panel" role="tabpanel" key={current}>
        {current === "seasons" ? <Seasons data={data} /> : null}
        {current === "about" ? (
          <About id="" overview={meta.overview ?? data.overview ?? ""} meta={meta} info={{}} warnings={[]} />
        ) : null}
        {current === "cast" ? <Cast people={people} /> : null}
        {current === "videos" ? <VideosView extras={extras} title={data.title} /> : null}
      </div>

      <Related kind={data.kind} tmdb={data.tmdb_id} />

      {asking ? <RequestSheet details={data} onClose={() => setAsking(false)} /> : null}
    </article>
  );
}

/** A series' seasons and where each stands: in the library, asked for, or still to ask for. */
function Seasons({ data }: { data: RequestableDetails }) {
  const t = useT();
  return (
    <ul className="mc-discover__seasons">
      {data.seasons.map((season) => (
        <li key={season.number} className="mc-discover__season" data-status={season.status}>
          <span>
            <strong>{season.name ?? t("media:discover.season", { number: season.number })}</strong>
            <small>
              {[
                season.episodes ? t("media:discover.episodes", { count: season.episodes }) : null,
                season.air_date ? season.air_date.slice(0, 4) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </span>
          <span className="mc-discover__state">{t(`media:discover.status.${season.status}`)}</span>
        </li>
      ))}
    </ul>
  );
}

/** « You'll also like »: titles like this one — the library's open their page, the others theirs to ask. */
function Related({ kind, tmdb }: { kind: string; tmdb: string }) {
  const t = useT();
  const navigate = useNavigate();
  const leaving = useLeavingFlag();
  const items = (useDiscoverRelated(kind, tmdb).data ?? []).filter((item) => !item.locked).slice(0, 14);
  if (!items.length) return null;
  const open = (item: Requestable) =>
    navigate(item.object_id ? `/app/title/${item.object_id}` : `/app/discover/${item.kind}/${item.tmdb_id}`, {
      viewTransition: true,
    });
  return (
    <Track title={t("media:center.title.alike")}>
      {items.map((item) => {
        const poster = metadataImage(item.poster, "w342");
        const toAsk = !item.object_id && !item.request && item.status === "unknown";
        const goes = leaving(item.object_id);
        return (
          <button
            key={`${item.kind}-${item.tmdb_id}`}
            type="button"
            className="mc-card mc-card--outside"
            data-kind={item.kind}
            onClick={() => open(item)}
          >
            <span className="mc-card__art">
              {poster ? (
                <img src={poster} alt="" loading="lazy" decoding="async" />
              ) : (
                <span className="mc-card__placeholder">
                  <Icon name={item.kind === "movie" ? "film" : "tv"} size={32} />
                </span>
              )}
              {goes ? (
                <span className="mc-card__flag" data-tone="danger">
                  <Icon name="trash" size={11} />
                  <span>{goes}</span>
                </span>
              ) : null}
              {toAsk ? (
                <span className="mc-card__ask">
                  <Icon name="plus" size={12} />
                  {t("media:center.discover.ask")}
                </span>
              ) : null}
            </span>
            <span className="mc-card__title">{item.title}</span>
            <span className="mc-card__sub">
              {item.year ? String(item.year) : t(`media:kind.${item.kind}`)}
            </span>
          </button>
        );
      })}
    </Track>
  );
}
