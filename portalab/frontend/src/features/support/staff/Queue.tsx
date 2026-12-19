import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import "../support.css";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { AdminPage, AdminTable } from "../../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../../design-system/admin/Selection";
import { CountBadge } from "../../../design-system/components/CountBadge";
import { Icon } from "../../../design-system/components/Icon";
import { EmptyState } from "../../../design-system/components/Placeholders";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import { useHasPermission } from "../../authz/useMyPermissions";
import { type TicketCard, useQueue, useQueueCounts } from "../tickets/api";
import { TicketList } from "../tickets/MyTickets";
import { isActive, PriorityBadge, StateBadge, stateLabel } from "../tickets/TicketBadges";

/**
 * Support queue (spec 016 T025, 027 T095, staff): state chips, "unassigned" toggle and a text search. Issue
 * 601: the tickets as cards or a compact list, where ticked tickets are taken, resolved or closed together.
 */
const STATES = ["open", "in_progress", "waiting_user", "resolved", "closed", "cancelled"];
// issue 512: the states still to handle carry their count as a badge (the finished ones would only grow)
const COUNTED = new Set(["open", "in_progress", "waiting_user"]);

const ticketKey = (ticket: TicketCard) => ticket.id;
// the usual workflow's moves (a type's own workflow may lack one: its ticket then stays ticked, as failed)
const RESOLVABLE = new Set(["open", "in_progress", "waiting_user"]);

async function transition(ticket: TicketCard, key: string) {
  await api.POST("/api/v1/tickets/{ticket_id}/transition", {
    params: { path: { ticket_id: ticket.id } },
    body: { transition: key },
  });
}

/** Issue 601: the compact list — one line per ticket, a box to tick on each, actions on the ticked ones. */
function QueueTable({ items }: { items: TicketCard[] }) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const meId = useMe().data?.id;
  const selection = useSelection(items, ticketKey);
  const canDelete = useHasPermission("tickets.delete");
  const actions: BulkAction<TicketCard>[] = [
    {
      key: "take",
      icon: "user",
      label: t("support:queue.bulk.take"),
      applies: (ticket) => Boolean(meId) && ticket.assignee_id !== meId && isActive(ticket.state),
      run: (ticket) =>
        api.POST("/api/v1/tickets/{ticket_id}/assign", {
          params: { path: { ticket_id: ticket.id } },
          body: { assignee_id: meId ?? null },
        }),
      done: (count) => t("support:queue.bulk.done.take", { count }),
    },
    {
      key: "resolve",
      icon: "check",
      label: t("support:queue.bulk.resolve"),
      applies: (ticket) => RESOLVABLE.has(ticket.state),
      run: (ticket) => transition(ticket, "resolve"),
      confirm: {
        title: (count) => t("support:queue.bulk.resolveTitle", { count }),
        description: t("support:queue.bulk.resolveHint"),
        action: t("support:queue.bulk.resolve"),
        tone: "primary",
      },
      done: (count) => t("support:queue.bulk.done.resolve", { count }),
    },
    {
      key: "close",
      icon: "inbox",
      label: t("support:queue.bulk.close"),
      applies: (ticket) => ticket.state === "resolved",
      run: (ticket) => transition(ticket, "close"),
      confirm: {
        title: (count) => t("support:queue.bulk.closeTitle", { count }),
        description: t("support:queue.bulk.closeHint"),
        action: t("support:queue.bulk.close"),
      },
      done: (count) => t("support:queue.bulk.done.close", { count }),
    },
    ...(canDelete
      ? [
          {
            key: "delete",
            icon: "trash",
            label: t("support:delete.action"),
            run: (ticket: TicketCard) =>
              api.DELETE("/api/v1/tickets/{ticket_id}", { params: { path: { ticket_id: ticket.id } } }),
            confirm: {
              title: (count: number) => t("support:delete.ticketBulkTitle", { count }),
              description: t("support:delete.ticketBulkHint"),
              action: t("support:delete.confirm"),
            },
            done: (count: number) => t("support:delete.ticketDone", { count }),
          },
        ]
      : []),
  ];
  return (
    <div className="admin-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("support:queue.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: ["support"] })}
      />
      <AdminTable
        label={t("support:queue.title")}
        rows={items}
        rowKey={ticketKey}
        selection={selection}
        pickLabel={(ticket) => t("support:queue.bulk.pick", { title: ticket.title })}
        dense
        columns={[
          {
            key: "title",
            header: t("support:queue.column.ticket"),
            primary: true,
            render: (ticket) => (
              <span className="support-table__title">
                <Link to={`/support/queue/${ticket.id}`}>{ticket.title}</Link>
                <span className="support-table__sub">
                  <span className="support-card__ref">{ticket.reference}</span>
                  {ticket.requester_name ? <span>{ticket.requester_name}</span> : null}
                </span>
              </span>
            ),
          },
          {
            key: "state",
            header: t("support:ticket.state"),
            meta: true,
            render: (ticket) => (
              <span className="support-table__badges">
                {ticket.state === "waiting_user" ? (
                  // the team reads « waiting for the member », as on the state's tab
                  <span className="ds-badge support-state" data-tone="waiting">
                    {t("support:queue.waitingMember")}
                  </span>
                ) : (
                  <StateBadge state={ticket.state} />
                )}
                {ticket.priority !== "normal" ? <PriorityBadge priority={ticket.priority} /> : null}
              </span>
            ),
          },
          {
            key: "assignee",
            header: t("support:queue.column.assignee"),
            meta: true,
            render: (ticket) => (
              <span
                className="support-table__assignee"
                data-unassigned={ticket.assignee_id ? undefined : true}
              >
                <Icon name="user" size={12} />
                {ticket.assignee_id
                  ? ticket.assignee_id === meId
                    ? t("support:ticket.you")
                    : (ticket.assignee_name ?? t("support:ticket.assignedSomeone"))
                  : t("support:ticket.notAssigned")}
              </span>
            ),
          },
          {
            key: "updated",
            header: t("support:queue.column.updated"),
            meta: true,
            render: (ticket) => (
              <time
                className="support-table__when"
                dateTime={ticket.updated_at}
                title={format.dateTime(ticket.updated_at)}
              >
                {format.relative((Date.parse(ticket.updated_at) - Date.now()) / 1000)}
              </time>
            ),
          },
        ]}
      />
    </div>
  );
}

export function Queue() {
  const t = useT();
  const [state, setState] = useState("open");
  const [unassigned, setUnassigned] = useState(false);
  const [q, setQ] = useState("");
  const queue = useQueue({ state, unassigned, q });
  const items = queue.data?.items ?? [];
  const counts = useQueueCounts(unassigned).data ?? {};
  const [layout, setLayout] = useLayoutPreference("support.queue");
  return (
    <AdminPage icon="inbox" title={t("support:queue.title")} description={t("support:queue.subtitle")}>
      <search className="support-toolbar">
        <fieldset className="ds-subnav" aria-label={t("support:ticket.state")}>
          <button type="button" aria-pressed={!state} onClick={() => setState("")}>
            {t("support:queue.all")}
          </button>
          {STATES.map((s) => (
            <button key={s} type="button" aria-pressed={state === s} onClick={() => setState(s)}>
              {s === "waiting_user" ? t("support:queue.waitingMember") : stateLabel(t, s)}
              {COUNTED.has(s) ? (
                <CountBadge
                  count={counts[s] ?? 0}
                  label={t("support:queue.stateCount", { count: counts[s] ?? 0 })}
                />
              ) : null}
            </button>
          ))}
        </fieldset>
        <button
          type="button"
          className="ds-button ds-button--ghost"
          aria-pressed={unassigned}
          onClick={() => setUnassigned(!unassigned)}
        >
          <Icon name={unassigned ? "check" : "user"} size={16} />
          {t("support:queue.unassigned")}
        </button>
        <label className="support-search">
          <Icon name="search" size={18} />
          <span className="visually-hidden">{t("support:queue.search")}</span>
          <input
            type="search"
            value={q}
            placeholder={t("support:queue.search")}
            onChange={(e) => setQ(e.target.value)}
          />
        </label>
        <LayoutSwitch value={layout} onChange={setLayout} />
      </search>
      {queue.isError ? <FunctionalState state="unauthorized" /> : null}
      {queue.data ? (
        <p className="support-meta">{t("support:queue.count", { count: items.length })}</p>
      ) : null}
      {queue.data && items.length === 0 ? (
        <EmptyState
          icon="inbox"
          title={t("support:queue.empty")}
          action={{ label: t("support:queue.all"), onSelect: () => setState("") }}
        />
      ) : null}
      {items.length && layout === "list" ? <QueueTable items={items} /> : null}
      {items.length && layout === "cards" ? (
        <TicketList items={items} label={t("support:queue.title")} base="/support/queue" />
      ) : null}
    </AdminPage>
  );
}

export default Queue;
