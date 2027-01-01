import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useId, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "../../../api/client";
import { requestKey } from "../../../api/requestKey";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { MemberAvatar } from "../../community/MemberFace";
import {
  imageUrl,
  type MediaCard,
  useMediaDetail,
  useNumberedCollection,
  useRequestActions,
  useSection,
  useTitleCollection,
} from "../../media/api";
import { usePlaceLabel, wordOf } from "../../media/collections/CollectionRow";
import { metadataImage, useMetadata, useStatus } from "../../media/detail/Enrichment";
import { useExtras } from "../../media/detail/Extras";
import { episodesOf, type SeriesEpisodes, seasonsOf, useEpisodeWords } from "../../media/detail/episodes";
import { STAGE_BADGE_TONE, STAGE_ICONS, stageOf, useArrival, useJourney } from "../../media/detail/Journey";
import { useReviews } from "../../media/detail/Reviews";
import { useFollows, useFollowToggle } from "../../media/feed/api";
import { useAlike, useJudge, useVerdict, type Verdict } from "../../media/taste/api";
import { embeddable, YouTubePlayer } from "../../news/YouTube";
import { useMediaTickets } from "../../support/tickets/MediaTickets";
import { CardView, Facts, Track, usePrimary } from "../shared";
import { TitleBackdrop } from "./backdrop";
import { TitleJourney } from "./journey";
import { useAgo } from "./kit";
import { TitleLeaving } from "./leaving";
import { appPersonPath, PersonFace } from "./person";
import { ReportSheet } from "./ReportSheet";
import { TitleReports } from "./reports";
import { useTrailer, useTrailerChoice } from "./trailer";
import { Progress, useApp } from "./ui";

/**
 * A title's full page in the phone app (issue 548): its backdrop, poster, facts and scores; the button that plays
 * it (or resumes, or asks for it); what I think of it (later, liked, not for me), following it, reporting a
 * problem; then its episodes, what it is about, who made it, its videos, the members' reviews, its saga and
 * titles like it — all inside the app.
 */
interface Child {
  id: string;
  kind: string;
  title: string;
  position?: number | null;
  available?: boolean | null;
  image_id?: string | null;
  overview?: string | null;
  duration_s?: number | null;
}
interface Info {
  children?: Child[];
  duration_s?: number;
  pages?: number;
  authors?: string[];
  narrators?: string[];
  publisher?: string;
  released?: string;
  platform?: string;
  series?: string;
}
const EXTRA_KINDS = new Set([
  "behind_the_scenes",
  "bloopers",
  "clip",
  "deleted",
  "featurette",
  "gameplay",
  "interview",
  "teaser",
  "trailer",
]);
type Tab = "episodes" | "about" | "cast" | "videos" | "reviews";

export function TitlePage({ scrolled }: { scrolled: boolean }) {
  const { id = "" } = useParams();
  const t = useT();
  const navigate = useNavigate();
  const detail = useMediaDetail(id);
  const meta = useMetadata(id).data ?? null;
  const info = (useSection(id, "info").data?.data ?? {}) as Info;
  const viewing = (useSection(id, "viewing").data?.data ?? {}) as {
    status?: string | null;
    percent?: number | null;
  };
  const primaryOf = usePrimary(true);
  const [tab, setTab] = useState<Tab | null>(null);
  const [report, setReport] = useState(false);
  const back = () => (window.history.length > 1 ? navigate(-1) : navigate("/app"));
  // issue 667: its trailer behind the page — paused while its videos are open below
  const choice = useTrailerChoice(detail.data?.kind);
  const extras = useExtras(id, choice.on).data;
  const trailer = useTrailer(id, extras?.background ?? [], choice, tab === "videos");

  // the poster that flew here keeps its name only for the flight
  useEffect(() => {
    for (const el of document.querySelectorAll<HTMLElement>("[style*='view-transition-name']"))
      if (!el.closest(".mc-title")) el.style.removeProperty("view-transition-name");
  }, []);

  const d = detail.data;
  if (detail.isError)
    return (
      <div className="mc-empty mc-empty--page">
        <Icon name="alert" size={32} />
        <p>{t("media:center.title.missing")}</p>
        <button type="button" className="mc-button" onClick={back}>
          {t("media:center.back")}
        </button>
      </div>
    );
  if (!d) return <div className="mc-title mc-title--loading" aria-busy="true" />;

  const card = d as unknown as MediaCard;
  const poster = imageUrl(d.image_id);
  const backdrops = meta
    ? [meta.backdrop, ...meta.backdrops].flatMap((ref) => metadataImage(ref, "w1280") ?? [])
    : [];
  const hasEpisodes = d.kind === "series" || d.kind === "season";
  // issue 620: a book's people when no provider tells a cast — its narrators (a full cast, for an audio drama) as
  // the cast, its authors below
  const people = meta?.people?.length
    ? meta.people
    : [
        ...(info.narrators ?? []).map((name) => ({ name, department: "cast" })),
        ...(info.authors ?? []).map((name) => ({
          name,
          department: "writing",
          role: t("media:center.about.authors"),
        })),
      ];
  const tabs: Tab[] = [
    ...(hasEpisodes ? (["episodes"] as Tab[]) : []),
    "about",
    ...(people.length ? (["cast"] as Tab[]) : []),
    "videos",
    "reviews",
  ];
  const current = tab && tabs.includes(tab) ? tab : (tabs[0] ?? "about");
  const genres = meta?.genres?.length ? meta.genres : (d.genres ?? []);
  const facts = [d.year ? String(d.year) : null, t(`media:kind.${d.kind}`)].filter(Boolean).join(" · ");

  return (
    <article className="mc-title" data-kind={d.kind} aria-labelledby="mc-title-name">
      <TitleBackdrop
        key={d.id}
        images={backdrops.length ? backdrops : poster ? [poster] : []}
        blur={!backdrops.length && d.kind !== "episode"}
        trailer={trailer}
      />
      <div className="mc-title__bar" data-scrolled={scrolled || undefined}>
        <button type="button" className="mc-icon-button" aria-label={t("media:center.back")} onClick={back}>
          <Icon name="chevron-left" size={22} />
        </button>
        <span className="mc-title__bar-name" aria-hidden="true">
          {d.title}
        </span>
        <span className="mc-title__bar-end">
          {trailer.controls}
          {typeof navigator.share === "function" ? (
            <button
              type="button"
              className="mc-icon-button"
              aria-label={t("media:center.title.share")}
              onClick={() =>
                void navigator.share({ title: d.title, url: window.location.href }).catch(() => {})
              }
            >
              <Icon name="share" size={19} />
            </button>
          ) : null}
        </span>
      </div>

      <header className="mc-title__head">
        {poster ? <img className="mc-title__poster" src={poster} alt="" data-kind={d.kind} /> : null}
        <div className="mc-title__heading">
          {d.parent_id ? (
            <button
              type="button"
              className="mc-title__parent"
              onClick={() => navigate(`/app/title/${d.parent_id}`)}
            >
              <Icon name="chevron-left" size={14} />
              {t("media:center.title.parent")}
            </button>
          ) : null}
          <h1 id="mc-title-name">{d.title}</h1>
          {meta?.tagline ? <p className="mc-title__tagline">{meta.tagline}</p> : null}
          <Facts card={card} genres={genres} />
          <Scores
            id={id}
            vote={meta?.vote_average ?? null}
            runtime={meta?.runtime_min ?? (info.duration_s ? Math.round(info.duration_s / 60) : null)}
            age={d.age_rating?.age ?? d.age ?? null}
          />
        </div>
      </header>

      <section className="mc-title__cta">
        <PrimaryAction
          id={id}
          card={card}
          available={d.available !== false}
          requested={Boolean(d.requested)}
          percent={viewing.status === "in_progress" ? (viewing.percent ?? 0) : 0}
          seen={viewing.status === "seen"}
          primary={
            hasEpisodes
              ? {
                  label: t("media:center.episodes"),
                  icon: "tv",
                  run: () => {
                    setTab("episodes");
                    revealPanel();
                  },
                }
              : primaryOf(card)
          }
        />
        <Actions id={id} title={d.title} onReport={() => setReport(true)} />
        <TitleLeaving id={id} title={d.title} />
        <TitleJourney id={id} title={d.title} />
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
            {t(`media:center.title.tab.${key}`)}
          </button>
        ))}
      </div>
      <div className="mc-title__panel" role="tabpanel" key={current}>
        {current === "episodes" ? (
          <Episodes id={id} kind={d.kind} position={d.position ?? null} info={info} />
        ) : null}
        {current === "about" ? (
          <About
            id={id}
            overview={meta?.overview ?? d.overview ?? ""}
            meta={meta}
            info={info}
            warnings={d.age_rating?.warnings ?? []}
          />
        ) : null}
        {current === "about" ? (
          <TitleReports id={id} className="mc-reports--flush mc-title__reports" />
        ) : null}
        {current === "cast" ? <Cast people={people} /> : null}
        {current === "videos" ? <Videos id={id} title={d.title} /> : null}
        {current === "reviews" ? <ReviewsPanel id={id} /> : null}
      </div>

      <Saga id={id} />
      <Alike id={id} />

      {report ? (
        <ReportSheet
          objectId={id}
          title={d.title}
          poster={poster}
          facts={facts}
          onClose={() => setReport(false)}
        />
      ) : null}
    </article>
  );
}

/** Bring the sections up under the page's bar (the segmented control stays in sight above them). */
function revealPanel() {
  const segments = document.querySelector<HTMLElement>(".mc-title .mc-segments");
  const stage = segments?.closest<HTMLElement>(".mc");
  if (!segments || !stage) return;
  const bar = document.querySelector<HTMLElement>(".mc-title__bar")?.offsetHeight ?? 0;
  const top = stage.scrollTop + segments.getBoundingClientRect().top - stage.getBoundingClientRect().top;
  stage.scrollTo({ top: Math.max(0, top - bar - 8), behavior: "smooth" });
}

// --- the head: scores, the first action, what I think of it ---------------------------------------------
function duration(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m ? `${h} h ${String(m).padStart(2, "0")}` : `${h} h`;
}

/** Its scores: the providers' vote, the members' (a library title), its length and age rating — a number
 *  (« 12+ ») or a certification as told (« PG-13 »). */
export function Scores({
  id,
  vote,
  runtime,
  age,
}: {
  id: string;
  vote: number | null;
  runtime: number | null;
  age: number | string | null;
}) {
  const t = useT();
  const format = useFormat();
  const reviews = useReviews(id).data;
  const items: ReactNode[] = [];
  if (vote)
    items.push(
      <span key="vote" className="mc-score" title={t("media:center.title.vote")}>
        <Icon name="star" size={14} />
        {format.number(Math.round(vote * 10) / 10)}
        <small>/10</small>
      </span>,
    );
  if (reviews?.count)
    items.push(
      <span key="members" className="mc-score mc-score--members">
        <Icon name="users" size={14} />
        {format.number(Math.round((reviews.average ?? 0) * 10) / 10)}
        <small>/5 · {t("media:center.title.reviewsCount", { count: reviews.count })}</small>
      </span>,
    );
  if (runtime)
    items.push(
      <span key="runtime" className="mc-score mc-score--plain">
        <Icon name="clock" size={14} />
        {duration(runtime)}
      </span>,
    );
  // 0 is « for everyone » (TP), not unknown
  if (age != null && age !== "")
    items.push(
      <span
        key="age"
        className="mc-age"
        title={typeof age === "number" ? t("media:age.label", { age }) : undefined}
      >
        {typeof age === "number" ? (age ? `${age}+` : t("media:center.title.allAges")) : age}
      </span>,
    );
  return items.length ? <p className="mc-scores">{items}</p> : null;
}

function PrimaryAction({
  id,
  card,
  available,
  requested,
  percent,
  seen,
  primary,
}: {
  id: string;
  card: MediaCard;
  available: boolean;
  requested: boolean;
  percent: number;
  seen: boolean;
  primary: ReturnType<ReturnType<typeof usePrimary>>;
}) {
  const t = useT();
  const format = useFormat();
  const { submit } = useRequestActions();
  const [key] = useState(() => requestKey());
  const journey = useJourney(id, !available).data;
  useArrival(id, available ? undefined : stageOf(journey)?.key);
  if (!available) {
    // issue 620: asked already (by me or someone else) — where it stands, never a second « Request »
    const stage = journey?.request || requested || submit.isSuccess ? stageOf(journey) : null;
    if (stage || requested || submit.isSuccess) {
      const key = stage?.key ?? "pending";
      return (
        <button
          type="button"
          className="mc-button mc-button--block mc-button--big mc-title__stage"
          data-tone={STAGE_BADGE_TONE[key] ?? "requested"}
          onClick={() => document.getElementById("mc-journey")?.scrollIntoView({ behavior: "smooth" })}
        >
          <Icon name={STAGE_ICONS[key] ?? "clock"} size={20} />
          {key === "awaiting_release" && !stage?.date
            ? t("media:center.title.requested")
            : t(`media:myRequests.stage.${key}`, {
                percent: Math.round((stage?.progress ?? 0) * 100),
                date: stage?.date ? format.date(stage.date.slice(0, 10), "medium") : "",
              })}
        </button>
      );
    }
    return (
      <button
        type="button"
        className="mc-button mc-button--primary mc-button--block mc-button--big"
        disabled={submit.isPending}
        onClick={() => submit.mutate({ object_id: id, idempotency_key: key, is4k: false })}
      >
        <Icon name="plus" size={20} />
        {t("media:center.title.request")}
      </button>
    );
  }
  if (!primary) return null;
  const resuming = percent > 1 && percent < 97 && (card.kind === "movie" || card.kind === "episode");
  return (
    <div className="mc-title__play">
      <button
        type="button"
        className="mc-button mc-button--primary mc-button--block mc-button--big"
        onClick={primary.run}
      >
        <Icon name={primary.icon} size={22} />
        {resuming ? t("media:center.title.resume") : primary.label}
        {seen ? <span className="mc-seen">{t("media:center.title.seen")}</span> : null}
      </button>
      {resuming ? (
        <span className="mc-title__resume">
          <Progress
            percent={percent}
            label={t("media:center.title.progress", { percent: Math.round(percent) })}
          />
          <small>{t("media:center.title.progress", { percent: Math.round(percent) })}</small>
        </span>
      ) : null}
    </div>
  );
}

function Actions({ id, title, onReport }: { id: string; title: string; onReport: () => void }) {
  const t = useT();
  const verdict = useVerdict(id).data ?? null;
  const judge = useJudge();
  const follows = useFollows();
  const follow = useFollowToggle();
  const following = Boolean(follows.data?.some((f) => f.kind === "title" && f.ref === id));
  const open = useMediaTickets(id).data?.open ?? 0; // the reports still open on it, on the button
  const say = (next: Verdict) => judge.mutate({ objectId: id, verdict: verdict === next ? null : next });
  const items: { key: string; icon: string; on: boolean; label: string; run: () => void }[] = [
    {
      key: "later",
      icon: "bookmark",
      on: verdict === "later",
      label: t("media:center.act.later"),
      run: () => say("later"),
    },
    {
      key: "like",
      icon: "thumbs-up",
      on: verdict === "like",
      label: t("media:center.act.like"),
      run: () => say("like"),
    },
    {
      key: "dislike",
      icon: "thumbs-down",
      on: verdict === "dislike",
      label: t("media:center.act.dislike"),
      run: () => say("dislike"),
    },
    {
      key: "follow",
      icon: following ? "bell-ring" : "bell",
      on: following,
      label: t("media:center.act.follow"),
      run: () => follow.mutate({ kind: "title", ref: id, on: !following }),
    },
    { key: "report", icon: "warning", on: false, label: t("media:center.act.report"), run: onReport },
  ];
  return (
    <fieldset className="mc-actions">
      <legend className="mc-sr">{t("media:center.act.label", { title })}</legend>
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className="mc-action"
          aria-pressed={item.key === "report" ? undefined : item.on}
          data-key={item.key}
          onClick={item.run}
        >
          <span className="mc-action__icon">
            <Icon name={item.icon} size={20} />
            {item.key === "report" && open ? (
              <span className="mc-action__count" aria-hidden="true">
                {open > 9 ? "9+" : open}
              </span>
            ) : null}
          </span>
          <span>
            {item.label}
            {item.key === "report" && open ? (
              <span className="visually-hidden">, {t("support:media.openBadge", { count: open })}</span>
            ) : null}
          </span>
        </button>
      ))}
    </fieldset>
  );
}

// --- the panels ---------------------------------------------------------------------------------------------
function Episodes({
  id,
  kind,
  position,
  info,
}: {
  id: string;
  kind: string;
  position: number | null;
  info: Info;
}) {
  const t = useT();
  const told = useJourney(id).data?.episodes; // issue 666: what is missing, what is to come
  const seasons = (kind === "series" ? seasonsOf(info.children ?? [], told) : []).map((s) => ({
    ...s,
    key: s.id ?? `season-${s.position}`,
  }));
  const [season, setSeason] = useState<string | null>(null);
  const first = seasons.find((s) => (s.position ?? 0) > 0) ?? seasons[0];
  const chosen =
    kind === "season" ? { key: id, id, position } : (seasons.find((s) => s.key === season) ?? first);
  return (
    <div className="mc-episodes">
      {seasons.length > 1 ? (
        <fieldset className="mc-chips">
          <legend className="mc-sr">{t("media:center.title.seasons")}</legend>
          {seasons.map((s) => (
            <button
              key={s.key}
              type="button"
              aria-pressed={s.key === chosen?.key}
              className="mc-chip"
              onClick={() => setSeason(s.key)}
            >
              {s.position === 0
                ? t("media:center.title.specials")
                : s.position
                  ? t("media:center.title.season", { n: s.position })
                  : s.child?.title}
            </button>
          ))}
        </fieldset>
      ) : null}
      {chosen ? (
        <EpisodeList
          seasonId={chosen.id}
          season={chosen.position}
          own={kind === "season" ? info.children : undefined}
          told={told}
        />
      ) : (
        <p className="mc-muted">{t("media:center.title.noEpisodes")}</p>
      )}
    </div>
  );
}

function EpisodeList({
  seasonId,
  season,
  own,
  told,
}: {
  /** ``null``: a season the library has nothing of yet */
  seasonId: string | null;
  season: number | null;
  own?: Child[] | undefined;
  told: SeriesEpisodes | null | undefined;
}) {
  const t = useT();
  const words = useEpisodeWords();
  const navigate = useNavigate();
  const section = useSection(seasonId ?? "", "info");
  const episodes = episodesOf(own ?? ((section.data?.data ?? {}) as Info).children ?? [], told, season);
  if (section.isPending && seasonId && !own)
    return (
      <ul className="mc-episode-list" aria-busy="true">
        {[0, 1, 2].map((n) => (
          <li key={n} className="mc-episode mc-episode--ghost" />
        ))}
      </ul>
    );
  if (!episodes.length) return <p className="mc-muted">{t("media:center.title.noEpisodes")}</p>;
  return (
    <ul className="mc-episode-list">
      {episodes.map(({ key, child: episode, due }) => {
        if (!episode)
          return due ? (
            <li key={key} className="mc-episode" data-due>
              <span className="mc-episode__art" aria-hidden="true">
                <Icon name="calendar" size={22} />
              </span>
              <span className="mc-episode__text">
                <strong>{words.name(due)}</strong>
                <small>{words.when(due)}</small>
              </span>
            </li>
          ) : null;
        const still = imageUrl(episode.image_id);
        const available = episode.available !== false;
        return (
          <li key={key} className="mc-episode" data-available={available || undefined}>
            <button
              type="button"
              className="mc-episode__art"
              aria-label={t("media:center.title.playEpisode", { title: episode.title })}
              disabled={!available}
              onClick={() => navigate(`/app/watch/${episode.id}`)}
            >
              {still ? <img src={still} alt="" loading="lazy" /> : <Icon name="tv" size={24} />}
              {available ? (
                <span className="mc-episode__play" aria-hidden="true">
                  <Icon name="play" size={16} />
                </span>
              ) : null}
            </button>
            <button
              type="button"
              className="mc-episode__text"
              onClick={() => navigate(`/app/title/${episode.id}`)}
            >
              <strong>
                {episode.position ? `${episode.position}. ` : ""}
                {episode.title}
              </strong>
              <small>
                {[
                  episode.duration_s ? duration(Math.round(episode.duration_s / 60)) : null,
                  available ? null : due ? words.when(due) : t("media:center.unavailable"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
              {episode.overview ? <span className="mc-episode__overview">{episode.overview}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function About({
  id,
  overview,
  meta,
  info,
  warnings,
}: {
  id: string;
  overview: string;
  meta: ReturnType<typeof useMetadata>["data"];
  info: Info;
  warnings: string[];
}) {
  const t = useT();
  const format = useFormat();
  const [more, setMore] = useState(false);
  const statusOf = useStatus();
  const placeLabel = usePlaceLabel();
  const collection = useNumberedCollection(id);
  const word = collection ? wordOf(collection) : "series";
  const ownPlace = collection?.items.find((item) => item.id === id)?.position;
  const rows: [string, ReactNode][] = [];
  const add = (key: string, value: ReactNode) => {
    if (value) rows.push([t(`media:center.about.${key}`), value]);
  };
  // issue 620: an author, a narrator — their page in the app
  const people = (names: string[] | undefined) =>
    names?.length
      ? names.map((name, index) => (
          <span key={name}>
            {index ? ", " : null}
            <PersonLink name={name} />
          </span>
        ))
      : null;
  const released = meta?.release_date ?? info.released;
  if (released) {
    const date = new Date(released);
    add("released", Number.isNaN(date.getTime()) ? released : format.date(date));
  }
  if (meta?.runtime_min) add("runtime", duration(meta.runtime_min));
  add("authors", people(info.authors));
  // a full cast: the first few here, everyone under « Cast »
  const narrators = info.narrators ?? [];
  add(
    "narrators",
    narrators.length > 3 ? (
      <>
        {people(narrators.slice(0, 3))}
        {` +${narrators.length - 3}`}
      </>
    ) : (
      people(narrators)
    ),
  );
  add("publisher", info.publisher);
  // issue 624: its own number in its series or saga, beside the series' name
  const place = placeLabel(word, ownPlace);
  add("series", info.series ? (place ? `${info.series} · ${place}` : info.series) : null);
  add("platform", info.platform);
  if (info.pages) add("pages", format.number(info.pages));
  add("studios", (meta?.studios ?? []).slice(0, 3).join(", "));
  add("networks", (meta?.networks ?? []).slice(0, 3).join(", "));
  add("countries", (meta?.countries ?? []).map(format.country).join(", "));
  add("languages", (meta?.languages ?? []).join(", "));
  if (meta?.seasons) add("seasons", format.number(meta.seasons));
  if (meta?.episodes) add("episodes", format.number(meta.episodes));
  if (meta?.budget) add("budget", format.number(meta.budget));
  add("status", statusOf(meta?.status));
  return (
    <div className="mc-about">
      {overview ? (
        <div className="mc-about__overview">
          <p data-open={more || undefined}>{overview}</p>
          {overview.length > 280 ? (
            <button type="button" className="mc-link" onClick={() => setMore((v) => !v)}>
              {more ? t("media:center.about.less") : t("media:center.about.more")}
            </button>
          ) : null}
        </div>
      ) : null}
      {warnings.length ? (
        <p className="mc-about__warnings">
          <Icon name="warning" size={16} />
          {warnings.join(" · ")}
        </p>
      ) : null}
      {rows.length ? (
        <dl className="mc-about__facts">
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {meta?.keywords?.length ? (
        <div className="mc-tags">
          {meta.keywords.slice(0, 14).map((word) => (
            <span key={word} className="mc-tag">
              {word}
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}

export function Cast({
  people,
}: {
  people: { name: string; role?: string | null; department?: string | null; image?: string | null }[];
}) {
  const t = useT();
  const navigate = useNavigate();
  const cast = people.filter((p) => p.department === "cast").slice(0, 24);
  const crew = new Map<string, string[]>();
  for (const person of people.filter((p) => p.department !== "cast").slice(0, 12)) {
    const role = person.role ?? t("media:center.about.crew");
    crew.set(role, [...(crew.get(role) ?? []), person.name]);
  }
  return (
    <div className="mc-cast">
      {cast.length ? (
        <div className="mc-cast__row">
          {cast.map((person) => (
            <button
              key={`${person.name}-${person.role ?? ""}`}
              type="button"
              className="mc-person"
              onClick={() => navigate(appPersonPath(person.name), { viewTransition: true })}
            >
              <span className="mc-person__face">
                <PersonFace
                  name={person.name}
                  image={person.image}
                  fallback={<Icon name="user" size={22} />}
                />
              </span>
              <strong>{person.name}</strong>
              {person.role ? <small>{person.role}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
      {crew.size ? (
        <dl className="mc-about__facts">
          {[...crew].map(([role, names]) => (
            <div key={role}>
              <dt>{role}</dt>
              <dd>
                {names.map((name, index) => (
                  <span key={name}>
                    {index ? ", " : null}
                    <PersonLink name={name} />
                  </span>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}

/** A name that opens the person's page in the app. */
function PersonLink({ name }: { name: string }) {
  const navigate = useNavigate();
  return (
    <button
      type="button"
      className="mc-link mc-personlink"
      onClick={() => navigate(appPersonPath(name), { viewTransition: true })}
    >
      {name}
    </button>
  );
}

function Videos({ id, title }: { id: string; title: string }) {
  return <VideosView extras={useExtras(id).data} title={title} />;
}

/** A title's videos (played here, or on YouTube when it cannot be embedded) and its pictures. */
export function VideosView({
  extras,
  title,
}: {
  extras: ReturnType<typeof useExtras>["data"];
  title: string;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [playing, setPlaying] = useState<number | null>(null);
  const videos = extras?.videos ?? [];
  const images = extras?.images ?? [];
  if (!extras) return <p className="mc-muted">…</p>;
  if (!videos.length && !images.length) return <p className="mc-muted">{t("media:center.title.noVideos")}</p>;
  const video = videos.find((v) => v.index === playing);
  return (
    <div className="mc-videos">
      {video ? (
        <div className="mc-videos__player">
          {video.youtube ? <YouTubePlayer id={video.youtube} title={video.name || title} /> : null}
        </div>
      ) : null}
      <div className="mc-videos__list">
        {videos.map((v) => {
          const external = v.youtube && !embeddable();
          const body = (
            <>
              <span className="mc-videos__thumb">
                {v.picture ? <img src={v.picture} alt="" loading="lazy" /> : null}
                <span className="mc-episode__play" aria-hidden="true">
                  <Icon name={external ? "external" : "play"} size={16} />
                </span>
              </span>
              <strong>{v.name || t("media:center.title.trailer")}</strong>
              <small>{t(`media:extras.kind.${EXTRA_KINDS.has(v.kind) ? v.kind : "other"}`)}</small>
            </>
          );
          return external ? (
            <a
              key={v.index}
              className="mc-videos__item"
              href={`https://www.youtube.com/watch?v=${v.youtube}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              {body}
            </a>
          ) : (
            <button
              key={v.index}
              type="button"
              className="mc-videos__item"
              aria-current={v.index === playing || undefined}
              onClick={() =>
                // a media server's extra plays in the app's player, over the whole screen (``play`` is the
                // portal's player route, not a video file — issue 620: it showed a broken video)
                v.play && !v.youtube
                  ? navigate(`/app${v.play}`, { viewTransition: true })
                  : setPlaying(v.index)
              }
            >
              {body}
            </button>
          );
        })}
      </div>
      {images.length ? (
        <div className="mc-gallery">
          {images.slice(0, 12).map((image) => (
            <img key={image.index} src={image.preview} alt="" loading="lazy" />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Stars({ rating, size = 13 }: { rating: number; size?: number }) {
  const t = useT();
  return (
    <span
      className="mc-review__stars"
      role="img"
      aria-label={t("media:center.reviews.stars", { count: rating })}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" size={size} className={n <= Math.round(rating) ? "is-on" : ""} />
      ))}
    </span>
  );
}

/** Issue 620: the reviews — the average on top, mine as a card (edit, delete) rather than a form left open, the
 *  members' below with their faces. */
function ReviewsPanel({ id }: { id: string }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const field = useId();
  const client = useQueryClient();
  const reviews = useReviews(id).data;
  const [editing, setEditing] = useState(false);
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState("");
  const [removing, setRemoving] = useState(false);
  const refresh = () => client.invalidateQueries({ queryKey: ["media", "reviews", id] });
  const save = useMutation({
    mutationFn: async () => {
      const { error } = await api.PUT("/api/v1/media/{object_id}/reviews/mine", {
        params: { path: { object_id: id } },
        body: { rating, ...(comment.trim() ? { comment: comment.trim() } : {}) },
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refresh();
      setEditing(false);
    },
  });
  const remove = useMutation({
    mutationFn: async () => {
      const { error } = await api.DELETE("/api/v1/media/{object_id}/reviews/mine", {
        params: { path: { object_id: id } },
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refresh();
      setRemoving(false);
      setRating(0);
      setComment("");
    },
  });
  if (!reviews) return <p className="mc-muted">…</p>;
  const mine = reviews.mine;
  const edit = () => {
    setRating(mine?.rating ?? 0);
    setComment(mine?.comment ?? "");
    setEditing(true);
  };
  const form = reviews.can_review && (!mine || editing);
  return (
    <div className="mc-reviews">
      {reviews.count && reviews.average != null ? (
        <div className="mc-reviews__score">
          <strong>{format.number(Math.round(reviews.average * 10) / 10)}</strong>
          <span>
            <Stars rating={reviews.average} size={16} />
            <small>{t("media:center.reviews.count", { count: reviews.count })}</small>
          </span>
        </div>
      ) : null}
      {mine && !editing ? (
        <article className="mc-review mc-review--mine" aria-label={t("media:center.reviews.give")}>
          <span className="mc-review__head">
            <strong>{t("media:center.reviews.give")}</strong>
            <Stars rating={mine.rating} />
            <small>{ago(mine.at)}</small>
          </span>
          {mine.comment ? <p>{mine.comment}</p> : null}
          <span className="mc-review__actions">
            <button type="button" className="mc-chip" onClick={edit}>
              <Icon name="edit" size={15} />
              {t("media:center.reviews.edit")}
            </button>
            <button
              type="button"
              className="mc-chip"
              data-danger={removing || undefined}
              disabled={remove.isPending}
              onClick={() => (removing ? remove.mutate() : setRemoving(true))}
            >
              <Icon name="trash" size={15} />
              {removing ? t("media:center.reviews.removeConfirm") : t("media:center.reviews.remove")}
            </button>
          </span>
        </article>
      ) : form ? (
        <form
          className="mc-review-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (rating) save.mutate();
          }}
        >
          <fieldset className="mc-stars">
            <legend>{mine ? t("media:center.reviews.change") : t("media:center.reviews.give")}</legend>
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={n <= rating}
                aria-label={t("media:center.reviews.stars", { count: n })}
                onClick={() => setRating(n)}
              >
                <Icon name="star" size={28} />
              </button>
            ))}
          </fieldset>
          <label className="mc-field" htmlFor={field}>
            <span className="mc-sr">{t("media:center.reviews.comment")}</span>
            <textarea
              id={field}
              rows={2}
              maxLength={2000}
              value={comment}
              placeholder={t("media:center.reviews.comment")}
              onChange={(event) => setComment(event.target.value)}
            />
          </label>
          <span className="mc-review-form__actions">
            {editing ? (
              <button type="button" className="mc-button" onClick={() => setEditing(false)}>
                {t("media:center.reviews.cancel")}
              </button>
            ) : null}
            <button
              type="submit"
              className="mc-button mc-button--primary"
              disabled={!rating || save.isPending}
            >
              <Icon name="send" size={18} />
              {t("media:center.reviews.send")}
            </button>
          </span>
        </form>
      ) : reviews.reviewable && !mine ? (
        <p className="mc-muted">{t("media:center.reviews.after")}</p>
      ) : null}
      {reviews.items.length ? (
        <section className="mc-reviews__others" aria-label={t("media:center.reviews.others")}>
          <h2 className="mc-row__title">{t("media:center.reviews.others")}</h2>
          <ul className="mc-review-list">
            {reviews.items.map((review, index) => {
              const name = review.author ?? t("media:center.reviews.anonymous");
              return (
                // biome-ignore lint/suspicious/noArrayIndexKey: reviews carry no id
                <li key={index} className="mc-review">
                  <span className="mc-review__head">
                    <MemberAvatar
                      id={review.author_id ?? `anonymous-${index}`}
                      name={name}
                      anonymous={!review.author_id}
                      size="sm"
                    />
                    <span className="mc-review__who">
                      <strong>{name}</strong>
                      <Stars rating={review.rating} />
                    </span>
                    {review.at ? <small>{ago(review.at)}</small> : null}
                  </span>
                  {review.comment ? <p>{review.comment}</p> : null}
                </li>
              );
            })}
          </ul>
        </section>
      ) : !mine ? (
        <p className="mc-muted">{t("media:center.reviews.none")}</p>
      ) : null}
    </div>
  );
}

// --- after the panels: its saga, titles like it ----------------------------------------------------------
function Saga({ id }: { id: string }) {
  const { open } = useApp();
  const format = useFormat();
  const placeLabel = usePlaceLabel();
  const collection = useNumberedCollection(id);
  const items = (collection?.items ?? []).filter((c) => c.id && c.id !== id);
  if (!collection || !items.length) return null;
  const word = wordOf(collection);
  return (
    <Track title={collection.name}>
      {items.map((c) => {
        // issue 624: which one comes first — its number in the series or the saga, on its poster
        const label = placeLabel(word, c.position);
        return (
          <CardView
            key={c.id}
            card={c as unknown as MediaCard}
            variant="app"
            place={label && c.position != null ? { figure: format.number(c.position), label } : undefined}
            onFocus={() => {}}
            onOpen={(card, el) => open(card, el)}
          />
        );
      })}
    </Track>
  );
}

/** Issue 620: the titles nearest to this one (not my taste's picks, the same on every page) — its saga left
 *  to the row above. */
function Alike({ id }: { id: string }) {
  const t = useT();
  const { open } = useApp();
  const saga = new Set((useTitleCollection(id).data?.items ?? []).map((c) => c.id));
  const near = useAlike(id).data ?? [];
  const items = (near as unknown as MediaCard[]).filter((c) => c.id !== id && !saga.has(c.id)).slice(0, 14);
  if (!items.length) return null;
  return (
    <Track title={t("media:center.title.alike")}>
      {items.map((c) => (
        <CardView
          key={c.id}
          card={c}
          variant="app"
          onFocus={() => {}}
          onOpen={(card, el) => open(card, el)}
        />
      ))}
    </Track>
  );
}
