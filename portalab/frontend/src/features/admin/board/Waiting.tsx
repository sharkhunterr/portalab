import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { StatusBadge } from "../../../design-system/admin/AdminKit";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import { Poster } from "../../media/MediaGrid";
import { OpenFeedback, useForms } from "../../support/feedback/ReviewQueue";
import { type FieldDef, type TicketCard, useFeedbackActions, useQueue } from "../../support/tickets/api";
import { PriorityBadge, StateBadge } from "../../support/tickets/TicketBadges";
import {
  Decline,
  decideRequest,
  posterOf,
  type QueueItem,
  REQUEST_TONES,
  REQUESTS_KEY,
  RequestTitle,
} from "../media/RequestsAdmin";
import { EVERY_MINUTE, type Feedback, useFeedback } from "./api";
import { Actions, Block, Confirmed, More, Quick, QuickLink, useAgo, useNotice } from "./parts";

const FEW = 6;

/** The requests under way: what waits for a decision first, then what is being fetched. */
export function useOpenRequests(enabled = true) {
  return useQuery({
    queryKey: [...REQUESTS_KEY, "open", null],
    enabled,
    retry: false,
    refetchInterval: EVERY_MINUTE,
    queryFn: async () =>
      (
        (await api.GET("/api/v1/admin/media/requests", { params: { query: { state: "open" } } }))
          .data as unknown as { items: QueueItem[] }
      )?.items ?? [],
  });
}

export function RequestsBlock() {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const client = useQueryClient();
  const query = useOpenRequests();
  const decide = useMutation({
    mutationFn: async ({ item, approve, reason }: { item: QueueItem; approve: boolean; reason?: string }) => {
      await decideRequest(item.id, approve, reason);
      return { item, approve };
    },
    onSuccess: ({ item, approve }) =>
      tell({
        text: t(approve ? "admin:board.requests.approved" : "admin:board.requests.declined", {
          title: item.title,
        }),
      }),
    onError: () => tell({ text: t("media:moderation.failed"), bad: true }),
    onSettled: () => client.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
  return (
    <Block
      id="requests"
      title={t("admin:board.requests.title")}
      icon="inbox"
      query={query}
      empty={{ text: t("admin:board.requests.none"), when: (rows) => !rows.length }}
      actions={<More to="/admin/media-requests" label={t("admin:board.all")} />}
    >
      {(rows) => {
        const states = new Map<string, number>();
        for (const row of rows) states.set(row.state, (states.get(row.state) ?? 0) + 1);
        const shown = [...rows].sort((a, b) => Number(b.decidable) - Number(a.decidable)).slice(0, FEW);
        return (
          <>
            <ul className="board-chips board__flush" aria-label={t("admin:board.requests.states")}>
              {[...states].map(([state, count]) => (
                <li key={state}>
                  <StatusBadge tone={REQUEST_TONES[state] ?? "neutral"}>
                    {t(`media:requests.state.${state}`)} · {count}
                  </StatusBadge>
                </li>
              ))}
            </ul>
            <ul className="board-list board__flush">
              {shown.map((item) => (
                <li key={item.id}>
                  <span className="board-list__poster">
                    <Poster src={posterOf(item)} kind={item.kind} />
                  </span>
                  <span className="board-list__main">
                    <RequestTitle item={item} />
                    <span className="board-list__sub">
                      {[
                        item.requester?.name ?? t("admin:board.someone"),
                        ago(item.requested_at),
                        item.is4k ? "4K" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                    {item.decidable ? null : (
                      <StatusBadge tone={REQUEST_TONES[item.state] ?? "neutral"}>
                        {t(`media:requests.state.${item.state}`)}
                      </StatusBadge>
                    )}
                  </span>
                  <Actions>
                    {item.decidable ? (
                      <>
                        <Quick
                          icon="check"
                          label={t("media:moderation.approve")}
                          of={item.title}
                          disabled={decide.isPending}
                          onClick={() => decide.mutate({ item, approve: true })}
                        />
                        <Decline
                          compact
                          item={item}
                          onDecline={(reason) => decide.mutate({ item, approve: false, reason })}
                        />
                      </>
                    ) : null}
                    {item.requester ? (
                      <QuickLink
                        icon="user"
                        label={t("admin:board.card")}
                        of={item.requester.name ?? t("admin:board.someone")}
                        to={`/admin/members/${item.requester.id}?tab=requests`}
                      />
                    ) : null}
                  </Actions>
                </li>
              ))}
            </ul>
          </>
        );
      }}
    </Block>
  );
}

const byPriority: Record<string, number> = { critical: 0, urgent: 0, high: 1, normal: 2, low: 3 };

/** The tickets under way: open, being handled, waiting for the member. */
export function useActiveTickets(enabled = true) {
  const open = useQueue({ state: "open" }, enabled);
  const handled = useQueue({ state: "in_progress" }, enabled);
  const waiting = useQueue({ state: "waiting_user" }, enabled);
  const all = [open, handled, waiting];
  const items = all.flatMap((q) => q.data?.items ?? []);
  return {
    data: all.some((q) => q.data) ? items : undefined,
    isPending: all.some((q) => q.isPending),
    isError: all.every((q) => q.isError),
    refetch: () => Promise.all(all.map((q) => q.refetch())),
  };
}

export function TicketsBlock() {
  const t = useT();
  const query = useActiveTickets();
  return (
    <Block<TicketCard[]>
      id="tickets"
      title={t("admin:board.tickets.title")}
      icon="ticket"
      query={query}
      empty={{ text: t("admin:board.tickets.none"), when: (rows) => !rows.length }}
      actions={<More to="/support/queue" label={t("admin:board.all")} />}
    >
      {(rows) => (
        <ul className="board-list board__flush">
          {[...rows]
            .sort(
              (a, b) =>
                (byPriority[a.priority] ?? 2) - (byPriority[b.priority] ?? 2) ||
                Date.parse(b.updated_at) - Date.parse(a.updated_at),
            )
            .slice(0, FEW)
            .map((ticket) => (
              <TicketRow key={ticket.id} ticket={ticket} />
            ))}
        </ul>
      )}
    </Block>
  );
}

function TicketRow({ ticket }: { ticket: TicketCard }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const client = useQueryClient();
  const me = useMe().data?.id;
  const act = useMutation({
    mutationFn: async (what: "take" | "resolve") => {
      const path = { params: { path: { ticket_id: ticket.id } } };
      if (what === "take")
        await api.POST("/api/v1/tickets/{ticket_id}/assign", { ...path, body: { assignee_id: me ?? null } });
      else
        await api.POST("/api/v1/tickets/{ticket_id}/transition", {
          ...path,
          body: { transition: "resolve" },
        });
      return what;
    },
    onSuccess: (what) => tell({ text: t(`admin:board.tickets.${what}n`, { title: ticket.title }) }),
    onError: () => tell({ text: t("admin:board.failed"), bad: true }),
    onSettled: () => client.invalidateQueries({ queryKey: ["support"] }),
  });
  return (
    <li>
      <span className="board-list__main">
        <Link to={`/support/queue/${ticket.id}`}>{ticket.title}</Link>
        <span className="board-list__sub">
          {[ticket.reference, ticket.requester_name, ago(ticket.updated_at)].filter(Boolean).join(" · ")}
        </span>
        <span className="board-list__badges">
          <StateBadge state={ticket.state} />
          {ticket.priority !== "normal" ? <PriorityBadge priority={ticket.priority} /> : null}
          <span className="board-list__sub">
            {ticket.assignee_id
              ? (ticket.assignee_name ?? t("support:ticket.assignedSomeone"))
              : t("support:ticket.notAssigned")}
          </span>
        </span>
      </span>
      <Actions>
        {me && ticket.assignee_id !== me ? (
          <Quick
            icon="user-plus"
            label={t("support:queue.bulk.take")}
            of={ticket.title}
            disabled={act.isPending}
            onClick={() => act.mutate("take")}
          />
        ) : null}
        <QuickLink
          icon="message"
          label={t("admin:board.reply")}
          of={ticket.title}
          to={`/support/queue/${ticket.id}`}
        />
        <Confirmed
          icon="check"
          label={t("support:queue.bulk.resolve")}
          of={ticket.title}
          title={t("support:queue.bulk.resolveTitle", { count: 1 })}
          hint={ticket.title}
          action={t("support:queue.bulk.resolve")}
          busy={act.isPending}
          onConfirm={() => act.mutate("resolve")}
        />
      </Actions>
    </li>
  );
}

/** The feedback still to handle: new, or read and not closed yet. */
export const toHandle = (item: Feedback) => item.status === "new" || item.status === "reviewed";

export function FeedbackBlock() {
  const t = useT();
  const query = useFeedback();
  const forms = useForms();
  return (
    <Block<Feedback[]>
      id="feedback"
      title={t("admin:board.feedback.title")}
      icon="message-circle"
      query={query}
      empty={{ text: t("admin:board.feedback.none"), when: (rows) => !rows.some(toHandle) }}
      actions={<More to="/support/feedback" label={t("admin:board.all")} />}
    >
      {(rows) => (
        <ul className="board-list board__flush">
          {rows
            .filter(toHandle)
            .sort(
              (a, b) =>
                Number(b.status === "new") - Number(a.status === "new") ||
                Date.parse(b.created_at) - Date.parse(a.created_at),
            )
            .slice(0, FEW)
            .map((item) => (
              <FeedbackRow
                key={item.id}
                item={item}
                fields={(forms.data ?? []).find((f) => f.key === item.form_key)?.fields ?? []}
              />
            ))}
        </ul>
      )}
    </Block>
  );
}

/** The member's own words: the longest text they wrote. */
export function wordsOf(item: Feedback): string {
  return Object.values(item.payload)
    .filter((v): v is string => typeof v === "string")
    .reduce((longest, v) => (v.length > longest.length ? v : longest), "");
}

function FeedbackRow({ item, fields }: { item: Feedback; fields: FieldDef[] }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const { review } = useFeedbackActions(item.id);
  const who = item.submitter_name ?? t("support:review.someone");
  const name = `${who} · ${item.form_label ?? item.form_key}`;
  const done = (action: "review" | "dismiss") =>
    review.mutate(action, {
      onSuccess: () => tell({ text: t(`support:review.bulk.done.${action}`, { count: 1 }) }),
      onError: () => tell({ text: t("admin:board.failed"), bad: true }),
    });
  return (
    <li>
      <span className="board-list__main">
        <Link to="/support/feedback">{item.form_label ?? item.form_key}</Link>
        <span className="board-list__quote">{wordsOf(item) || "—"}</span>
        <span className="board-list__badges">
          <StatusBadge tone={item.status === "new" ? "info" : "neutral"}>
            {t(item.status === "new" ? "admin:board.feedback.new" : "admin:board.feedback.read")}
          </StatusBadge>
          <span className="board-list__sub">
            {who} · {ago(item.created_at)}
          </span>
        </span>
      </span>
      <Actions>
        <OpenFeedback item={item} fields={fields} />
        {item.status === "new" ? (
          <Quick
            icon="eye"
            label={t("admin:board.feedback.markRead")}
            of={name}
            disabled={review.isPending}
            onClick={() => done("review")}
          />
        ) : null}
        <Confirmed
          icon="check"
          label={t("admin:board.feedback.close")}
          of={name}
          title={t("support:review.bulk.dismissTitle", { count: 1 })}
          hint={t("support:review.bulk.dismissHint")}
          action={t("admin:board.feedback.close")}
          busy={review.isPending}
          onConfirm={() => done("dismiss")}
        />
      </Actions>
    </li>
  );
}
