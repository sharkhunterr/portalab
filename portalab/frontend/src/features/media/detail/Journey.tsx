import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useState } from "react";
import { Link, useLocation } from "react-router";
import { api } from "../../../api/client";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSlots } from "../../../shell/slots/providers";
import { useMeasures } from "../insights/api";
import { type SeriesEpisodes, useEpisodeWords } from "./episodes";

interface Torrent {
  state: string;
  progress: number;
  speed: number;
  eta_s: number | null;
  seeds: number | null;
  peers: number | null;
  /** #58: what goes out, the size, what came in, the ratio and the tracker's swarm */
  upload_speed?: number;
  size?: number | null;
  downloaded?: number | null;
  ratio?: number | null;
  swarm_seeds?: number | null;
  swarm_peers?: number | null;
}
export interface DownloadItem {
  title: string;
  season: number | null;
  episode: number | null;
  status: string;
  progress: number;
  eta: string | null;
  client: string | null;
  release: string | null;
  attention: string | null;
  messages: string[];
  size: number | null;
  torrent: Torrent | null;
}
export interface Step {
  key: string;
  status: "done" | "current" | "waiting" | "blocked" | "failed" | "upcoming";
  at?: string;
  detail?: string;
  by?: { me: boolean; name?: string | null };
  cinema?: string;
  digital?: string;
  physical?: string;
  first_aired?: string;
  next_airing?: string;
  manager?: string;
  progress?: number;
  items?: DownloadItem[];
  files?: number;
  expected?: number;
  quality?: string;
  size?: number;
  last_failure?: { at: string; detail?: string | null; release?: string | null };
}
interface Release {
  title: string;
  indexer: string | null;
  size: number | null;
  quality: string | null;
  seeders: number | null;
  approved: boolean;
  rejections: string[];
}
export interface Journey {
  kind: string;
  available: boolean;
  request: { state: string; requested_at: string } | null;
  manager: { name: string; status: string | null } | null;
  steps: Step[];
  /** issue 666: a series' (or a season's) episodes — here, missing, to come */
  episodes?: SeriesEpisodes | null;
  can_search: boolean;
  search: { at: string | null; releases: Release[] } | null;
  /** issue 498: a book's, a game's request — what the member asked and the team's word; its page once here */
  asked?: { details?: Record<string, string>; note?: string; year?: number; reason?: string | null };
  route?: string | null;
}

export const ICONS: Record<string, string> = {
  requested: "inbox",
  approved: "check",
  team: "users",
  released: "clapperboard",
  searched: "search",
  downloading: "package",
  imported: "library",
  available: "play",
};

interface StageStep {
  key: string;
  status: string;
  detail?: string;
  cinema?: string;
  digital?: string;
  physical?: string;
  first_aired?: string;
  items?: Array<{ progress?: number | null }>;
}
interface StageJourney {
  request?: { state?: string } | null;
  steps?: StageStep[];
}
export interface Stage {
  key: string;
  progress?: number;
  date?: string | undefined;
}

export const STAGE_BADGE_TONE: Record<string, string> = {
  available: "available",
  arriving: "available",
  downloading: "downloading",
  importing: "downloading",
  import_blocked: "unavailable",
  declined: "unavailable",
  failed: "unavailable",
};
export const STAGE_ICONS: Record<string, string> = {
  available: "check",
  arriving: "check",
  pending: "hourglass",
  awaiting_release: "calendar",
  searching: "search",
  downloading: "package",
  importing: "package",
  import_blocked: "blocked",
  declined: "blocked",
  failed: "blocked",
};

/** Issue 172: where a requested title stands, from its journey — the first step not done yet. */
export function stageOf(journey: StageJourney | undefined): Stage | null {
  const steps = journey?.steps ?? [];
  const at = steps.find((step) => step.status !== "done");
  if (at) {
    if (at.key === "requested" || at.key === "approved")
      return at.status === "failed"
        ? { key: at.detail === "cancelled" ? "cancelled" : at.detail === "failed" ? "failed" : "declined" }
        : { key: "pending" };
    if (at.key === "released")
      return { key: "awaiting_release", date: at.cinema ?? at.digital ?? at.physical ?? at.first_aired };
    if (at.key === "searched") return { key: "searching" };
    if (at.key === "downloading") {
      const progress = at.items?.find((item) => typeof item.progress === "number")?.progress;
      return progress == null ? { key: "downloading" } : { key: "downloading", progress };
    }
    if (at.key === "imported") return { key: at.status === "blocked" ? "import_blocked" : "importing" };
    if (at.key === "available") return { key: "importing" };
  }
  // issue 683: every step done while the catalog does not hold the title yet — its download manager imported
  // it, the media server's next sync brings it: on its way, never « waiting for approval »
  if (steps.length && !at) return { key: "arriving" };
  const state = journey?.request?.state; // no journey to tell: the request's own word, never « downloading »
  if (state === "pending" || state === "approved") return { key: "pending" };
  if (state === "processing") return { key: "searching" };
  if (state === "declined" || state === "failed" || state === "cancelled") return { key: state };
  return null;
}

/** A size in the locale's own units — empty when unknown. */
function useSize(): (bytes: number | null | undefined) => string {
  const measures = useMeasures();
  return (bytes) => (bytes ? measures.bytes(bytes) : "");
}

export function useJourney(objectId: string, enabled = true) {
  return useQuery({
    queryKey: ["media", "journey", objectId],
    enabled,
    queryFn: async () =>
      (await api.GET("/api/v1/media/{object_id}/journey", { params: { path: { object_id: objectId } } }))
        .data as unknown as Journey,
    refetchInterval: (query) =>
      (query.state.data as Journey | undefined)?.steps?.some(
        (s) => s.key === "downloading" && s.status === "current",
      )
        ? 15_000
        : false,
  });
}

const ARRIVAL_MS = 20_000;

/** Issue 683: a title just imported is asked again until the catalog holds it — « Watch » comes by itself. */
export function useArrival(objectId: string, stage: string | undefined) {
  const client = useQueryClient();
  const arriving = stage === "arriving";
  useEffect(() => {
    if (!arriving) return;
    const timer = window.setInterval(
      () => void client.invalidateQueries({ queryKey: ["media", "detail", objectId] }),
      ARRIVAL_MS,
    );
    return () => window.clearInterval(timer);
  }, [arriving, client, objectId]);
}

/** issue 498: a request of mine with no title in the catalog yet — a book, a game the team gets. */
export function useRequestJourney(requestId: string | null) {
  return useQuery({
    queryKey: ["media", "request-journey", requestId],
    enabled: Boolean(requestId),
    queryFn: async () =>
      (
        await api.GET("/api/v1/me/media/requests/{request_id}/journey", {
          params: { path: { request_id: requestId as string } },
        })
      ).data as unknown as Journey,
  });
}

/** #58: the torrent client's whole picture of a transfer — speeds both ways, seeders and leechers (and
 * the swarm), ratio, time left, size and client. */
function TorrentFacts({ torrent, item }: { torrent: Torrent; item: DownloadItem }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const swarm = (connected: number | null, total: number | null | undefined) =>
    connected === null
      ? "—"
      : total !== null && total !== undefined && total > connected
        ? t("media:journey.facts.swarm", { connected, swarm: total })
        : String(connected);
  const total = torrent.size ?? item.size;
  const size = useSize();
  // an estimate already behind us says nothing
  const ahead = item.eta ? (Date.parse(item.eta) - Date.now()) / 1000 : 0;
  const left =
    torrent.eta_s !== null ? measures.duration(torrent.eta_s) : ahead > 0 ? format.relative(ahead) : null;
  const facts: [string, string][] = [
    [t("media:journey.facts.speed"), `${measures.bytes(torrent.speed)}/s`],
    [t("media:journey.facts.upload"), `${measures.bytes(torrent.upload_speed ?? 0)}/s`],
    [t("media:journey.facts.seeds"), swarm(torrent.seeds, torrent.swarm_seeds)],
    [t("media:journey.facts.peers"), swarm(torrent.peers, torrent.swarm_peers)],
  ];
  if (torrent.ratio !== null && torrent.ratio !== undefined)
    facts.push([t("media:journey.facts.ratio"), format.number(Math.round(torrent.ratio * 100) / 100)]);
  if (left) facts.push([t("media:journey.facts.left"), left]);
  if (total)
    facts.push([
      t("media:journey.facts.size"),
      torrent.downloaded
        ? t("media:journey.facts.done", { done: size(torrent.downloaded), size: size(total) })
        : size(total),
    ]);
  if (item.client) facts.push([t("media:journey.facts.client"), item.client]);
  return (
    <>
      <span className="journey-transfer__facts">
        <span data-torrent-state={torrent.state}>{t(`media:journey.torrent.${torrent.state}`)}</span>
      </span>
      <dl className="journey-transfer__grid">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** One transfer: the manager's view (progress, release, client) and the torrent's (state, speed, peers). */
function Transfer({ item }: { item: DownloadItem }) {
  const size = useSize();
  const t = useT();
  const format = useFormat();
  const percent = Math.round((item.torrent?.progress ?? item.progress) * 100);
  const label =
    item.season !== null && item.episode !== null
      ? `S${String(item.season).padStart(2, "0")}E${String(item.episode).padStart(2, "0")} · ${item.title}`
      : item.title;
  return (
    <li className="journey-transfer" data-state={item.torrent?.state ?? item.status}>
      <span className="journey-transfer__head">
        <strong>{label}</strong>
        <span>{percent} %</span>
      </span>
      <span
        className="journey-transfer__bar"
        role="progressbar"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <span style={{ inlineSize: `${percent}%` }} />
      </span>
      {item.torrent ? (
        <TorrentFacts torrent={item.torrent} item={item} />
      ) : (
        <span className="journey-transfer__facts">
          {item.eta ? (
            <span>
              {t("media:journey.eta", { when: format.relative((Date.parse(item.eta) - Date.now()) / 1000) })}
            </span>
          ) : null}
          {item.client ? <span>{item.client}</span> : null}
          {item.size ? <span>{size(item.size)}</span> : null}
        </span>
      )}
      {item.release ? <span className="journey-transfer__release">{item.release}</span> : null}
      {item.messages.length ? (
        <ul className="journey-messages">
          {item.messages.map((message) => (
            <li key={message}>{message}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/** A step's name — issue 666: a series here in part is « Partially available ». */
export function useStepName(): (step: Step) => string {
  const t = useT();
  return (step) =>
    step.key === "available" && step.detail === "partial"
      ? t("media:journey.compact.partial")
      : t(`media:journey.step.${step.key}`);
}

const DUE_SHOWN = 12;

/** Issue 666: the episodes to come with their dates, and how many are missing, season by season. */
function EpisodesDue({ told }: { told: SeriesEpisodes }) {
  const t = useT();
  const words = useEpisodeWords();
  const seasons = new Map<number, number>();
  for (const { season } of told.missing) seasons.set(season, (seasons.get(season) ?? 0) + 1);
  if (!told.coming.length && !seasons.size) return null;
  return (
    <div className="journey-due">
      {told.coming.length ? (
        <section>
          <h4>{t("media:journey.coming")}</h4>
          <ul>
            {told.coming.slice(0, DUE_SHOWN).map((due) => (
              <li key={`${due.season}-${due.episode}`}>
                <span>
                  {t("media:center.title.season", { n: due.season })} · {words.name(due)}
                </span>
                <small>{words.when(due)}</small>
              </li>
            ))}
          </ul>
          {told.coming.length > DUE_SHOWN ? (
            <small>{t("media:journey.moreEpisodes", { count: told.coming.length - DUE_SHOWN })}</small>
          ) : null}
        </section>
      ) : null}
      {seasons.size ? (
        <section>
          <h4>{t("media:journey.missing")}</h4>
          <ul>
            {[...seasons].map(([n, count]) => (
              <li key={n}>{t("media:journey.missingSeason", { n, count })}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

export function StepText({ step }: { step: Step }) {
  const size = useSize();
  const t = useT();
  const format = useFormat();
  const date = (iso?: string) => (iso ? format.date(iso, "medium") : "");
  switch (step.key) {
    case "requested":
      return (
        <>
          {step.by?.me
            ? t("media:journey.requestedByMe")
            : step.by?.name
              ? t("media:journey.requestedBy", { name: step.by.name })
              : t("media:journey.requestedBySomeone")}
          {step.at ? ` · ${date(step.at)}` : ""}
        </>
      );
    case "approved":
      return <>{t(`media:journey.approved.${step.detail ?? step.status}`)}</>;
    case "released": {
      const facts = [
        step.cinema ? t("media:journey.cinema", { date: date(step.cinema) }) : null,
        step.digital ? t("media:journey.digital", { date: date(step.digital) }) : null,
        step.physical ? t("media:journey.physical", { date: date(step.physical) }) : null,
        step.first_aired ? t("media:journey.firstAired", { date: date(step.first_aired) }) : null,
        step.next_airing ? t("media:journey.nextAiring", { date: date(step.next_airing) }) : null,
      ].filter(Boolean);
      return (
        <>
          {t(`media:journey.released.${step.detail ?? step.status}`)}
          {facts.length ? <span className="journey-step__facts">{facts.join(" · ")}</span> : null}
        </>
      );
    }
    case "searched":
      return (
        <>
          {t(`media:journey.searched.${step.detail ?? step.status}`, { manager: step.manager ?? "" })}
          {step.last_failure ? (
            <span className="journey-step__facts">
              {t("media:journey.lastFailure", { date: date(step.last_failure.at) })}
              {step.last_failure.detail ? ` · ${step.last_failure.detail}` : ""}
            </span>
          ) : null}
        </>
      );
    case "downloading":
      return (
        <>
          {step.status === "current" || step.status === "blocked"
            ? t("media:journey.downloading.now", { percent: Math.round((step.progress ?? 0) * 100) })
            : t(`media:journey.downloading.${step.status}`)}
          {step.at ? ` · ${date(step.at)}` : ""}
        </>
      );
    case "imported":
      return <>{t(`media:journey.imported.${step.detail ?? step.status}`)}</>;
    case "team":
      return (
        <>
          {t(`media:journey.team.${step.status}`)}
          {step.at && step.status === "current" ? ` · ${date(step.at)}` : ""}
        </>
      );
    case "available":
      return (
        <>
          {step.status === "done"
            ? t("media:journey.available.done", { date: date(step.at) })
            : t("media:journey.available.upcoming")}
          {step.quality || step.size || (step.expected && step.files !== undefined) ? (
            <span className="journey-step__facts">
              {[
                step.expected
                  ? t("media:journey.episodes", { files: step.files ?? 0, expected: step.expected })
                  : null,
                step.quality,
                step.size ? size(step.size) : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
          ) : null}
        </>
      );
    default:
      return null;
  }
}

/**
 * A title's request journey (027): a horizontal timeline from the request to the library — each step
 * done, in progress, waiting, blocked (someone must act) or failed, with what explains it: release dates,
 * what the download manager says, the transfers (torrent state, speed, peers, time left), a manual import
 * to confirm, errors; and, on demand, what the indexers offer.
 */
/** issue 498: what a member asked of the team for a book, a game — its platform first — and the team's word. */
function Asked({ asked }: { asked: NonNullable<Journey["asked"]> }) {
  const t = useT();
  const details = asked.details ?? {};
  const facts: [string, string][] = [];
  for (const key of ["platform", "edition", "language"]) {
    if (details[key]) facts.push([t(`media:journey.asked.${key}`), details[key] as string]);
  }
  if (asked.note) facts.push([t("media:journey.asked.note"), `« ${asked.note} »`]);
  if (asked.reason) facts.push([t("media:journey.asked.reason"), `« ${asked.reason} »`]);
  if (!facts.length) return null;
  return (
    <dl className="journey-transfer__grid journey-asked">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function RequestJourney({
  objectId,
  requestId,
  title,
}: {
  objectId?: string | undefined;
  /** issue 498: a request of mine no title of the catalog stands for yet (a book, a game asked of the team) */
  requestId?: string | undefined;
  title?: string | undefined;
}) {
  const byObject = useJourney(objectId ?? "", Boolean(objectId));
  const byRequest = useRequestJourney(objectId ? null : (requestId ?? null));
  const data = (objectId ? byObject : byRequest).data;
  if (!data || !Array.isArray(data.steps) || !data.steps.length) return null;
  return <JourneyView data={data} objectId={objectId} title={title} />;
}

function JourneyView({
  data,
  objectId,
  title,
}: {
  data: Journey;
  objectId?: string | undefined;
  title?: string | undefined;
}) {
  const size = useSize();
  const t = useT();
  const { ai } = useSlots(); // issue 171: « where does it stand? » asked to the assistant
  const location = useLocation();
  const format = useFormat();
  const headingId = useId();
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const search = useMutation({
    mutationFn: async () =>
      (
        await api.POST("/api/v1/media/{object_id}/journey/search", {
          params: { path: { object_id: objectId as string } },
        })
      ).data as unknown as { at: string | null; releases: Release[] },
    onSuccess: () => client.invalidateQueries({ queryKey: ["media", "journey", objectId] }),
  });
  const stepName = useStepName();
  const words = useEpisodeWords();
  const releases = search.data?.releases ?? data.search?.releases ?? null;
  const active = data.steps.find((s) => ["current", "blocked", "failed", "waiting"].includes(s.status));
  const transfers = data.steps.flatMap((s) =>
    s.key === "downloading" || s.key === "imported" ? (s.items ?? []) : [],
  );
  // 027 (#22): once the title is here, its journey folds into one line — opened on demand
  const settled = data.available && !active && transfers.length === 0;
  if (settled && !open) {
    const arrived =
      data.steps.find((s) => s.key === "available")?.at ?? data.steps.find((s) => s.key === "imported")?.at;
    const byMe = Boolean(data.steps.find((s) => s.key === "requested")?.by?.me);
    const partial = Boolean(data.episodes?.partial);
    const line = words.line(data.episodes);
    return (
      <section className="media-journey" data-compact="true" aria-labelledby={headingId}>
        <div className="journey-compact">
          <span
            className="journey-step__dot"
            data-status="done"
            data-partial={partial || undefined}
            aria-hidden="true"
          >
            <Icon name={partial ? "hourglass" : "check"} size={14} />
          </span>
          <p id={headingId}>
            <strong>{t(partial ? "media:journey.compact.partial" : "media:journey.compact.here")}</strong>
            {line ? ` · ${line}` : ""}
            {arrived && !partial
              ? ` · ${t("media:journey.compact.since", { date: format.date(arrived, "medium") })}`
              : ""}
            {byMe ? ` · ${t("media:journey.compact.byYou")}` : ""}
          </p>
          <button
            type="button"
            className="ds-button ds-button--quiet"
            aria-expanded={false}
            onClick={() => setOpen(true)}
          >
            {t("media:journey.compact.show")}
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="media-journey" aria-labelledby={headingId}>
      <header className="media-journey__head">
        <h3 id={headingId}>
          <Icon name="activity" size={18} /> {t("media:journey.title")}
        </h3>
        {settled ? (
          <button
            type="button"
            className="ds-button ds-button--quiet"
            aria-expanded={true}
            onClick={() => setOpen(false)}
          >
            {t("media:journey.compact.hide")}
          </button>
        ) : ai?.available && title ? (
          <button
            type="button"
            className="ds-button ds-button--quiet"
            onClick={() => ai.open({ route: location.pathname, question: t("media:journey.ask", { title }) })}
          >
            <Icon name="sparkles" size={16} /> {t("media:journey.askButton")}
          </button>
        ) : null}
      </header>
      {/* the steps one under the other, as in the phone app: a dot each on a line lit up to the step reached,
          the step's name, then what explains it — its dates, what the download manager says */}
      <ol className="journey-line">
        {data.steps.map((step) => (
          <li
            key={step.key}
            className="journey-line__step"
            data-status={step.status}
            aria-current={step === active ? "step" : undefined}
          >
            <span className="journey-step__dot" aria-hidden="true">
              <Icon
                name={
                  step.status === "failed"
                    ? "close"
                    : step.status === "blocked"
                      ? "alert"
                      : step.status === "waiting"
                        ? "hourglass"
                        : (ICONS[step.key] ?? "check")
                }
                size={14}
              />
            </span>
            <span className="journey-line__text">
              <strong>{stepName(step)}</strong>
              <span className="visually-hidden">{t(`media:journey.status.${step.status}`)}</span>
              {step.status !== "upcoming" ? (
                <small>
                  <StepText step={step} />
                </small>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {transfers.length ? (
        <ul className="journey-transfers" aria-label={t("media:journey.transfers")}>
          {transfers.map((item) => (
            <Transfer
              key={`${item.title}-${item.season ?? ""}-${item.episode ?? ""}-${item.release ?? ""}`}
              item={item}
            />
          ))}
        </ul>
      ) : null}
      {data.episodes ? <EpisodesDue told={data.episodes} /> : null}
      {data.route ? (
        <p className="journey-now" data-status="done">
          <Link to={data.route}>{t("media:journey.open")}</Link>
        </p>
      ) : null}
      {data.asked ? <Asked asked={data.asked} /> : null}
      {data.can_search && objectId ? (
        <div className="journey-search">
          <Button variant="secondary" disabled={search.isPending} onClick={() => search.mutate()}>
            <Icon name={search.isPending ? "spinner" : "search"} size={16} />
            {search.isPending ? t("media:journey.searching") : t("media:journey.search")}
          </Button>
          <span className="admin-muted">{t("media:journey.searchHint")}</span>
          {releases ? (
            releases.length ? (
              <table className="admin-table journey-releases">
                <caption className="visually-hidden">{t("media:journey.results")}</caption>
                <thead>
                  <tr>
                    <th scope="col">{t("media:journey.release")}</th>
                    <th scope="col">{t("media:journey.quality")}</th>
                    <th scope="col" data-align="end">
                      {t("media:journey.seeders")}
                    </th>
                    <th scope="col">{t("media:journey.verdict")}</th>
                  </tr>
                </thead>
                <tbody>
                  {releases.map((r) => (
                    <tr key={`${r.title}-${r.indexer ?? ""}`} data-approved={r.approved || undefined}>
                      <td>
                        {r.title}
                        <span className="admin-muted">
                          {" "}
                          {[r.indexer, size(r.size)].filter(Boolean).join(" · ")}
                        </span>
                      </td>
                      <td>{r.quality ?? "—"}</td>
                      <td data-align="end">{r.seeders ?? "—"}</td>
                      <td>
                        {r.approved
                          ? t("media:journey.accepted")
                          : r.rejections.join(" · ") || t("media:journey.rejected")}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="journey-now" data-status="waiting">
                {t("media:journey.noResults")}
              </p>
            )
          ) : null}
          {search.data?.at || data.search?.at ? (
            <span className="admin-muted">
              {t("media:journey.searchedAt", {
                when: format.dateTime(String(search.data?.at ?? data.search?.at)),
              })}
            </span>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
