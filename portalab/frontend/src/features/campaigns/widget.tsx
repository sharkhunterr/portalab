import { Link } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { registerWidgetComponent, type WidgetProps } from "../dashboard/widgets/registry";
import { useCampaignName } from "./CampaignBadge";
import { WindowProgress } from "./WindowProgress";
import "./campaigns.css";

interface Item {
  key: string;
  title: string;
  /** issue 531: its names per language — the member's picks the one shown */
  names?: Record<string, string>;
  route: string;
  starts_at?: string | null;
  ends_at: string | null;
  description: string;
  boosts: Array<{ value: string; factor: number }>;
}

const VALUE_ICONS: Record<string, string> = { xp: "sparkles", coins: "coins", contribution: "heart" };

/** Dashboard widget ``campaigns.active`` (027 redesign): each running campaign as a small card — its
 * boosts in big, how long is left. */
function CampaignsWidget({ payload, compact }: WidgetProps) {
  const t = useT();
  const format = useFormat();
  const campaignName = useCampaignName();
  const data = (payload.data ?? {}) as {
    items?: Item[];
    next?: { title: string; starts_at: string | null; route: string } | null;
  };
  const items = data.items ?? [];
  if (!items.length) {
    // 027: nothing running — what comes next (a pinned block is never empty)
    return (
      <div className="campaigns-widget__calm">
        <span className="campaigns-widget__icon" aria-hidden="true">
          <Icon name="star" size={16} />
        </span>
        {data.next ? (
          <Link to={data.next.route}>
            {t("campaigns:widget.next", {
              name: data.next.title,
              when: data.next.starts_at ? format.date(data.next.starts_at, "medium") : "",
            })}
          </Link>
        ) : (
          <span>{t("campaigns:widget.none")}</span>
        )}
      </div>
    );
  }
  const first = items[0];
  if (compact && first) return <CampaignCompact item={first} />;
  return (
    <ul className="campaigns-widget">
      {items.map((item) => {
        const left = item.ends_at ? (Date.parse(item.ends_at) - Date.now()) / 1000 : null;
        return (
          <li key={item.key}>
            <Link to={item.route} className="campaigns-widget__card">
              <span className="campaigns-widget__who">
                <span className="campaigns-widget__icon" aria-hidden="true">
                  <Icon name="star" size={16} />
                </span>
                <span className="campaigns-widget__name">
                  <strong>
                    {campaignName({ key: item.key, names: item.names ?? null, name: item.title })}
                  </strong>
                  {item.description ? (
                    <span className="campaigns-widget__pitch">{item.description}</span>
                  ) : null}
                </span>
              </span>
              {item.boosts.length ? (
                <span className="campaigns-widget__boosts">
                  {item.boosts.map((boost) => (
                    <span key={`${boost.value}-${boost.factor}`}>
                      <Icon name={VALUE_ICONS[boost.value] ?? "zap"} size={14} />
                      <strong>×{boost.factor}</strong> {t(`gamification:value.${boost.value}`)}
                    </span>
                  ))}
                </span>
              ) : null}
              {left !== null ? (
                <span className="campaigns-widget__time">
                  <span className="campaigns-widget__left">
                    <Icon name="hourglass" size={12} />
                    {left > 0 ? format.relative(left) : t("campaigns:page.ended")}
                  </span>
                  {item.starts_at && item.ends_at ? (
                    <WindowProgress start={item.starts_at} end={item.ends_at} />
                  ) : null}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Days left, briefly (« J-29 », « 29d left ») — a half-width block has room for little. */
function useDaysLeft() {
  const t = useT();
  return (endsAt: string) => {
    const days = Math.ceil((Date.parse(endsAt) - Date.now()) / 86_400_000);
    return days > 0 ? t("campaigns:widget.daysLeft", { count: days }) : t("campaigns:page.ended");
  };
}

/** 027 (#36), issue 531: the running campaign on a single row — its name, the time left and how far through
 * its window we are; what it boosts when the row is wide enough. */
function CampaignCompact({ item }: { item: Item }) {
  const t = useT();
  const campaignName = useCampaignName();
  const daysLeft = useDaysLeft();
  const title = campaignName({ key: item.key, names: item.names ?? null, name: item.title });
  const from = item.starts_at ? Date.parse(item.starts_at) : Number.NaN;
  const to = item.ends_at ? Date.parse(item.ends_at) : Number.NaN;
  const ratio = to > from ? Math.min(1, Math.max(0, (Date.now() - from) / (to - from))) : null;
  const boosts = item.boosts.map((b) => `×${b.factor} ${t(`gamification:value.${b.value}`)}`).join(" · ");
  return (
    <Link to={item.route} className="campaigns-compact" title={boosts || undefined}>
      <span className="campaigns-compact__icon" aria-hidden="true">
        <Icon name="star" size={16} />
      </span>
      <span className="campaigns-compact__main">
        <span className="campaigns-compact__top">
          <strong>{title}</strong>
          {item.ends_at ? (
            <span className="campaigns-compact__left">
              <Icon name="hourglass" size={12} />
              {daysLeft(item.ends_at)}
            </span>
          ) : null}
        </span>
        {ratio !== null ? (
          <span
            className="campaigns-compact__track"
            role="progressbar"
            aria-label={title}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(ratio * 100)}
          >
            <span style={{ inlineSize: `${ratio * 100}%` }} />
          </span>
        ) : null}
      </span>
      {boosts ? <small className="campaigns-compact__boosts">{boosts}</small> : null}
    </Link>
  );
}

registerWidgetComponent("campaigns.active", CampaignsWidget);
