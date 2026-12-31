import { useDeferredValue, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  AdminEmpty,
  AdminSection,
  AdminStats,
  AdminToolbar,
  KeyValues,
  SearchBox,
} from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import { CATEGORIES, PERIODS, useMeasures } from "../../media/insights/api";
import { KIND_ICONS, Poster } from "../../media/MediaGrid";
import {
  historyOf,
  type Play,
  type PlayFilters,
  type Stream,
  usePlay,
  usePlayStreams,
  usePlays,
  usePresence,
} from "./api";
import { posterOf } from "./Playing";
import { Actions, MessageMember, QuickLink, useAgo } from "./parts";
import { StreamLine, useStreamFacts } from "./Stream";

const COLUMNS = 7;
const pick = (value: string | null, among: readonly string[], fallback: string) =>
  value && among.includes(value) ? value : fallback;

/** A play's title as one says it: the series, then « S01E02 · Lies ». */
export function sayPlay(play: Pick<Play, "title" | "parent_title" | "episode">) {
  return {
    main: play.parent_title ?? play.title,
    sub: play.parent_title ? [play.episode, play.title].filter(Boolean).join(" · ") : null,
  };
}

/** Issue 671 — every play the sources told, as a table whose lines unfold on all that is known of them. */
export function PlayHistory() {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const [params, setParams] = useSearchParams();
  const members = usePresence(useHasPermission("users.manage"));
  const filters: PlayFilters = {
    period: pick(params.get("period"), PERIODS, "30d"),
    category: pick(params.get("category"), CATEGORIES, "all"),
    member: params.get("member") ?? "",
    q: params.get("q") ?? "",
  };
  const asked = useDeferredValue(filters.q);
  const query = usePlays({ ...filters, q: asked.trim() });
  const set = (key: keyof PlayFilters, value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      { replace: true },
    );
  const streams = usePlayStreams(query.data?.pages ?? []);
  const totals = query.data?.pages[0]?.totals;
  const rows = (query.data?.pages ?? []).flatMap((page) => page.items);
  const known = (members.data ?? []).map((m) => ({
    id: m.id,
    name: m.display_name ?? m.login ?? m.id.slice(0, 8),
  }));
  return (
    <>
      {totals ? (
        <AdminStats
          label={t("admin:board.plays.figures")}
          stats={[
            {
              key: "plays",
              icon: "circle-play",
              label: t("admin:board.plays.count"),
              value: format.number(totals.plays),
            },
            {
              key: "time",
              icon: "clock",
              label: t("admin:board.plays.time"),
              value: measures.duration(totals.seconds),
            },
            {
              key: "titles",
              icon: "film",
              label: t("admin:board.plays.titles"),
              value: format.number(totals.titles),
            },
            {
              key: "members",
              icon: "users",
              label: t("admin:board.plays.members"),
              value: format.number(totals.members),
            },
          ]}
        />
      ) : null}
      <AdminSection
        span="full"
        icon="clock"
        title={t("admin:board.plays.title")}
        description={t("admin:board.plays.hint")}
        flush
      >
        <div className="board-filters">
          <AdminToolbar>
            <SearchBox
              label={t("admin:board.plays.search")}
              value={filters.q}
              onChange={(value) => set("q", value)}
            />
            <SelectField
              label={t("admin:board.member")}
              value={filters.member}
              onChange={(event) => set("member", event.target.value)}
            >
              <option value="">{t("admin:board.plays.everyone")}</option>
              {known
                .sort((a, b) => a.name.localeCompare(b.name))
                .map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              <option value="unknown">{t("admin:board.unlinked")}</option>
            </SelectField>
            <SelectField
              label={t("admin:board.plays.kind")}
              value={filters.category}
              onChange={(event) => set("category", event.target.value)}
            >
              {CATEGORIES.map((key) => (
                <option key={key} value={key}>
                  {t(`media:insights.categories.${key}`)}
                </option>
              ))}
            </SelectField>
            <SelectField
              label={t("admin:board.plays.period")}
              value={filters.period}
              onChange={(event) => set("period", event.target.value)}
            >
              {PERIODS.map((key) => (
                <option key={key} value={key}>
                  {t(`media:insights.periods.${key}`)}
                </option>
              ))}
            </SelectField>
          </AdminToolbar>
        </div>
        {query.isPending ? <FunctionalState state="loading" /> : null}
        {query.isError && !rows.length ? (
          <FunctionalState state="unavailable" onRetry={() => query.refetch()} />
        ) : null}
        {query.data && !rows.length ? <AdminEmpty icon="clock" title={t("admin:board.plays.none")} /> : null}
        {rows.length ? (
          <div className="admin-table-wrap">
            <table className="admin-table board-plays" aria-label={t("admin:board.plays.title")}>
              <thead>
                <tr>
                  <th scope="col">
                    <span className="visually-hidden">{t("admin:board.plays.details")}</span>
                  </th>
                  <th scope="col">{t("admin:board.plays.what")}</th>
                  <th scope="col">{t("admin:board.member")}</th>
                  <th scope="col">{t("admin:board.plays.when")}</th>
                  <th scope="col">{t("admin:board.plays.watched")}</th>
                  <th scope="col">{t("admin:board.plays.on")}</th>
                  <th scope="col" data-align="end">
                    <span className="visually-hidden">{t("core:bulk.actions")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((play) => (
                  <PlayRow key={play.id} play={play} stream={streams.get(play.id)} />
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {query.hasNextPage ? (
          <div className="board-foot">
            <Button
              variant="secondary"
              onClick={() => query.fetchNextPage()}
              disabled={query.isFetchingNextPage}
            >
              {t("admin:board.plays.more")}
            </Button>
          </div>
        ) : null}
      </AdminSection>
    </>
  );
}

function PlayRow({ play, stream }: { play: Play; stream: Stream | undefined }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const [open, setOpen] = useState(false);
  const { main, sub } = sayPlay(play);
  const detail = `play-${play.id}`;
  const who = play.member ?? t("admin:board.unlinked");
  return (
    <>
      <tr data-open={open || undefined}>
        <td className="board-plays__toggle">
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={open}
            aria-controls={open ? detail : undefined}
            onClick={() => setOpen(!open)}
          >
            <Icon name={open ? "chevron-down" : "chevron-right"} size={16} />
            <span className="visually-hidden">
              {t("admin:board.plays.details")}: {main}
            </span>
          </Button>
        </td>
        <td data-label={t("admin:board.plays.what")} data-primary>
          <span className="board-plays__what">
            <Icon name={KIND_ICONS[play.kind] ?? "film"} size={16} />
            <span className="board-list__main">
              <strong>{main}</strong>
              {sub ? <span className="board-list__sub">{sub}</span> : null}
            </span>
          </span>
        </td>
        <td data-label={t("admin:board.member")} className="board-plays__who">
          {play.user_id ? (
            <Link to={`/admin/members/${play.user_id}`}>{who}</Link>
          ) : (
            <span className="admin-muted">{who}</span>
          )}
        </td>
        <td data-label={t("admin:board.plays.when")} className="board-plays__at">
          <time
            className="board-plays__when"
            dateTime={play.started_at}
            title={format.dateTime(play.started_at)}
          >
            {format.near(play.started_at)}, {format.time(play.started_at)}
          </time>
        </td>
        <td data-label={t("admin:board.plays.watched")} className="board-plays__seen">
          <span className="board-plays__watched">
            <span className="board-plays__time">
              {measures.duration(play.watched_s)}
              {play.progress != null ? (
                <span className="admin-muted">{format.percent(play.progress)}</span>
              ) : null}
            </span>
            {play.progress != null ? (
              <span className="board-bar" aria-hidden="true">
                <span style={{ inlineSize: `${Math.round(play.progress * 100)}%` }} />
              </span>
            ) : null}
          </span>
        </td>
        <td data-label={t("admin:board.plays.on")} className="board-plays__on">
          <span>
            {[play.device ?? play.platform, stream ? null : play.quality].filter(Boolean).join(" · ") || "—"}
          </span>
          {stream ? <StreamLine stream={stream} /> : null}
        </td>
        <td data-align="end" className="admin-table__actions">
          <Actions>
            {play.work_id || play.object_id ? (
              <QuickLink
                icon={KIND_ICONS[play.kind] ?? "film"}
                label={t("admin:board.sheet")}
                of={main}
                to={`/media/${play.work_id ?? play.object_id}`}
              />
            ) : null}
            <QuickLink
              icon="list"
              label={t("admin:board.plays.ofTitle")}
              of={main}
              to={historyOf({ title: main })}
            />
          </Actions>
        </td>
      </tr>
      {open ? (
        <tr className="board-plays__detail" id={detail}>
          <td colSpan={COLUMNS}>
            <Detail play={play} stream={stream} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

const STREAMS = ["direct", "copy", "transcode"];

/** All that is known of a play, who else played the title, and what can be done from there. */
function Detail({ play, stream }: { play: Play; stream: Stream | undefined }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const measures = useMeasures();
  const query = usePlay(play.id);
  const tells = useHasPermission("notifications.broadcast");
  const { main } = sayPlay(play);
  const lasted = play.stopped_at
    ? Math.max(0, (Date.parse(play.stopped_at) - Date.parse(play.started_at)) / 1000)
    : null;
  // the time the play was held: what it lasted beyond what was watched (a minute or less says nothing)
  const held = lasted !== null && lasted - play.watched_s > 60 ? lasted - play.watched_s : null;
  const facts = [
    { key: "started", value: format.dateTime(play.started_at) },
    { key: "stopped", value: play.stopped_at ? format.dateTime(play.stopped_at) : null },
    { key: "watched", value: measures.duration(play.watched_s) },
    { key: "held", value: held !== null ? measures.duration(held) : null },
    { key: "length", value: play.duration_s ? measures.duration(play.duration_s) : null },
    { key: "progress", value: play.progress != null ? format.percent(play.progress) : null },
    { key: "device", value: play.device },
    { key: "platform", value: play.platform },
    {
      key: "stream",
      value:
        play.stream && !stream
          ? STREAMS.includes(play.stream)
            ? t(`admin:board.plays.stream.${play.stream}`)
            : play.stream
          : null,
    },
    { key: "quality", value: stream ? null : play.quality },
    { key: "service", value: play.service },
    { key: "account", value: play.account },
    { key: "year", value: play.year ? String(play.year) : null },
  ].filter((fact): fact is { key: string; value: string } => Boolean(fact.value));
  const streamed = useStreamFacts(stream);
  const others = query.data?.others ?? [];
  return (
    <div className="board-detail">
      <span className="board-detail__poster">
        <Poster src={query.data ? posterOf(query.data) : null} kind={play.kind} />
      </span>
      <div className="board-detail__facts">
        <KeyValues
          items={[
            ...facts.map((fact) => ({
              key: fact.key,
              label: t(`admin:board.plays.fact.${fact.key}`),
              value: fact.value,
            })),
            ...streamed.map((fact) => ({ ...fact, key: `stream-${fact.key}` })),
          ]}
        />
        <div className="board-detail__actions">
          {play.work_id || play.object_id ? (
            <Link to={`/media/${play.work_id ?? play.object_id}`} className="ds-button ds-button--secondary">
              {t("admin:board.sheet")}
            </Link>
          ) : null}
          <Link to={historyOf({ title: main })} className="ds-button ds-button--secondary">
            {t("admin:board.plays.ofTitle")}
          </Link>
          {play.user_id ? (
            <>
              <Link to={`/admin/members/${play.user_id}`} className="ds-button ds-button--secondary">
                {t("admin:board.card")}
              </Link>
              <Link to={historyOf({ member: play.user_id })} className="ds-button ds-button--secondary">
                {t("admin:board.plays.of")}
              </Link>
              {tells && play.member ? (
                <MessageMember id={play.user_id} name={play.member} about={main} />
              ) : null}
            </>
          ) : (
            <Link to="/admin/members?tab=accounts" className="ds-button ds-button--secondary">
              {t("admin:board.link")}
            </Link>
          )}
        </div>
      </div>
      <div className="board-detail__others">
        <strong>{t("admin:board.plays.others")}</strong>
        {query.isPending ? <FunctionalState state="loading" /> : null}
        {query.isError ? <FunctionalState state="unavailable" onRetry={() => query.refetch()} /> : null}
        {query.data && !others.length ? (
          <p className="admin-muted">{t("admin:board.plays.noOthers")}</p>
        ) : null}
        {others.length ? (
          <ul>
            {others.map((other) => (
              <li key={other.id}>
                <span>{other.member ?? t("admin:board.unlinked")}</span>
                <span className="admin-muted">
                  {[
                    ago(other.started_at),
                    measures.duration(other.watched_s),
                    other.progress != null ? format.percent(other.progress) : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
