import { Link } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";
import { useLocaleContext } from "../../i18n/provider/I18nProvider";
import "./campaigns.css";

/** A campaign as an objective names it: its key and its names per language. */
export interface CampaignTag {
  key: string;
  names?: Record<string, string> | null;
  /** its name as the server said it, when no name fits the interface's language */
  name?: string | null;
}

/** The campaign's name in the interface's language, else English, else any, else its key. */
export function useCampaignName() {
  const { language } = useLocaleContext();
  return (campaign: CampaignTag) => {
    const names = campaign.names ?? {};
    return (
      names[language] ??
      names[language.split("-")[0] ?? ""] ??
      campaign.name ??
      names.en ??
      Object.values(names)[0] ??
      campaign.key
    );
  };
}

/**
 * Issue 523: a badge saying an objective (or a gain) belongs to a campaign — its name, a tap from the
 * campaign's page. Said in words (« Campaign: Christmas » for screen readers), never by colour alone.
 */
export function CampaignBadge({
  campaign,
  link = true,
  size = "md",
}: {
  campaign: CampaignTag;
  link?: boolean;
  size?: "sm" | "md";
}) {
  const t = useT();
  const name = useCampaignName()(campaign);
  const body = (
    <>
      <Icon name="sparkles" size={size === "sm" ? 11 : 13} />
      <span className="visually-hidden">{t("campaigns:badge.prefix")} </span>
      {name}
    </>
  );
  return link ? (
    <Link
      to={`/campaigns/${encodeURIComponent(campaign.key)}`}
      className="campaign-badge"
      data-size={size}
      title={t("campaigns:badge.title", { name })}
    >
      {body}
    </Link>
  ) : (
    <span className="campaign-badge" data-size={size} title={t("campaigns:badge.title", { name })}>
      {body}
    </span>
  );
}
