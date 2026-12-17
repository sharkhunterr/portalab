import { useId, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useMe } from "../../auth/useAuth";
import { type TicketCard, useQueue, useQueueCounts } from "../../support/tickets/api";
import { stateLabel } from "../../support/tickets/TicketBadges";
import { Empty, Ghosts, Group, Item, Pill, useAgo } from "./kit";
import { STATE_TONE } from "./reports";
import { MediaTicketItem } from "./support";
import { Chips } from "./ui";

/**
 * The support team's queue inside the app (issue 640): the states as chips (those still to handle with their
 * count), « not taken » and a search, then the tickets as the app's rows — the title's poster, where each stands,
 * who asked and who has it. A ticket opens the app's own ticket screen, the team's way.
 */
const STATES = ["open", "in_progress", "waiting_user", "resolved", "closed", "cancelled"] as const;
const COUNTED = new Set<string>(["open", "in_progress", "waiting_user"]);
type Filter = "all" | (typeof STATES)[number];

export function QueueBody() {
  const t = useT();
  const id = useId();
  const ago = useAgo();
  const navigate = useNavigate();
  const meId = useMe().data?.id;
  const [state, setState] = useState<Filter>("open");
  const [unassigned, setUnassigned] = useState(false);
  const [q, setQ] = useState("");
  const queue = useQueue({ state: state === "all" ? "" : state, unassigned, q: q.trim() });
  const counts = (useQueueCounts(unassigned).data ?? {}) as Record<string, number>;
  const items = (queue.data?.items ?? []) as TicketCard[];
  const label = (s: string) => (s === "waiting_user" ? t("support:queue.waitingMember") : stateLabel(t, s));
  const holder = (ticket: TicketCard) =>
    ticket.assignee_id
      ? ticket.assignee_id === meId
        ? t("support:ticket.you")
        : (ticket.assignee_name ?? t("support:ticket.assignedSomeone"))
      : t("support:ticket.notAssigned");
  return (
    <div className="mc-admin__native">
      <div className="mc-pad">
        <Chips
          label={t("support:ticket.state")}
          value={state}
          onChange={setState}
          options={[
            { value: "all" as Filter, label: t("support:queue.all") },
            ...STATES.map((s) => ({
              value: s as Filter,
              label: COUNTED.has(s) && counts[s] ? `${label(s)} · ${counts[s]}` : label(s),
            })),
          ]}
        />
      </div>
      <div className="mc-pad mc-admin__tools">
        <search className="mc-search">
          <label htmlFor={id} className="mc-sr">
            {t("support:queue.search")}
          </label>
          <Icon name="search" size={16} />
          <input
            id={id}
            type="search"
            value={q}
            placeholder={t("support:queue.search")}
            onChange={(event) => setQ(event.target.value)}
          />
        </search>
        <button
          type="button"
          className="mc-chip"
          aria-pressed={unassigned}
          onClick={() => setUnassigned(!unassigned)}
        >
          <Icon name={unassigned ? "check" : "user"} size={14} />
          {t("support:queue.unassigned")}
        </button>
      </div>
      {queue.isPending ? (
        <Ghosts />
      ) : !items.length ? (
        <Empty icon="inbox" title={t("support:queue.empty")} />
      ) : (
        <Group title={t("support:queue.count", { count: items.length })}>
          {items.map((ticket) => {
            const row = {
              icon: "ticket",
              unread: !ticket.assignee_id && ticket.state === "open",
              title: ticket.title,
              subtitle: [ticket.reference, ticket.requester_name, ago(ticket.updated_at)]
                .filter(Boolean)
                .join(" · "),
              meta: (
                <span className="mc-admin__ticket-meta">
                  <Pill tone={STATE_TONE[ticket.state]}>{label(ticket.state)}</Pill>
                  <small>
                    <Icon name="user" size={11} /> {holder(ticket)}
                  </small>
                </span>
              ),
              onClick: () => navigate(`/app/admin/support/queue/${ticket.id}`, { viewTransition: true }),
            };
            return ticket.media_id ? (
              <MediaTicketItem key={ticket.id} mediaId={ticket.media_id} {...row} />
            ) : (
              <Item key={ticket.id} {...row} />
            );
          })}
        </Group>
      )}
    </div>
  );
}
