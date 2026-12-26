import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import { useHasPermission } from "../../authz/useMyPermissions";
import { type MemberStreak, useMemberStreaks } from "../../gamification/admin/tuning";
import { heat, StreakMeter } from "../../gamification/progression/StreakCard";
import { KIND_ICONS, Poster } from "../../media/MediaGrid";
import {
  historyOf,
  type NowPlaying,
  type Play,
  PRESENCE_KEY,
  type Presence,
  type UnderWay,
  useLastPlays,
  usePlaying,
  usePresence,
  useUnderWay,
} from "./api";
import { posterOf } from "./Playing";
import {
  Actions,
  Block,
  Confirmed,
  Face,
  MessageMember,
  More,
  QuickLink,
  useAgo,
  useNotice,
  Who,
} from "./parts";

const FEW = 8;
const nameOf = (row: Presence) => row.display_name ?? row.login ?? row.id.slice(0, 8);

/** Who is here now, when everyone else last was, and where each one's streak stands. */
export function MembersBlock() {
  const t = useT();
  const query = usePresence();
  const gamified = useHasPermission("gamification.manage");
  const streaks = useMemberStreaks(gamified);
  const byMember = new Map((streaks.data ?? []).map((s) => [s.user_id, s]));
  const plays = useHasPermission("media.manage");
  const now = new Map((usePlaying(plays).data ?? []).map((p) => [p.user_id, p]));
  const latest = new Map((useLastPlays(plays).data ?? []).map((p) => [p.user_id, p]));
  const tells = useHasPermission("notifications.broadcast");
  const [all, setAll] = useState(false);
  return (
    <Block
      id="members"
      span="full"
      title={t("admin:board.members.title")}
      icon="users"
      query={query}
      description={
        query.data
          ? t("admin:board.members.online", { count: query.data.filter((r) => r.online).length })
          : undefined
      }
      empty={{ text: t("admin:board.members.none"), when: (rows) => !rows.length }}
      actions={<More to="/admin/members" label={t("admin:board.members.all")} />}
    >
      {(rows) => {
        const names = new Map(rows.map((row) => [row.id, nameOf(row)]));
        return (
          <>
            <ul className="board-list board-members board__flush">
              {(all ? rows : rows.slice(0, FEW)).map((row) => (
                <MemberRow
                  key={row.id}
                  row={row}
                  master={row.master ? (names.get(row.master) ?? "—") : null}
                  streak={byMember.get(row.id)}
                  playing={now.get(row.id)}
                  last={latest.get(row.id)}
                  plays={plays}
                  tells={tells}
                />
              ))}
            </ul>
            {rows.length > FEW ? (
              <div className="board-foot">
                <Button variant="ghost" onClick={() => setAll(!all)} aria-expanded={all}>
                  {all ? t("admin:board.less") : t("admin:board.showAll", { count: rows.length })}
                </Button>
              </div>
            ) : null}
          </>
        );
      }}
    </Block>
  );
}

/** A member in a line: who, when they were last here, their streak while it burns, and the actions. */
function MemberRow({
  row,
  master,
  streak,
  playing,
  last,
  plays,
  tells,
}: {
  row: Presence;
  master: string | null;
  streak: MemberStreak | undefined;
  /** what they are playing now */
  playing: NowPlaying | undefined;
  /** else what they played last */
  last: Play | undefined;
  plays: boolean;
  tells: boolean;
}) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const name = nameOf(row);
  return (
    <li>
      <Face id={row.id} name={name} online={row.online} />
      <span className="board-list__main">
        <Link to={`/admin/members/${row.id}`}>{name}</Link>
        <span className="board-list__sub">
          <Icon name="globe" size={13} /> {t("admin:board.members.portal")}{" "}
          {row.online ? (
            <strong className="board-online">{t("admin:board.members.now")}</strong>
          ) : row.last_seen_at ? (
            <time dateTime={row.last_seen_at} title={format.dateTime(row.last_seen_at)}>
              {ago(row.last_seen_at)}
            </time>
          ) : (
            t("admin:board.members.never")
          )}
          {master ? ` · ${t("gamification:admin.streak.profileOf", { name: master })}` : null}
          {row.last_sign_in_at ? (
            <span className="board-members__sign-in" title={format.dateTime(row.last_sign_in_at)}>
              {" · "}
              {t("admin:board.members.signedIn", {
                when: `${format.near(row.last_sign_in_at)}, ${format.time(row.last_sign_in_at)}`,
              })}
            </span>
          ) : null}
        </span>
        {playing ? (
          <span className="board-list__sub board-played">
            <Icon name={playing.state === "paused" ? "pause" : "play"} size={13} />
            <strong className="board-online">
              {t(`admin:board.playing.state.${playing.state === "paused" ? "paused" : "playing"}`)}
            </strong>
            <Link to={historyOf({ member: row.id })} className="board-played__title">
              {[playing.title, playing.episode].filter(Boolean).join(" ")}
              <span className="visually-hidden"> — {t("admin:board.plays.of")}</span>
            </Link>
          </span>
        ) : last ? (
          <span className="board-list__sub board-played">
            <Icon
              name={KIND_ICONS[last.kind] ?? "film"}
              size={13}
              label={t("admin:board.members.lastPlay")}
            />
            <Link to={historyOf({ member: row.id })} className="board-played__title">
              {[last.parent_title ?? last.title, last.episode].filter(Boolean).join(" ")}
              <span className="visually-hidden"> — {t("admin:board.plays.of")}</span>
            </Link>
            <time dateTime={last.started_at} title={format.dateTime(last.started_at)}>
              {ago(last.started_at)}
            </time>
          </span>
        ) : plays ? (
          <span className="board-list__sub board-played">
            <Icon name="film" size={13} label={t("admin:board.members.lastPlay")} />
            {t("admin:board.members.noPlay")}
          </span>
        ) : null}
        {streak && streak.days > 0 ? (
          <span className="streak-member board-streak">
            <span className="streak-chip" data-heat={heat(streak)} title={t("admin:board.members.streak")}>
              <Icon name="flame" size={13} />
              {t("gamification:streak.days", { count: streak.days })}
              {streak.multiplier > 1 ? <strong>×{streak.multiplier}</strong> : null}
            </span>
            <StreakMeter streak={streak} />
          </span>
        ) : null}
      </span>
      <Actions>
        {tells ? <MessageMember id={row.id} name={name} /> : null}
        {row.sessions > 0 && !row.master ? <SignOut row={row} /> : null}
      </Actions>
    </li>
  );
}

function SignOut({ row }: { row: Presence }) {
  const t = useT();
  const tell = useNotice();
  const client = useQueryClient();
  const mine = useMe().data?.id === row.id;
  const name = nameOf(row);
  const out = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/v1/users/{user_id}/sign-out", {
        params: { path: { user_id: row.id } },
      });
      if (error) throw error;
      return data;
    },
    onSuccess: () => tell({ text: t("admin:board.signOut.done", { name }) }),
    onError: () => tell({ text: t("admin:board.signOut.failed"), bad: true }),
    onSettled: () => client.invalidateQueries({ queryKey: PRESENCE_KEY }),
  });
  if (mine && row.sessions < 2) return null; // this very session: signed out from one's own menu
  return (
    <Confirmed
      icon="logout"
      label={t("admin:board.signOut.action")}
      of={name}
      title={t("admin:board.signOut.title", { name })}
      hint={t(mine ? "admin:board.signOut.mine" : "admin:board.signOut.hint", { count: row.sessions })}
      action={t("admin:board.signOut.action")}
      danger
      busy={out.isPending}
      onConfirm={() => out.mutate()}
    />
  );
}

/** The series each member follows, the films and books they have not finished. */
export function UnderWayBlock() {
  const t = useT();
  const query = useUnderWay();
  return (
    <Block
      id="under-way"
      span="full"
      title={t("admin:board.underWay.title")}
      icon="tv"
      description={t("admin:board.underWay.hint")}
      query={query}
      empty={{ text: t("admin:board.underWay.none"), when: (rows) => !rows.length }}
    >
      {(rows) => {
        const members = new Map<string, UnderWay[]>();
        for (const row of rows) members.set(row.user_id, [...(members.get(row.user_id) ?? []), row]);
        return (
          <ul className="board-under-way board__flush">
            {[...members].map(([id, items]) => {
              const name = items[0]?.member ?? t("admin:board.someone");
              return (
                <li key={id} className="board-under-way__member">
                  <span className="board-under-way__head">
                    <Who id={id} name={name} />
                    <QuickLink
                      icon="clock"
                      label={t("admin:board.plays.of")}
                      of={name}
                      to={historyOf({ member: id })}
                    />
                  </span>
                  <ul
                    className="board-titles board__flush"
                    aria-label={t("admin:board.underWay.of", { name })}
                  >
                    {items.map((item) => (
                      <UnderWayTitle key={`${item.kind}-${item.id ?? item.title}`} item={item} />
                    ))}
                  </ul>
                </li>
              );
            })}
          </ul>
        );
      }}
    </Block>
  );
}

function UnderWayTitle({ item }: { item: UnderWay }) {
  const t = useT();
  const ago = useAgo();
  const inner = (
    <>
      <span className="board-title__poster">
        <Poster src={posterOf(item)} kind={item.kind} />
      </span>
      <span className="board-title__name">{item.title}</span>
    </>
  );
  return (
    <li className="board-title">
      {item.id ? (
        <Link to={`/media/${item.id}`} className="board-title__link">
          {inner}
        </Link>
      ) : (
        <span className="board-title__link">{inner}</span>
      )}
      <Link to={historyOf({ member: item.user_id, title: item.title })} className="board-title__meta">
        {item.episode ??
          (item.progress != null
            ? t("admin:board.underWay.percent", { percent: Math.round(item.progress * 100) })
            : t("admin:board.underWay.begun"))}
        {" · "}
        {ago(item.at)}
        <span className="visually-hidden">
          {" "}
          — {t("admin:board.plays.ofTitle")}: {item.title}
        </span>
      </Link>
    </li>
  );
}
