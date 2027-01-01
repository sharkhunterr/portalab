import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { metadataImage } from "../../media/detail/Enrichment";
import { useMeasures } from "../../media/insights/api";
import { Poster } from "../../media/MediaGrid";
import { historyOf, type NowPlaying, PLAYING_KEY, usePlaying } from "./api";
import { Actions, Block, Confirmed, MessageMember, More, QuickLink, useNotice } from "./parts";
import { StreamBadge, StreamDetails, StreamToggle } from "./Stream";

export const posterOf = (row: {
  image_id?: string | null;
  poster_ref?: string | null;
  cover?: string | null;
}) =>
  row.image_id
    ? `/api/v1/media/images/${row.image_id}`
    : (row.cover ?? metadataImage(row.poster_ref, "w185"));

/** What plays now, on the media servers and in the portal: who, on what, how far — and the ways to act. */
export function PlayingBlock() {
  const t = useT();
  const query = usePlaying();
  return (
    <Block
      id="playing"
      span="full"
      title={t("admin:board.playing.title")}
      icon="circle-play"
      query={query}
      empty={{ text: t("admin:board.playing.none"), when: (rows) => !rows.length }}
      actions={<More to="/admin/board?tab=history" label={t("admin:board.playing.history")} />}
    >
      {(rows) => (
        <ul className="board-playing board__flush">
          {rows.map((row) => (
            <PlayingCard key={row.key} row={row} />
          ))}
        </ul>
      )}
    </Block>
  );
}

function PlayingCard({ row }: { row: NowPlaying }) {
  const t = useT();
  const measures = useMeasures();
  const [open, setOpen] = useState(false);
  const details = useId();
  const left = row.duration_s && row.position_s != null ? Math.max(0, row.duration_s - row.position_s) : null;
  const who = row.member ?? t("admin:board.unlinked");
  const facts = [
    row.channel && row.channel !== row.title ? row.channel : null,
    row.device,
    row.service ?? t("admin:board.playing.portal"),
  ].filter(Boolean);
  return (
    <li className="board-play" data-state={row.state}>
      <span className="board-play__poster">
        <Poster src={posterOf(row)} kind={row.kind} />
      </span>
      <div className="board-play__body">
        <div className="board-play__top">
          <div className="board-play__what">
            <span className="board-play__title">
              {row.id ? <Link to={`/media/${row.id}`}>{row.title}</Link> : <strong>{row.title}</strong>}
            </span>
            {row.episode || row.subtitle ? (
              <span className="board-play__sub">
                {[row.episode, row.subtitle].filter(Boolean).join(" · ")}
              </span>
            ) : null}
          </div>
          {row.stream ? <StreamBadge stream={row.stream} /> : null}
        </div>
        <span className="board-play__who">
          <Icon name="user" size={14} />
          {row.user_id ? <Link to={`/admin/members/${row.user_id}`}>{who}</Link> : who}
          <span className="admin-muted board-play__facts">{facts.join(" · ")}</span>
        </span>
        <span className="board-play__state">
          <Icon name={row.state === "paused" ? "pause" : "play"} size={14} />
          {t(`admin:board.playing.state.${row.state === "paused" ? "paused" : "playing"}`)}
          {left !== null ? ` · ${t("admin:board.playing.left", { time: measures.duration(left) })}` : null}
        </span>
        {row.progress != null ? (
          <span className="board-bar" aria-hidden="true">
            <span style={{ inlineSize: `${Math.round(row.progress * 100)}%` }} />
          </span>
        ) : null}
        <Actions>
          {row.stoppable ? <StopPlay row={row} /> : null}
          {row.user_id && row.member ? (
            <>
              <MessageMember id={row.user_id} name={row.member} about={row.title} />
              <QuickLink
                icon="clock"
                label={t("admin:board.plays.of")}
                of={row.member}
                to={historyOf({ member: row.user_id })}
              />
            </>
          ) : (
            <QuickLink
              icon="link"
              label={t("admin:board.link")}
              of={row.title}
              to="/admin/members?tab=accounts"
            />
          )}
          {row.stream ? (
            <StreamToggle of={row.title} open={open} controls={details} onToggle={() => setOpen(!open)} />
          ) : null}
        </Actions>
      </div>
      {row.stream && open ? <StreamDetails stream={row.stream} id={details} /> : null}
    </li>
  );
}

const STOP_ERRORS: Record<string, string> = {
  "media.play_stop_refused": "refused",
  "media.play_over": "over",
};

export function StopPlay({ row }: { row: NowPlaying }) {
  const t = useT();
  const tell = useNotice();
  const client = useQueryClient();
  const [reason, setReason] = useState("");
  const stop = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST("/api/v1/admin/media/playing/stop", {
        body: { key: row.key, reason: reason.trim() },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      // the server's next report ends it for good: it leaves the list at once
      client.setQueryData<NowPlaying[]>(PLAYING_KEY, (rows) => rows?.filter((r) => r.key !== row.key));
      tell({ text: t("admin:board.stop.done", { title: row.title }) });
    },
    onError: (error) => {
      const code = error instanceof ApiError ? (STOP_ERRORS[error.code ?? ""] ?? "failed") : "failed";
      tell({ text: t(`admin:board.stop.${code}`), bad: code !== "over" });
      if (code === "over") void client.invalidateQueries({ queryKey: PLAYING_KEY });
    },
  });
  return (
    <Confirmed
      icon="close"
      label={t("admin:board.stop.action")}
      of={row.title}
      title={t("admin:board.stop.title", { title: row.title })}
      hint={t("admin:board.stop.hint", { name: row.member ?? t("admin:board.unlinked") })}
      action={t("admin:board.stop.action")}
      danger
      busy={stop.isPending}
      onConfirm={() => stop.mutate()}
    >
      <TextField
        label={t("admin:board.stop.reason")}
        value={reason}
        maxLength={200}
        onChange={(event) => setReason(event.target.value)}
      />
    </Confirmed>
  );
}
