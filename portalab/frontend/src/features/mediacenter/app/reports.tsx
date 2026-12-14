import { useNavigate } from "react-router";
import { useT } from "../../../i18n/hooks/useT";
import { useMediaTickets } from "../../support/tickets/MediaTickets";
import { stateLabel } from "../../support/tickets/TicketBadges";
import { Item, Pill, useAgo } from "./kit";

/** A ticket's state as a pill's tone. */
export const STATE_TONE: Record<string, string | undefined> = {
  open: "info",
  in_progress: "info",
  waiting_user: "warning",
  resolved: "success",
};

/**
 * The reports still open about a title (issue 622), as the app lists them: the member's own (which they open)
 * and, when they may see them (``tickets.media.others``), the other members' — their title and state only,
 * never who made them nor what they wrote. The team opens any of them.
 */
export function TitleReports({ id, className }: { id: string; className?: string }) {
  const t = useT();
  const ago = useAgo();
  const navigate = useNavigate();
  const data = useMediaTickets(id).data;
  const open = data?.items.filter((item) => item.open) ?? [];
  if (!data || !open.length) return null;
  const heading = t("support:media.openBadge", { count: open.length });
  return (
    <section className={`mc-settings mc-reports ${className ?? ""}`} aria-label={heading}>
      <h2 className="mc-row__title">{heading}</h2>
      <ul>
        {open.map((item) => (
          <Item
            key={item.id}
            icon="flag"
            tone="warning"
            title={item.title}
            subtitle={[ago(item.updated_at), item.mine ? t("support:media.mine") : null]
              .filter(Boolean)
              .join(" · ")}
            meta={<Pill tone={STATE_TONE[item.state]}>{stateLabel(t, item.state)}</Pill>}
            onClick={item.mine || data.staff ? () => navigate(`/app/support/${item.id}`) : undefined}
          />
        ))}
      </ul>
    </section>
  );
}
