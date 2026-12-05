import { Link } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { registerWidgetComponent, type WidgetProps } from "../../dashboard/widgets/registry";
import { SeverityBadge, StateSteps, useLasting } from "./IncidentParts";
import "../support.css";

interface Item {
  id: string;
  title: string;
  reference: string;
  route: string;
  state: string;
  severity: string;
  since: string;
  resolved_at: string | null;
  services: number;
}

/** Dashboard widget ``support.open_incidents`` (027 redesign): what is going wrong now — severity, step
 * reached, how long — and what was fixed this week. */
function IncidentsWidget({ payload, compact }: WidgetProps) {
  const t = useT();
  const lasting = useLasting();
  const data = (payload.data ?? {}) as { items?: Item[]; open?: number };
  const items = data.items ?? [];
  const current = items.find((item) => !item.resolved_at);
  if (compact) {
    // 027 (#36), issue 531: one row that reads in a half-width block — all is well, or how many incidents,
    // the one going on for how long, and its severity when the row is wide enough
    const ok = !data.open;
    return (
      <Link
        to={current?.route ?? "/incidents"}
        className="incidents-compact"
        data-ok={ok || undefined}
        title={current?.title}
      >
        <span className="incidents-compact__icon" aria-hidden="true">
          <Icon name={ok ? "check" : "alert"} size={16} />
        </span>
        <span className="incidents-compact__main">
          <strong>
            {ok ? t("support:widget.allGood") : t("support:incident.count", { count: data.open ?? 0 })}
          </strong>
          <small>
            {ok
              ? t("support:widget.noIncident")
              : current
                ? t("support:incident.since", { duration: lasting(current.since) })
                : null}
          </small>
        </span>
        {current ? (
          <span className="incidents-compact__end">
            <SeverityBadge severity={current.severity} />
          </span>
        ) : null}
      </Link>
    );
  }
  return (
    <div className="incidents-widget">
      <p className="incidents-widget__status" data-ok={!data.open || undefined}>
        <Icon name={data.open ? "alert" : "check"} size={16} />
        {data.open ? t("support:incident.count", { count: data.open ?? 0 }) : t("support:incident.allGood")}
      </p>
      <ul className="incidents-widget__list">
        {items.map((item) => (
          <li key={item.id} data-severity={item.severity} data-resolved={item.resolved_at ? true : undefined}>
            <Link to={item.route} className="incidents-widget__item">
              <span className="incidents-widget__top">
                <SeverityBadge severity={item.severity} />
                <span className="incidents-widget__when">
                  {item.resolved_at
                    ? t("support:incident.lasted", { duration: lasting(item.since, item.resolved_at) })
                    : t("support:incident.since", { duration: lasting(item.since) })}
                </span>
              </span>
              <strong>{item.title}</strong>
              <span className="incidents-widget__bottom">
                <StateSteps state={item.state} compact />
                <span>{t(`support:state.${item.state}`)}</span>
                {item.services ? (
                  <span className="incidents-widget__services">
                    <Icon name="server" size={11} />
                    {item.services}
                  </span>
                ) : null}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

registerWidgetComponent("support.incidents", IncidentsWidget);
