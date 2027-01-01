import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "../../../api/client";
import { requestKey } from "../../../api/requestKey";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSite } from "../../../shell/site/site";
import { MemberAvatar } from "../../community/MemberFace";
import {
  imageUrl,
  type MediaCard,
  useMediaDetail,
  useNumberedCollection,
  useRequestActions,
  useSection,
  useShelf,
} from "../../media/api";
import { usePlaceLabel, wordOf } from "../../media/collections/CollectionRow";
import { type Metadata, metadataImage, useMetadata, useStatus } from "../../media/detail/Enrichment";
import { type ExtraVideo, useExtras } from "../../media/detail/Extras";
import { episodesOf, type SeriesEpisodes, seasonsOf, useEpisodeWords } from "../../media/detail/episodes";
import { STAGE_ICONS, stageOf, useArrival, useJourney } from "../../media/detail/Journey";
import { useLeavingFlag } from "../../media/detail/Leaving";
import { useReviews } from "../../media/detail/Reviews";
import { useFollows, useFollowToggle } from "../../media/feed/api";
import { toggle as toggleBook, useListenValue } from "../../media/listen/store";
import { useAlike, useJudge, useVerdict, type Verdict } from "../../media/taste/api";
import { embeddable, YouTubePlayer } from "../../news/YouTube";
import { TitleBackdrop } from "../app/backdrop";
import { PersonFace } from "../app/person";
import { useTrailer, useTrailerChoice } from "../app/trailer";
import { Progress, useProgress } from "../app/ui";
import { CardView, type Resume, usePrimary } from "../shared";
import { useSpatialNav } from "../spatial";
import { familyOf, useTvKinds } from "./kinds";
import { useReveal, useTvBack, useTvOpen, useTvPlace } from "./nav";
import { Block, Cards, lengthOf, Scores, TextDialog, TvDialog, Words } from "./parts";

/**
 * Issue 672 — a title's page on the TV: everything the portal knows of it, for a remote. Its head fills the
 * screen (backdrops or its trailer, its scores, who made it, what I can do with it); below, one row after the
 * other: its episodes, its cast, the members' reviews, its videos, its saga, titles like it, the other facts.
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
type Over = { kind: "overview" } | { kind: "rate" } | { kind: "video"; video: ExtraVideo };
const LONG_TEXT = 260;
const JOBS: Record<string, string> = {
  Director: "director",
  Creator: "creator",
  Screenplay: "screenplay",
  Writer: "writer",
  "Original Music Composer": "composer",
  Producer: "producer",
};

export function TvTitle() {
  const { id = "" } = useParams();
  return <TitleScreen key={id} id={id} />; // another title starts afresh
}

function TitleScreen({ id }: { id: string }) {
  const t = useT();
  const site = useSite();
  const root = useRef<HTMLDivElement>(null);
  const back = useTvBack();
  const [over, setOver] = useState<Over | null>(null);
  const [past, setPast] = useState(false); // the head left: the picture steps back behind the rows
  const detail = useMediaDetail(id);
  const meta = useMetadata(id).data ?? null;
  const info = (useSection(id, "info").data?.data ?? {}) as Info;
  const reviews = useReviews(id).data ?? null;
  const d = detail.data;
  const series = d?.kind === "series" || d?.kind === "season";
  const journey = useJourney(id, Boolean(d) && (series || d?.available === false)).data;
  useArrival(id, d?.available === false ? stageOf(journey)?.key : undefined);
  const choice = useTrailerChoice(d?.kind);
  const extras = useExtras(id).data;
  const trailer = useTrailer(id, extras?.background ?? [], choice, Boolean(over) || past);
  const reveal = useReveal(root, 0.2);
  useSpatialNav(root, { enabled: !over, onBack: back, reveal });
  useTvPlace(root, ".tv-title__actions [data-id='play']", reveal);

  if (detail.isError)
    return (
      <div ref={root} className="mc tv-page tv-title" data-variant="tv">
        <p className="mc-muted">{t("media:center.title.missing")}</p>
        <div className="tv-title__actions">
          <button type="button" data-nav className="mc-button" onClick={back}>
            {t("media:center.back")}
          </button>
        </div>
      </div>
    );
  if (!d) return <div ref={root} className="mc tv-title" data-variant="tv" aria-busy="true" />;

  const poster = imageUrl(d.image_id);
  const backdrops = meta
    ? [meta.backdrop, ...meta.backdrops].flatMap((ref) => metadataImage(ref, "w1280") ?? [])
    : [];
  const overview = meta?.overview ?? d.overview ?? "";
  return (
    <div
      ref={root}
      className="mc tv-title"
      data-variant="tv"
      data-kind={d.kind}
      data-past={past || undefined}
      onScroll={(event) => setPast(event.currentTarget.scrollTop > 120)}
    >
      <div className="tv-title__stage" aria-hidden="true">
        <TitleBackdrop
          images={backdrops.length ? backdrops : poster ? [poster] : []}
          blur={!backdrops.length && d.kind !== "episode"}
          trailer={trailer}
        />
        <span className="tv-title__veil" />
      </div>
      <Head
        id={id}
        card={d as unknown as MediaCard}
        detail={d}
        meta={meta}
        info={info}
        overview={overview}
        reviews={reviews}
        told={journey?.episodes}
        stage={d.available === false ? journey : undefined}
        videos={extras?.videos ?? []}
        onOver={setOver}
      />
      {series ? (
        <Episodes id={id} kind={d.kind} position={d.position ?? null} info={info} told={journey?.episodes} />
      ) : null}
      <People meta={meta} info={info} />
      <Reviews reviews={reviews} site={site.name ?? ""} onRate={() => setOver({ kind: "rate" })} />
      <Videos videos={extras?.videos ?? []} onPlay={(video) => setOver({ kind: "video", video })} />
      <Saga id={id} kind={d.kind} />
      <Alike id={id} kind={d.kind} />
      <Facts id={id} meta={meta} info={info} warnings={d.age_rating?.warnings ?? []} />

      {over?.kind === "overview" ? (
        <TextDialog title={d.title} text={overview} onClose={() => setOver(null)} />
      ) : null}
      {over?.kind === "rate" ? (
        <RateDialog id={id} title={d.title} mine={reviews?.mine ?? null} onClose={() => setOver(null)} />
      ) : null}
      {over?.kind === "video" && over.video.youtube ? (
        <TvDialog label={over.video.name || d.title} onClose={() => setOver(null)} wide>
          <YouTubePlayer id={over.video.youtube} title={over.video.name || d.title} />
          <button type="button" data-nav className="mc-button" onClick={() => setOver(null)}>
            <Icon name="close" size={20} />
            {t("media:center.close")}
          </button>
        </TvDialog>
      ) : null}
    </div>
  );
}

// --- the head --------------------------------------------------------------------------------------------
type Detail = NonNullable<ReturnType<typeof useMediaDetail>["data"]>;
type ReviewsData = ReturnType<typeof useReviews>["data"];
type JourneyData = ReturnType<typeof useJourney>["data"];

function Head({
  id,
  card,
  detail,
  meta,
  info,
  overview,
  reviews,
  told,
  stage,
  videos,
  onOver,
}: {
  id: string;
  card: MediaCard;
  detail: Detail;
  meta: Metadata | null;
  info: Info;
  overview: string;
  reviews: ReviewsData;
  told: SeriesEpisodes | null | undefined;
  stage: JourneyData;
  videos: ExtraVideo[];
  onOver: (over: Over) => void;
}) {
  const t = useT();
  const words = useEpisodeWords();
  const leaving = useLeavingFlag()(id);
  const poster = imageUrl(card.image_id);
  const available = detail.available !== false;
  const line = words.line(told);
  const long = overview.length > LONG_TEXT;
  // a series has no length of its own: the one of the episode offered
  const next = useNextEpisode(id, card, detail.position ?? null, info, told);
  const seconds = info.duration_s ?? next?.episode.duration_s;
  const minutes = meta?.runtime_min ?? (seconds ? Math.round(seconds / 60) : null);
  return (
    <header className="tv-title__head" data-block="head" data-row="head">
      {poster ? <img className="tv-title__poster" src={poster} alt="" data-kind={card.kind} /> : null}
      <div className="tv-title__text">
        <h1>{card.title}</h1>
        {meta?.tagline ? <p className="tv-title__tagline">{meta.tagline}</p> : null}
        <Scores
          vote={meta?.vote_average ?? card.rating}
          votes={meta?.vote_count}
          members={reviews?.count ? reviews.average : card.members}
          reviews={reviews?.count || undefined}
          minutes={minutes}
          age={detail.age_rating?.age ?? card.age}
        />
        <Words
          card={card}
          meta={meta}
          genres={detail.genres}
          released={meta?.release_date ?? info.released ?? null}
        />
        {line || leaving ? (
          <p className="tv-title__state">
            {line ? (
              <span>
                <Icon name="calendar" size={18} />
                {line}
              </span>
            ) : null}
            {leaving ? (
              <span className="tv-leaving">
                <Icon name="trash" size={18} />
                {leaving}
              </span>
            ) : null}
          </p>
        ) : null}
        {overview ? (
          long ? (
            <button
              type="button"
              data-nav
              data-id="overview"
              className="tv-title__overview"
              aria-label={`${t("media:center.about.more")} — ${overview}`}
              onClick={() => onOver({ kind: "overview" })}
            >
              <span>{overview}</span>
            </button>
          ) : (
            <p className="tv-title__overview">
              <span>{overview}</span>
            </p>
          )
        ) : null}
        <Credits meta={meta} info={info} />
        <div className="tv-title__actions" data-track>
          {available ? (
            <Play id={id} card={card} next={next} />
          ) : (
            <Ask id={id} stage={stage} detail={detail} />
          )}
          <Actions id={id} card={card} detail={detail} videos={videos} reviews={reviews} onOver={onOver} />
        </div>
      </div>
    </header>
  );
}

/** Who made it and who plays in it, in two lines. */
function Credits({ meta, info }: { meta: Metadata | null; info: Info }) {
  const t = useT();
  const people = meta?.people ?? [];
  const named = (role: string) => [
    ...new Set(people.filter((p) => p.role === role && p.department !== "cast").map((p) => p.name)),
  ];
  const cast = people.filter((p) => p.department === "cast").map((p) => p.name);
  const lead = named("Director").length ? "Director" : "Creator";
  const lines: [string, string[]][] = [
    [t(`media:enriched.job.${JOBS[lead]}`), named(lead).slice(0, 3)],
    [t("media:center.about.authors"), (info.authors ?? []).slice(0, 3)],
    [t("media:center.about.narrators"), (info.narrators ?? []).slice(0, 3)],
    [t("media:enriched.cast"), cast.slice(0, 4)],
  ];
  const shown = lines.filter(([, names]) => names.length);
  if (!shown.length) return null;
  return (
    <dl className="tv-title__credits">
      {shown.map(([label, names]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{names.join(", ")}</dd>
        </div>
      ))}
    </dl>
  );
}

function Primary({ icon, children, run }: { icon: string; children: ReactNode; run: () => void }) {
  return (
    <button type="button" data-nav data-id="play" className="mc-button mc-button--primary" onClick={run}>
      <Icon name={icon} size={22} />
      {children}
    </button>
  );
}

const underWay = (resume: Resume | undefined) => Boolean(resume && resume.percent > 1 && resume.percent < 97);

/** The button that plays it: where I stopped (and from the start beside it), a series' next episode, or what its
 *  kind calls for. */
function Play({ id, card, next }: { id: string; card: MediaCard; next: ReturnType<typeof useNextEpisode> }) {
  const t = useT();
  const navigate = useNavigate();
  const primary = usePrimary("tv")(card);
  const progress = useProgress().data;
  const listening = useListenValue((s) => (s.objectId === id ? (s.playing ? "on" : "paused") : null));
  if (card.kind === "series" || card.kind === "season") {
    if (!next) return null;
    const { episode, season, begun } = next;
    const place = { season: season ?? 1, episode: episode.position ?? 1 };
    return (
      <Primary icon="play" run={() => navigate(`/tv/watch/${episode.id}${begun ? "?start=resume" : ""}`)}>
        {episode.position == null
          ? t("media:center.watch")
          : t(begun ? "media:center.tv.resumeEpisode" : "media:center.tv.playEpisode", place)}
      </Primary>
    );
  }
  if (card.kind === "audiobook" && listening)
    return (
      <Primary icon={listening === "on" ? "pause" : "play"} run={() => toggleBook()}>
        {t(listening === "on" ? "media:listen.pause" : "media:listen.play")}
      </Primary>
    );
  if (!primary) return null;
  const resume = progress?.[id];
  if ((card.kind === "movie" || card.kind === "episode") && resume && underWay(resume))
    return (
      <>
        <span className="tv-title__resume">
          <Primary icon="play" run={() => navigate(`/tv/watch/${id}?start=resume`)}>
            {t("media:center.title.resume")}
            {resume.left && resume.left >= 60 ? (
              <small>{t("media:center.resume.left", { time: lengthOf(Math.round(resume.left / 60)) })}</small>
            ) : null}
          </Primary>
          <Progress
            percent={resume.percent}
            label={t("media:center.title.progress", { percent: Math.round(resume.percent) })}
          />
        </span>
        <Act
          icon="replay"
          label={t("media:center.tv.restart")}
          run={() => navigate(`/tv/watch/${id}?start=0`)}
        />
      </>
    );
  return (
    <Primary icon={primary.icon} run={primary.run}>
      {primary.label}
    </Primary>
  );
}

/** A series' episode to play: the one begun, else the first one here of the season to start with. */
function useNextEpisode(
  id: string,
  card: MediaCard,
  position: number | null,
  info: Info,
  told: SeriesEpisodes | null | undefined,
) {
  const progress = useProgress().data;
  const start = useStartSeason(id, card.kind, card.title, position, info, told);
  const section = useSection(card.kind === "series" ? (start?.id ?? "") : "", "info");
  const own = card.kind === "season" ? info : ((section.data?.data ?? {}) as Info);
  const episodes = (own.children ?? []).filter((c) => c.kind === "episode" && c.available !== false);
  const begun = episodes.find((e) => underWay(progress?.[e.id]));
  const episode = begun ?? episodes[0];
  return episode ? { episode, begun: Boolean(begun), season: start?.position ?? null } : null;
}

/** The season to open on: the one of the episode I am at (« Continue »), else the first one with something. */
function useStartSeason(
  id: string,
  kind: string,
  title: string,
  position: number | null,
  info: Info,
  told: SeriesEpisodes | null | undefined,
): { id: string | null; position: number | null } | null {
  const shelf = useShelf("continue", undefined, kind === "series");
  if (kind === "season") return { id, position };
  if (kind !== "series") return null;
  const seasons = seasonsOf(info.children ?? [], told);
  const at = ((shelf.data?.items ?? []) as MediaCard[]).find(
    (c) => c.kind === "episode" && c.title === title,
  );
  const season = Number(/^S(\d+)/.exec(at?.episode ?? "")?.[1] ?? Number.NaN);
  return (
    seasons.find((s) => s.position === season) ??
    seasons.find((s) => (s.position ?? 0) > 0 && s.child && s.child.available !== false) ??
    seasons.find((s) => (s.position ?? 0) > 0) ??
    seasons[0] ??
    null
  );
}

/** Not here: where the request stands, or the button to ask for it. */
function Ask({ id, stage: journey, detail }: { id: string; stage: JourneyData; detail: Detail }) {
  const t = useT();
  const format = useFormat();
  const { submit } = useRequestActions();
  const [key] = useState(() => requestKey());
  const asked = Boolean(journey?.request || detail.requested || submit.isSuccess);
  if (!asked)
    return (
      <button
        type="button"
        data-nav
        data-id="play"
        className="mc-button mc-button--primary"
        aria-disabled={submit.isPending || undefined}
        onClick={() => {
          if (!submit.isPending) submit.mutate({ object_id: id, idempotency_key: key, is4k: false });
        }}
      >
        <Icon name="plus" size={22} />
        {t("media:center.title.request")}
      </button>
    );
  const stage = stageOf(journey);
  const at = stage?.key ?? "pending";
  return (
    <button type="button" data-nav data-id="play" className="mc-button" aria-disabled="true">
      <Icon name={STAGE_ICONS[at] ?? "clock"} size={22} />
      {at === "awaiting_release" && !stage?.date
        ? t("media:center.title.requested")
        : t(`media:myRequests.stage.${at}`, {
            percent: Math.round((stage?.progress ?? 0) * 100),
            date: stage?.date ? format.date(stage.date.slice(0, 10), "medium") : "",
          })}
    </button>
  );
}

/** A small round button; its words unfold when the remote is on it. */
function Act({
  icon,
  label,
  run,
  on,
}: {
  icon: string;
  label: string;
  run: () => void;
  /** a choice kept (liked, followed…) */
  on?: boolean;
}) {
  return (
    <button type="button" data-nav data-id={icon} className="tv-act" aria-pressed={on} onClick={run}>
      <Icon name={icon} size={22} />
      <span>{label}</span>
    </button>
  );
}

/** The video to show first of a title: its trailer, one that plays here. */
const playable = (video: ExtraVideo) => Boolean(video.play) || Boolean(video.youtube && embeddable());
/** A media server's own video, in the TV's player. */
const playerOf = (video: ExtraVideo) =>
  video.play && !video.youtube ? video.play.replace(/^\/media\/([^/?]+)\/watch/, "/tv/watch/$1") : null;

function Actions({
  id,
  card,
  detail,
  videos,
  reviews,
  onOver,
}: {
  id: string;
  card: MediaCard;
  detail: Detail;
  videos: ExtraVideo[];
  reviews: ReviewsData;
  onOver: (over: Over) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const verdict = useVerdict(id).data ?? null;
  const judge = useJudge();
  const follows = useFollows();
  const follow = useFollowToggle();
  const following = Boolean(follows.data?.some((f) => f.kind === "title" && f.ref === id));
  const say = (next: Verdict) => judge.mutate({ objectId: id, verdict: verdict === next ? null : next });
  const trailer = videos.find((v) => v.kind === "trailer" && playable(v)) ?? videos.find(playable);
  const mine = reviews?.mine?.rating;
  return (
    <>
      {detail.parent_id ? (
        <Act
          icon="tv"
          label={t("media:center.title.parent")}
          run={() => navigate(`/tv/title/${detail.parent_id}`)}
        />
      ) : null}
      {trailer ? (
        <Act
          icon="clapperboard"
          label={t("media:center.title.trailer")}
          run={() => {
            const player = playerOf(trailer);
            if (player) navigate(player);
            else onOver({ kind: "video", video: trailer });
          }}
        />
      ) : null}
      <Act
        icon="bookmark"
        label={t("media:center.act.later")}
        on={verdict === "later"}
        run={() => say("later")}
      />
      <Act
        icon="thumbs-up"
        label={t("media:center.act.like")}
        on={verdict === "like"}
        run={() => say("like")}
      />
      <Act
        icon="thumbs-down"
        label={t("media:center.act.dislike")}
        on={verdict === "dislike"}
        run={() => say("dislike")}
      />
      {reviews?.can_review || mine ? (
        <Act
          icon="star"
          label={mine ? t("media:center.tv.myRating", { rating: mine }) : t("media:center.tv.rate")}
          on={Boolean(mine)}
          run={() => onOver({ kind: "rate" })}
        />
      ) : null}
      {card.kind === "series" || card.kind === "movie" ? (
        <Act
          icon={following ? "bell-ring" : "bell"}
          label={t(following ? "media:follow.following" : "media:center.act.follow")}
          on={following}
          run={() => follow.mutate({ kind: "title", ref: id, on: !following })}
        />
      ) : null}
    </>
  );
}

// --- its episodes ----------------------------------------------------------------------------------------
function Episodes({
  id,
  kind,
  position,
  info,
  told,
}: {
  id: string;
  kind: string;
  position: number | null;
  info: Info;
  told: SeriesEpisodes | null | undefined;
}) {
  const t = useT();
  const navigate = useNavigate();
  const words = useEpisodeWords();
  const progress = useProgress().data;
  const title = useMediaDetail(id).data?.title ?? "";
  const start = useStartSeason(id, kind, title, position, info, told);
  const [picked, setPicked] = useState<string | null>(null);
  const seasons = (kind === "series" ? seasonsOf(info.children ?? [], told) : []).map((s) => ({
    ...s,
    key: s.id ?? `season-${s.position}`,
  }));
  const chosen =
    kind === "season"
      ? { id, position, key: id }
      : (seasons.find((s) => s.key === picked) ??
        seasons.find((s) => s.position === start?.position) ??
        null);
  const section = useSection(kind === "season" ? "" : (chosen?.id ?? ""), "info");
  const episodes = episodesOf(
    (kind === "season" ? info.children : ((section.data?.data ?? {}) as Info).children) ?? [],
    told,
    // a season's journey tells its own episodes only
    chosen?.position ?? (told?.coming[0] ?? told?.missing[0])?.season,
  );
  if (!chosen) return null;
  return (
    <Block title={t("media:center.episodes")} className="tv-episodes">
      {seasons.length > 1 ? (
        <fieldset className="tv-chips" data-track>
          <legend className="mc-sr">{t("media:center.title.seasons")}</legend>
          {seasons.map((s) => (
            <button
              key={s.key}
              type="button"
              data-nav
              data-id={s.key}
              className="mc-chip"
              aria-pressed={s.key === chosen.key}
              onClick={() => setPicked(s.key)}
              onFocus={() => setPicked(s.key)}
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
      <ol className="tv-episodes__row" data-track key={chosen.key}>
        {episodes.map(({ key, child: episode, due }) => {
          if (!episode)
            return due ? (
              <li key={key}>
                {/* nothing to play yet, but the remote goes through it: the row scrolls to the last one */}
                <button type="button" data-nav data-id={key} className="mc-tv-episode" aria-disabled="true">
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
          const resume = progress?.[episode.id];
          return (
            <li key={key}>
              <button
                type="button"
                data-nav
                data-episode
                data-id={episode.id}
                className="mc-tv-episode"
                aria-disabled={!available || undefined}
                onClick={() => {
                  if (available)
                    navigate(`/tv/watch/${episode.id}${underWay(resume) ? "?start=resume" : ""}`);
                }}
              >
                <span className="mc-tv-episode__still">
                  {still ? <img src={still} alt="" loading="lazy" /> : <Icon name="tv" size={28} />}
                  {available ? (
                    <span className="mc-card__play" aria-hidden="true">
                      <Icon name="play" size={18} />
                    </span>
                  ) : null}
                  {resume && underWay(resume) ? (
                    <span className="mc-card__progress" aria-hidden="true">
                      <span style={{ inlineSize: `${resume.percent}%` }} />
                    </span>
                  ) : null}
                </span>
                <strong>
                  {episode.position ? `${episode.position}. ` : ""}
                  {episode.title}
                </strong>
                <small>
                  {[
                    episode.duration_s ? lengthOf(Math.round(episode.duration_s / 60)) : null,
                    available ? null : due ? words.when(due) : t("media:center.unavailable"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
                {episode.overview ? <span className="tv-episode__overview">{episode.overview}</span> : null}
              </button>
            </li>
          );
        })}
      </ol>
      {!episodes.length && !section.isFetching ? (
        <p className="mc-muted tv-block__text">{t("media:center.title.noEpisodes")}</p>
      ) : null}
    </Block>
  );
}

// --- who made it -----------------------------------------------------------------------------------------
interface Face {
  key: string;
  name: string;
  role: string | null;
  image: string | null;
}

/** Its cast, then its crew — a person once, with all they did; a book's authors and narrators. */
function People({ meta, info }: { meta: Metadata | null; info: Info }) {
  const t = useT();
  const navigate = useNavigate();
  const faces = useMemo(() => {
    const known = meta?.people.length
      ? meta.people.map((p) => ({
          name: p.name,
          image: p.image,
          cast: p.department === "cast",
          role: p.role && JOBS[p.role] ? t(`media:enriched.job.${JOBS[p.role]}`) : p.role,
        }))
      : [
          ...(info.authors ?? []).map((name) => ({ name, role: t("media:center.about.authors") })),
          ...(info.narrators ?? []).map((name) => ({ name, role: t("media:center.about.narrators") })),
        ].map((p) => ({ ...p, image: null, cast: true }));
    const out = new Map<string, Face>();
    for (const p of [
      ...known.filter((k) => k.cast).slice(0, 24),
      ...known.filter((k) => !k.cast).slice(0, 12),
    ]) {
      const same = out.get(p.name);
      if (!same) out.set(p.name, { key: p.name, name: p.name, role: p.role, image: p.image });
      else if (p.role && !same.role?.split(" · ").includes(p.role))
        same.role = [same.role, p.role].filter(Boolean).join(" · ");
    }
    return [...out.values()];
  }, [meta, info, t]);
  if (!faces.length) return null;
  return (
    <Block title={t("media:center.title.tab.cast")}>
      <div className="tv-people" data-track>
        {faces.map((person) => (
          <button
            key={person.key}
            type="button"
            data-nav
            data-id={person.key}
            className="tv-person"
            onClick={() => navigate(`/tv/person/${encodeURIComponent(person.name)}`)}
          >
            <span className="tv-person__face">
              <PersonFace name={person.name} image={person.image} fallback={<Icon name="user" size={36} />} />
            </span>
            <strong>{person.name}</strong>
            {person.role ? <small>{person.role}</small> : null}
          </button>
        ))}
      </div>
    </Block>
  );
}

// --- the members' reviews ----------------------------------------------------------------------------------
function Stars({ rating, size = 18 }: { rating: number; size?: number }) {
  const t = useT();
  return (
    <span
      className="tv-stars"
      role="img"
      aria-label={t("media:center.reviews.stars", { count: Math.round(rating) })}
    >
      {[1, 2, 3, 4, 5].map((n) => (
        <Icon key={n} name="star" size={size} className={n <= Math.round(rating) ? "is-on" : ""} />
      ))}
    </span>
  );
}

function Reviews({ reviews, site, onRate }: { reviews: ReviewsData; site: string; onRate: () => void }) {
  const t = useT();
  const format = useFormat();
  if (!reviews || (!reviews.reviewable && !reviews.count)) return null;
  const mine = reviews.mine;
  const day = (iso: string | null | undefined) => (iso ? format.date(iso, "medium") : "");
  return (
    <Block title={t("media:center.tv.reviews", { site })}>
      <div className="tv-reviews" data-track>
        <button
          type="button"
          data-nav
          data-id="mine"
          className="tv-review tv-review--sum"
          aria-disabled={!reviews.can_review && !mine ? true : undefined}
          onClick={() => {
            if (reviews.can_review || mine) onRate();
          }}
        >
          {reviews.count && reviews.average != null ? (
            <>
              <strong className="tv-review__average">
                {format.number(Math.round(reviews.average * 10) / 10)}
                <small>/5</small>
              </strong>
              <Stars rating={reviews.average} />
              <small>{t("media:center.reviews.count", { count: reviews.count })}</small>
            </>
          ) : (
            <strong>{t("media:center.reviews.none")}</strong>
          )}
          <span className="tv-review__act">
            {mine
              ? t("media:center.tv.myRating", { rating: mine.rating })
              : t(reviews.can_review ? "media:center.tv.rate" : "media:center.reviews.after")}
          </span>
        </button>
        {[
          ...(mine ? [{ name: t("media:center.reviews.give"), id: null, ...mine }] : []),
          ...reviews.items.map((r) => ({
            name: r.author ?? t("media:center.reviews.anonymous"),
            id: r.author_id ?? null,
            rating: r.rating,
            comment: r.comment,
            at: r.at,
          })),
        ].map((review, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: reviews carry no id
          <article key={index} data-nav tabIndex={-1} className="tv-review">
            <header>
              {review.id ? <MemberAvatar id={review.id} name={review.name} size="sm" /> : null}
              <strong>{review.name}</strong>
              <small>{day(review.at)}</small>
            </header>
            <Stars rating={review.rating} />
            {review.comment ? <p>{review.comment}</p> : null}
          </article>
        ))}
      </div>
    </Block>
  );
}

/** My rating with the remote: five stars, one press; what I wrote elsewhere stays. */
function RateDialog({
  id,
  title,
  mine,
  onClose,
}: {
  id: string;
  title: string;
  mine: { rating: number; comment?: string | null } | null;
  onClose: () => void;
}) {
  const t = useT();
  const client = useQueryClient();
  const [at, setAt] = useState(mine?.rating ?? 0);
  const save = useMutation({
    mutationFn: async (rating: number | null) => {
      const path = { object_id: id };
      const { error } =
        rating === null
          ? await api.DELETE("/api/v1/media/{object_id}/reviews/mine", { params: { path } })
          : await api.PUT("/api/v1/media/{object_id}/reviews/mine", {
              params: { path },
              body: { rating, ...(mine?.comment ? { comment: mine.comment } : {}) },
            });
      if (error) throw error;
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["media", "reviews", id] });
      onClose();
    },
  });
  return (
    <TvDialog label={t("media:center.tv.rate")} onClose={onClose}>
      <h2>{title}</h2>
      <p className="mc-muted">{t("media:center.reviews.give")}</p>
      <fieldset className="tv-rate">
        <legend className="mc-sr">{t("media:center.tv.rate")}</legend>
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            data-nav
            data-first={n === (mine?.rating ?? 3) || undefined}
            data-on={n <= at || undefined}
            aria-pressed={n === mine?.rating}
            aria-label={t("media:center.reviews.stars", { count: n })}
            onFocus={() => setAt(n)}
            onMouseEnter={() => setAt(n)}
            onClick={() => {
              if (!save.isPending) save.mutate(n);
            }}
          >
            <Icon name="star" size={46} />
          </button>
        ))}
      </fieldset>
      {save.isError ? (
        <p role="alert" className="mc-error">
          {t("media:center.me.saveFailed")}
        </p>
      ) : null}
      {mine ? (
        <button type="button" data-nav className="mc-button" onClick={() => save.mutate(null)}>
          <Icon name="trash" size={20} />
          {t("media:center.reviews.remove")}
        </button>
      ) : null}
    </TvDialog>
  );
}

// --- its videos, its saga, titles like it, every other fact ---------------------------------------------------
const VIDEO_KINDS = new Set([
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

function Videos({ videos, onPlay }: { videos: ExtraVideo[]; onPlay: (video: ExtraVideo) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const shown = videos.filter(playable); // one that only opens on YouTube's site is of no use to a remote
  if (!shown.length) return null;
  return (
    <Block title={t("media:center.title.tab.videos")}>
      <div className="tv-episodes__row" data-track>
        {shown.map((video) => (
          <button
            key={video.index}
            type="button"
            data-nav
            data-id={`video-${video.index}`}
            className="mc-tv-episode"
            onClick={() => {
              const player = playerOf(video);
              if (player) navigate(player);
              else onPlay(video);
            }}
          >
            <span className="mc-tv-episode__still">
              {video.picture ? (
                <img src={video.picture} alt="" loading="lazy" />
              ) : (
                <Icon name="film" size={28} />
              )}
              <span className="mc-card__play" aria-hidden="true">
                <Icon name="play" size={18} />
              </span>
            </span>
            <strong>{video.name || t("media:center.title.trailer")}</strong>
            <small>{t(`media:extras.kind.${VIDEO_KINDS.has(video.kind) ? video.kind : "other"}`)}</small>
          </button>
        ))}
      </div>
    </Block>
  );
}

/** The kinds hidden on the TV stay out of these rows, unless they are this title's own. */
function useShown(kind: string) {
  const { shows } = useTvKinds();
  return (card: Pick<MediaCard, "kind">) => shows(card.kind) || familyOf(card.kind) === familyOf(kind);
}

function Saga({ id, kind }: { id: string; kind: string }) {
  const format = useFormat();
  const open = useTvOpen();
  const placeLabel = usePlaceLabel();
  const shown = useShown(kind);
  const collection = useNumberedCollection(id);
  const items = (collection?.items ?? []).filter((c) => c.id && c.id !== id && shown(c));
  if (!collection || !items.length) return null;
  const word = wordOf(collection);
  return (
    <Block title={collection.name}>
      <div className="mc-row__track">
        {items.map((c) => {
          const label = placeLabel(word, c.position);
          return (
            <CardView
              key={c.id}
              card={c as unknown as MediaCard}
              variant="tv"
              place={label && c.position != null ? { figure: format.number(c.position), label } : undefined}
              onFocus={() => {}}
              onOpen={(card, from) => open(card, from)}
            />
          );
        })}
      </div>
    </Block>
  );
}

function Alike({ id, kind }: { id: string; kind: string }) {
  const t = useT();
  const shown = useShown(kind);
  const saga = new Set((useNumberedCollection(id)?.items ?? []).map((c) => c.id));
  const near = (useAlike(id).data ?? []) as unknown as MediaCard[];
  return (
    <Cards
      title={t("media:center.title.alike")}
      cards={near.filter((c) => c.id !== id && !saga.has(c.id) && shown(c)).slice(0, 16)}
    />
  );
}

function Facts({
  id,
  meta,
  info,
  warnings,
}: {
  id: string;
  meta: Metadata | null;
  info: Info;
  warnings: string[];
}) {
  const t = useT();
  const format = useFormat();
  const placeLabel = usePlaceLabel();
  const statusOf = useStatus();
  const collection = useNumberedCollection(id);
  const place = collection
    ? placeLabel(wordOf(collection), collection.items.find((item) => item.id === id)?.position)
    : null;
  const rows: [string, string][] = [];
  const add = (label: string, value: string | null | undefined | false) => {
    if (value) rows.push([label, value]);
  };
  const about = (key: string) => t(`media:center.about.${key}`);
  const dollars = (value: number | null | undefined) => (value ? `${format.number(value)} $` : null);
  const released = meta?.release_date ?? info.released;
  const date = released ? new Date(released) : null;
  add(about("released"), date && !Number.isNaN(date.getTime()) ? format.date(date, "long") : released);
  add(about("runtime"), meta?.runtime_min ? lengthOf(meta.runtime_min) : null);
  for (const role of Object.keys(JOBS)) {
    const names = [...new Set((meta?.people ?? []).filter((p) => p.role === role).map((p) => p.name))];
    add(t(`media:enriched.job.${JOBS[role]}`), names.slice(0, 4).join(", "));
  }
  add(about("authors"), info.authors?.join(", "));
  add(about("narrators"), info.narrators?.slice(0, 6).join(", "));
  add(about("publisher"), info.publisher);
  add(about("series"), info.series ? [info.series, place].filter(Boolean).join(" · ") : null);
  add(about("platform"), info.platform);
  add(about("pages"), info.pages ? format.number(info.pages) : null);
  add(about("seasons"), meta?.seasons ? format.number(meta.seasons) : null);
  add(about("episodes"), meta?.episodes ? format.number(meta.episodes) : null);
  add(about("studios"), meta?.studios.slice(0, 4).join(", "));
  add(about("networks"), meta?.networks.slice(0, 4).join(", "));
  add(about("countries"), meta?.countries.map(format.country).join(", "));
  add(about("languages"), meta?.languages.join(", "));
  add(t("media:enriched.budget"), dollars(meta?.budget));
  add(t("media:enriched.revenue"), dollars(meta?.revenue));
  add(about("status"), statusOf(meta?.status));
  if (!rows.length && !warnings.length) return null;
  return (
    <Block title={t("media:center.title.tab.about")}>
      {/* in reach of the remote, or the page's end could not be read */}
      <article
        data-nav
        data-id="facts"
        tabIndex={-1}
        className="tv-facts"
        aria-label={t("media:center.title.tab.about")}
      >
        <dl>
          {rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        {warnings.length ? (
          <p>
            <Icon name="warning" size={18} />
            {warnings.join(" · ")}
          </p>
        ) : null}
        {meta?.keywords.length ? (
          <ul className="tv-facts__words">
            {meta.keywords.slice(0, 16).map((word) => (
              <li key={word}>{word}</li>
            ))}
          </ul>
        ) : null}
      </article>
    </Block>
  );
}
