import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";
import { useQuests } from "../gamification/api";
import { ordered, QuestCard, type QuestItem, useNow } from "../gamification/quests/QuestList";
import type { CampaignView } from "./api";
import { useCampaignName } from "./CampaignBadge";

/**
 * Issue 523: a campaign's objectives on its page — each as the quests page shows it, with the member's
 * progress while it is open (today's count, its time left, done or not), and the others (a day still to
 * come, a campaign not running) with their texts and rewards, marked « not open yet ».
 */
export function CampaignObjectives({ view }: { view: CampaignView }) {
  const t = useT();
  const campaignName = useCampaignName();
  const now = useNow();
  const mine = useQuests();
  const quests = view.quests ?? [];
  if (!quests.length) return null;
  const open = new Map((Array.isArray(mine.data) ? mine.data : []).map((q) => [q.key, q]));
  const current: QuestItem[] = [];
  const later: QuestItem[] = [];
  for (const quest of quests) {
    const found = open.get(quest.id ?? `${view.key}.${quest.key}`);
    if (found) {
      current.push({ ...found, campaign: null });
      continue;
    }
    later.push({
      key: quest.id ?? `${view.key}.${quest.key}`,
      kind: quest.kind ?? "quest",
      label: quest.label,
      description: quest.description ?? null,
      icon: quest.icon ?? null,
      period: quest.period ?? null,
      completed: false,
      steps: [],
      rewards: quest.rewards ?? [],
      gifts: quest.gifts ?? [],
      translations: quest.translations ?? null,
      campaign: null,
    });
  }
  const { open: todo, done } = ordered(current);
  const total = current.length;
  return (
    <section className="campaign-objectives" id="objectives" aria-labelledby="campaign-objectives-title">
      <header className="campaign-objectives__head">
        <h2 id="campaign-objectives-title">
          <Icon name="target" size={20} />
          {t("campaigns:objectives.title")}
        </h2>
        {total ? (
          <p className="campaign-objectives__count">
            {t("campaigns:objectives.done", { done: done.length, count: total })}
          </p>
        ) : null}
      </header>
      <p className="campaign-objectives__intro">
        {t("campaigns:objectives.intro", {
          name: campaignName({ key: view.key, names: view.names ?? null, name: view.name }),
        })}
      </p>
      <ul className="quest-grid">
        {[...todo, ...done].map((quest) => (
          <QuestCard key={quest.key} quest={quest} now={now} />
        ))}
        {later.map((quest) => (
          <QuestCard key={quest.key} quest={quest} now={now} upcoming />
        ))}
      </ul>
    </section>
  );
}
