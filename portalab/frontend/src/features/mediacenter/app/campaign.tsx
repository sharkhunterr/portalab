import type { CSSProperties } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import type { CampaignListItem } from "../../campaigns/api";
import { Pill, useAgo } from "./kit";
import { Progress } from "./ui";

/**
 * A running campaign as a card of its own (issue 548, the phone app): its colour, its name, its boosts, the time
 * left and how far it went — on « today » and at the top of the campaigns.
 */
export function CampaignHero({ campaign, others = 0 }: { campaign: CampaignListItem; others?: number }) {
  const t = useT();
  const ago = useAgo();
  const navigate = useNavigate();
  const { language } = useLocaleContext();
  const name = campaign.names?.[language] ?? campaign.names?.[language.split("-")[0] ?? ""] ?? campaign.name;
  const start = campaign.starts_at ? Date.parse(campaign.starts_at) : Number.NaN;
  const end = campaign.ends_at ? Date.parse(campaign.ends_at) : Number.NaN;
  const now = Date.now();
  const elapsed =
    Number.isFinite(start) && Number.isFinite(end) && end > start
      ? Math.min(100, Math.max(0, ((now - start) / (end - start)) * 100))
      : null;
  return (
    <button
      type="button"
      className="mc-campaign"
      style={{ "--campaign-hue": String(hue(campaign.key)) } as CSSProperties}
      onClick={() => navigate(`/app/campaigns/${campaign.key}`, { viewTransition: true })}
    >
      <span className="mc-campaign__glow" aria-hidden="true" />
      <span className="mc-campaign__head">
        <Pill tone="success">
          <span className="mc-campaign__live" aria-hidden="true" />
          {t("media:center.today.campaignLive")}
        </Pill>
        {campaign.ends_at ? (
          <span className="mc-campaign__ends">
            <Icon name="hourglass" size={14} />
            {t("campaigns:page.endsIn", { when: ago(campaign.ends_at) })}
          </span>
        ) : null}
      </span>
      <strong className="mc-campaign__name">{name}</strong>
      {campaign.description ? <span className="mc-campaign__text">{campaign.description}</span> : null}
      {campaign.boosts.length ? (
        <span className="mc-campaign__boosts">
          {campaign.boosts.map((b) => (
            <span key={`${b.value}-${b.factor}`} className="mc-campaign__boost">
              <Icon name="zap" size={14} />
              {t("campaigns:boost", { value: t(`gamification:value.${b.value}`), factor: b.factor })}
            </span>
          ))}
        </span>
      ) : null}
      {elapsed !== null ? <Progress percent={elapsed} label={t("media:center.today.campaignTime")} /> : null}
      <span className="mc-campaign__more">
        {others > 0
          ? t("media:center.today.campaignOthers", { count: others })
          : t("media:center.today.campaignSee")}
        <Icon name="chevron-right" size={16} />
      </span>
    </button>
  );
}

function hue(word: string): number {
  let h = 0;
  for (const char of word) h = (h * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return h % 360;
}
