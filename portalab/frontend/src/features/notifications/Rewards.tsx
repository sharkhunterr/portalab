import { Icon } from "../../design-system/components/Icon";
import { CurrencyShort } from "../../design-system/site/SiteLook";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import type { NotificationItem } from "./api";
import "./rewards.css";

const REWARD_ICONS: Record<string, string> = { xp: "sparkles", coins: "coins", contribution: "heart" };

/** Issue 186: what a notification brought — XP, the site's currency, contribution, a boost — as badges; issue 261:
 * a streak's multiplier too. */
export function Rewards({ item }: { item: NotificationItem }) {
  const t = useT();
  const format = useFormat();
  const rewards = item.rewards ?? [];
  if (!rewards.length && !item.boost && !item.streak) return null;
  return (
    <span className="notif-rewards">
      {rewards.map((reward) => (
        <span key={reward.value} className="notif-reward" data-value={reward.value}>
          <Icon name={REWARD_ICONS[reward.value] ?? "gift"} size={12} />+{format.number(reward.amount)}{" "}
          {reward.value === "coins" ? <CurrencyShort /> : t(`notifications:reward.${reward.value}`)}
        </span>
      ))}
      {item.streak ? (
        <span
          className="notif-reward"
          data-value="streak"
          title={t("notifications:reward.streak", { factor: format.number(item.streak) })}
        >
          <Icon name="flame" size={12} />×{format.number(item.streak)}
        </span>
      ) : null}
      {item.boost ? (
        <span className="notif-reward" data-value="boost">
          <Icon name="rocket" size={12} />×{item.boost}
        </span>
      ) : null}
    </span>
  );
}
