import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useShellPreference } from "../../../shell/preferences";
import {
  type CardPack,
  cardImage,
  type MediaCard,
  useCardSets,
  useMyCards,
  useOpenPack,
  usePacks,
} from "../../cards/api";
import { useCollectsCards } from "../../cards/collects";
import { packName } from "../../cards/packBooster";
import { GAME_ICONS, gamesLeft, type HubGame, useGamesHub } from "../../games/api";
import { type AchievementView, toQuestItem, useAchievements, useProgression } from "../../gamification/api";
import { useMyStreak } from "../../gamification/boost";
import { fillDays, useTimeline } from "../../gamification/progression/GainTimeline";
import { deadlineOf, ordered, type QuestItem, useQuestText } from "../../gamification/quests/QuestList";
import type { Product } from "../../marketplace/api";
import { Empty, Ghosts, Group, Item, Pill, Screen, Section, Tile, Tiles, useAgo, useAllowed } from "./kit";
import { ShopCard } from "./shop";
import { BottomSheet, Chips, Progress } from "./ui";
import "./play.css";

/**
 * « Play » in the phone app (issue 548): my level, my coins and my streak at the top, the ways in (quests,
 * achievements, progression, cards, games, the shop, the projects — those my menu holds), today's quests, my
 * card packs waiting, what the shop puts forward; then each part a screen of its own. The games themselves open
 * the portal's page (their own full screen). Whoever chose « no game » keeps the shop and the projects only.
 */
const RING = 2 * Math.PI * 47;

type Operations = components["schemas"]["OperationsOut"];

/** What « no game » leaves: the play gauge's own word. */
function useGaming() {
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  return play !== "none";
}

/** My quests, asked only when the menu holds them (the same cache as the portal's quest list). */
function useMyQuests(enabled: boolean) {
  return useQuery({
    queryKey: ["gamification", "quests"],
    enabled,
    queryFn: async () =>
      (
        ((await api.GET("/api/v1/me/quests")).data ?? []) as unknown as Parameters<typeof toQuestItem>[0][]
      ).map(toQuestItem),
  });
}

/** The shop's whole catalogue (the same cache as the shop's « everything »), asked only when it is in the menu. */
function useCatalogue(enabled: boolean) {
  return useQuery({
    queryKey: ["marketplace", "products", {}],
    enabled,
    queryFn: async () =>
      ((await api.GET("/api/v1/marketplace/products", { params: { query: {} } })).data ?? []) as Product[],
  });
}

function LevelRing({ ratio, level }: { ratio: number; level: number | null }) {
  const t = useT();
  return (
    <span className="mc-play__ring" style={{ "--mc-level": ratio } as CSSProperties}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="47" />
        <circle
          cx="50"
          cy="50"
          r="47"
          className="mc-play__ring-fill"
          strokeDasharray={RING}
          strokeDashoffset={RING * (1 - ratio)}
        />
      </svg>
      <span className="mc-play__ring-level">
        <small>{t("media:center.play.levelShort")}</small>
        <strong>{level ?? "—"}</strong>
      </span>
    </span>
  );
}

function useLevel() {
  const progression = useProgression();
  const data = typeof progression.data?.level === "number" ? progression.data : undefined;
  const span = data?.next_level_at ? data.next_level_at - data.level_floor : 0;
  const ratio =
    data && span > 0 ? Math.min(1, Math.max(0, (data.xp - data.level_floor) / span)) : data ? 1 : 0;
  return { data, ratio, pending: progression.isPending };
}

/** The top of « play »: my level round, the XP to the next one, my coins, my streak. */
function PlayHero({ gaming }: { gaming: boolean }) {
  const t = useT();
  const format = useFormat();
  const { data, ratio } = useLevel();
  const streak = useMyStreak();
  const days = gaming && streak.data?.enabled ? (streak.data.days ?? 0) : 0;
  if (!data) return null;
  return (
    <section className="mc-play__hero" aria-label={t("gamification:progression.title")}>
      {gaming ? <LevelRing ratio={ratio} level={data.level} /> : null}
      <div className="mc-play__hero-text">
        {gaming ? (
          <strong>
            {data.next_level_at
              ? t("gamification:progression.next", {
                  remaining: Math.max(0, data.next_level_at - data.xp),
                  next: data.level + 1,
                })
              : t("gamification:progression.max")}
          </strong>
        ) : null}
        <span className="mc-play__chips">
          <span className="mc-play__chip" data-kind="coins">
            <Icon name="coins" size={15} />
            {t("media:center.play.coins", { amount: format.number(data.coins) })}
          </span>
          {days ? (
            <span className="mc-play__chip" data-kind="streak">
              <Icon name="flame" size={15} />
              {t("gamification:streak.days", { count: days })}
            </span>
          ) : null}
          {gaming && data.achievements ? (
            <span className="mc-play__chip">
              <Icon name="trophy" size={15} />
              {t("gamification:progression.achievements", { count: data.achievements })}
            </span>
          ) : null}
        </span>
      </div>
    </section>
  );
}

export function PlayView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const gaming = useGaming();
  const collects = useCollectsCards();
  const can = {
    quests: gaming && allowed("community.quests"),
    achievements: gaming && allowed("community.achievements"),
    progression: gaming && allowed("gamification.progression"),
    cards: gaming && collects && allowed("cards.collection"),
    games: gaming && allowed("games.page"),
    shop: allowed("marketplace.catalog"),
    projects: allowed("marketplace.projects"),
  };
  const quests = useMyQuests(can.quests);
  const packs = usePacks(can.cards);
  const catalogue = useCatalogue(can.shop);
  const open = ordered(quests.data ?? []).open;
  const unopened = (packs.data ?? []).filter((p) => !p.opened_at);
  const featured = (catalogue.data ?? []).filter((p) => p.featured && !p.owned).slice(0, 12);
  const go = (to: string) => navigate(to, { viewTransition: true });
  const playing = can.games || can.quests;
  const nothing = !Object.values(can).some(Boolean);

  return (
    <Screen
      title={t(playing ? "media:center.dock.play" : "media:center.dock.shop")}
      scrolled={scrolled}
      className="mc-play"
    >
      <PlayHero gaming={gaming} />
      {nothing ? <Empty page icon="gamepad" title={t("media:center.play.nothing")} /> : null}
      <Tiles label={t("media:center.play.ways")}>
        {can.quests ? (
          <Tile
            icon="target"
            tone="play"
            label={t("nav:nav.community_quests")}
            hint={open.length ? t("gamification:quests.group.open", { count: open.length }) : undefined}
            badge={open.length || undefined}
            onClick={() => go("/app/play/quests")}
          />
        ) : null}
        {can.achievements ? (
          <Tile
            icon="trophy"
            tone="shop"
            label={t("nav:nav.community_achievements")}
            onClick={() => go("/app/play/achievements")}
          />
        ) : null}
        {can.progression ? (
          <Tile
            icon="trending"
            tone="stats"
            label={t("nav:nav.progression")}
            onClick={() => go("/app/play/progression")}
          />
        ) : null}
        {can.cards ? (
          <Tile
            icon="layers"
            tone="media"
            label={t("nav:nav.cards")}
            hint={unopened.length ? t("gamification:cards.packs", { count: unopened.length }) : undefined}
            badge={unopened.length || undefined}
            onClick={() => go("/app/play/cards")}
          />
        ) : null}
        {can.games ? (
          <Tile
            icon="gamepad"
            tone="community"
            label={t("nav:nav.games")}
            onClick={() => go("/app/play/games")}
          />
        ) : null}
        {can.shop ? (
          <Tile icon="shop" tone="content" label={t("nav:nav.marketplace")} onClick={() => go("/app/shop")} />
        ) : null}
        {can.projects ? (
          <Tile
            icon="rocket"
            tone="calendar"
            label={t("nav:nav.projects")}
            onClick={() => go("/app/projects")}
          />
        ) : null}
      </Tiles>

      {can.quests && open.length ? (
        <Section
          title={t("media:center.play.todayQuests")}
          more={t("media:center.play.seeAll")}
          onMore={() => go("/app/play/quests")}
        >
          <ul className="mc-quests">
            {open.slice(0, 3).map((quest) => (
              <QuestCard key={quest.key} quest={quest} compact />
            ))}
          </ul>
        </Section>
      ) : null}

      {can.cards && unopened.length ? (
        <button type="button" className="mc-play__packs" onClick={() => go("/app/play/cards")}>
          <span className="mc-play__packs-stack" aria-hidden="true">
            {unopened.slice(0, 3).map((pack, i) => (
              <PackFace key={pack.id} pack={pack} style={{ "--i": i } as CSSProperties} />
            ))}
          </span>
          <span className="mc-play__packs-text">
            <strong>{t("gamification:cards.packs", { count: unopened.length })}</strong>
            <span className="mc-link">
              {t("gamification:cards.openThem")}
              <Icon name="chevron-right" size={16} />
            </span>
          </span>
        </button>
      ) : null}

      {can.shop && featured.length ? (
        <Section
          title={t("media:center.shop.featured")}
          more={t("media:center.play.seeAll")}
          onMore={() => go("/app/shop")}
        >
          <div className="mc-shop__row">
            {featured.map((product) => (
              <ShopCard key={product.key} product={product} />
            ))}
          </div>
        </Section>
      ) : null}
    </Screen>
  );
}

// --- quests ------------------------------------------------------------------------------------------------
type QuestFilter = "all" | "day" | "week" | "month" | "once" | "challenge";
const QUEST_FILTERS: QuestFilter[] = ["all", "day", "week", "month", "once", "challenge"];

function fits(quest: QuestItem, filter: QuestFilter): boolean {
  if (filter === "all") return true;
  if (filter === "once") return quest.kind === "quest";
  if (filter === "challenge") return quest.kind === "challenge";
  if (quest.kind !== "daily") return false;
  const period = quest.period ?? "day";
  return period === filter;
}

function QuestCard({ quest, compact = false }: { quest: QuestItem; compact?: boolean }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const text = useQuestText()(quest);
  const kind =
    quest.kind === "daily" && quest.period && quest.period !== "day" ? `daily_${quest.period}` : quest.kind;
  const deadline = deadlineOf(quest);
  const steps = quest.completed ? [{ current: 1, target: 1 }] : quest.steps;
  const current = steps.reduce((sum, s) => sum + Math.min(s.current, s.target), 0);
  const target = steps.reduce((sum, s) => sum + s.target, 0) || 1;
  const percent = (current / target) * 100;
  return (
    <li className="mc-quest" data-done={quest.completed || undefined} data-kind={quest.kind}>
      <span className="mc-quest__icon" aria-hidden="true">
        <Icon name={quest.completed ? "check" : (quest.icon ?? "target")} size={20} />
      </span>
      <span className="mc-quest__body">
        <span className="mc-quest__kind">{t(`gamification:quests.kind.${kind}`)}</span>
        <strong className="mc-quest__label">{text.label}</strong>
        {!compact && text.description ? <span className="mc-quest__desc">{text.description}</span> : null}
        <span className="mc-quest__progress">
          <Progress percent={percent} label={text.label} />
          <small>
            {quest.completed
              ? t("gamification:quests.completed")
              : t("gamification:achievements.progress", {
                  current: format.number(current),
                  target: format.number(target),
                })}
          </small>
        </span>
        <span className="mc-quest__foot">
          {quest.rewards.map((reward) => (
            <Pill key={reward.value} tone={reward.value === "coins" ? "warning" : "info"}>
              {t("gamification:quests.reward", {
                amount: format.number(reward.amount),
                value: t(`gamification:value.${reward.value}`),
              })}
            </Pill>
          ))}
          {(quest.gifts ?? []).map((gift) => (
            <Pill key={gift} tone="success">
              <Icon name="gift" size={12} />
              {gift}
            </Pill>
          ))}
          {!quest.completed && deadline ? (
            <span className="mc-quest__when">
              <Icon name="hourglass" size={13} />
              {t("media:center.play.ends", { when: ago(new Date(deadline).toISOString()) })}
            </span>
          ) : null}
        </span>
      </span>
    </li>
  );
}

export function QuestsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const allowed = useAllowed();
  const gaming = useGaming();
  const [filter, setFilter] = useState<QuestFilter>("all");
  const quests = useMyQuests(gaming && allowed("community.quests"));
  const chosen = (quests.data ?? []).filter((q) => fits(q, filter));
  const { open, done } = ordered(chosen);
  const available = QUEST_FILTERS.filter((f) => f === "all" || (quests.data ?? []).some((q) => fits(q, f)));
  return (
    <Screen
      title={t("nav:nav.community_quests")}
      scrolled={scrolled}
      back="/app/play"
      top={
        available.length > 2 ? (
          <Chips
            label={t("gamification:quests.filter.label")}
            value={filter}
            onChange={setFilter}
            options={available.map((f) => ({ value: f, label: t(`gamification:quests.filter.${f}`) }))}
          />
        ) : null
      }
    >
      {quests.isPending ? (
        <Ghosts count={4} />
      ) : !chosen.length ? (
        <Empty page icon="target" title={t("gamification:quests.empty")} />
      ) : (
        <>
          {open.length ? (
            <Section title={t("gamification:quests.group.open", { count: open.length })}>
              <ul className="mc-quests">
                {open.map((quest) => (
                  <QuestCard key={quest.key} quest={quest} />
                ))}
              </ul>
            </Section>
          ) : null}
          {done.length ? (
            <Section title={t("gamification:quests.group.done", { count: done.length })}>
              <ul className="mc-quests">
                {done.map((quest) => (
                  <QuestCard key={quest.key} quest={quest} />
                ))}
              </ul>
            </Section>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// --- achievements --------------------------------------------------------------------------------------------
const RARITY_ORDER = ["legendary", "epic", "rare", "common"];

export function AchievementsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const query = useAchievements();
  const [shown, setShown] = useState<"all" | "unlocked" | "locked">("all");
  const [picked, setPicked] = useState<AchievementView | null>(null);
  const all = query.data ?? [];
  const unlocked = all.filter((a) => a.state === "unlocked");
  const list = all
    .filter((a) =>
      shown === "all" ? true : shown === "unlocked" ? a.state === "unlocked" : a.state !== "unlocked",
    )
    .sort((a, b) => {
      if ((a.state === "unlocked") !== (b.state === "unlocked")) return a.state === "unlocked" ? -1 : 1;
      return RARITY_ORDER.indexOf(a.rarity ?? "common") - RARITY_ORDER.indexOf(b.rarity ?? "common");
    });
  return (
    <Screen
      title={t("nav:nav.community_achievements")}
      scrolled={scrolled}
      back="/app/play"
      top={
        <Chips
          label={t("gamification:achievements.title")}
          value={shown}
          onChange={setShown}
          options={[
            { value: "all", label: t("gamification:achievements.all") },
            { value: "unlocked", label: t("gamification:achievements.unlocked") },
            { value: "locked", label: t("gamification:achievements.locked") },
          ]}
        />
      }
    >
      {query.isPending ? (
        <Ghosts count={3} />
      ) : !all.length ? (
        <Empty page icon="trophy" title={t("media:center.play.noAchievements")} />
      ) : (
        <>
          <div className="mc-play__summary mc-pad">
            <strong>
              {t("gamification:achievements.summary", {
                unlocked: format.number(unlocked.length),
                total: format.number(all.length),
              })}
            </strong>
            <Progress
              percent={(unlocked.length / all.length) * 100}
              label={t("gamification:achievements.title")}
            />
          </div>
          <ul className="mc-badges">
            {list.map((achievement, i) => (
              <li key={achievement.key} style={{ "--i": Math.min(i, 20) } as CSSProperties}>
                <button
                  type="button"
                  className="mc-badge"
                  data-state={achievement.state}
                  data-rarity={achievement.rarity ?? "common"}
                  onClick={() => setPicked(achievement)}
                >
                  <span className="mc-badge__medal" aria-hidden="true">
                    <Icon
                      name={achievement.state === "hidden" ? "lock" : (achievement.icon ?? "trophy")}
                      size={26}
                    />
                  </span>
                  <span className="mc-badge__label">
                    {achievement.state === "hidden"
                      ? t("gamification:achievements.hidden")
                      : (achievement.label ?? achievement.key)}
                  </span>
                  {achievement.state !== "unlocked" && achievement.progress?.length ? (
                    <Progress percent={percentOf(achievement.progress)} />
                  ) : null}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {picked ? <AchievementSheet achievement={picked} onClose={() => setPicked(null)} /> : null}
    </Screen>
  );
}

function percentOf(progress: Array<{ current: number; target: number }>): number {
  const current = progress.reduce((sum, p) => sum + Math.min(p.current, p.target), 0);
  const target = progress.reduce((sum, p) => sum + p.target, 0) || 1;
  return (current / target) * 100;
}

function AchievementSheet({ achievement, onClose }: { achievement: AchievementView; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  const hidden = achievement.state === "hidden";
  const label = hidden ? t("gamification:achievements.hidden") : (achievement.label ?? achievement.key);
  return (
    <BottomSheet label={label} onClose={onClose}>
      <div
        className="mc-badge-sheet"
        data-state={achievement.state}
        data-rarity={achievement.rarity ?? "common"}
      >
        <span className="mc-badge__medal mc-badge__medal--big" aria-hidden="true">
          <Icon name={hidden ? "lock" : (achievement.icon ?? "trophy")} size={42} />
        </span>
        <h2>{label}</h2>
        <span className="mc-play__chips">
          {achievement.rarity ? (
            <Pill tone={achievement.rarity === "legendary" ? "warning" : "info"}>
              {t(`gamification:achievements.rarity.${achievement.rarity}`)}
            </Pill>
          ) : null}
          {typeof achievement.unlock_share === "number" ? (
            <Pill>
              {t("gamification:achievements.share", { share: Math.round(achievement.unlock_share) })}
            </Pill>
          ) : null}
        </span>
        {!hidden && achievement.description ? <p>{achievement.description}</p> : null}
        {achievement.state === "unlocked" && achievement.unlocked_at ? (
          <p className="mc-muted">
            {t("gamification:achievements.unlockedOn", {
              date: format.date(achievement.unlocked_at, "long"),
            })}
          </p>
        ) : null}
        {achievement.state !== "unlocked"
          ? (achievement.progress ?? [])
              .map((step, n) => ({ ...step, id: `${achievement.key}:${n}` }))
              .map((step) => (
                <span className="mc-quest__progress" key={step.id}>
                  <Progress percent={(Math.min(step.current, step.target) / (step.target || 1)) * 100} />
                  <small>
                    {t("gamification:achievements.progress", {
                      current: format.number(step.current),
                      target: format.number(step.target),
                    })}
                  </small>
                </span>
              ))
          : null}
        {achievement.rewards?.length || achievement.unlocks?.length ? (
          <div className="mc-badge-sheet__gives">
            <strong>{t("gamification:achievements.gives")}</strong>
            <span className="mc-play__chips">
              {(achievement.rewards ?? []).map((reward) => (
                <Pill key={reward.value} tone={reward.value === "coins" ? "warning" : "info"}>
                  {t("gamification:quests.reward", {
                    amount: format.number(reward.amount),
                    value: t(`gamification:value.${reward.value}`),
                  })}
                </Pill>
              ))}
              {(achievement.unlocks ?? []).map((unlock) => (
                <Pill key={unlock.product} tone="success">
                  <Icon name="gift" size={12} />
                  {unlock.label}
                </Pill>
              ))}
            </span>
          </div>
        ) : null}
      </div>
    </BottomSheet>
  );
}

// --- progression ---------------------------------------------------------------------------------------------
const VALUE_ICONS: Record<string, string> = { xp: "sparkles", coins: "coins", contribution: "handshake" };

export function ProgressionView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const { data, ratio, pending } = useLevel();
  const streak = useMyStreak().data;
  const timeline = useTimeline(30);
  const operations = useQuery({
    queryKey: ["gamification", "app", "operations", 30],
    queryFn: async () =>
      (
        await api.GET("/api/v1/me/progression/operations", {
          params: { query: { days: 30, limit: 30 } as never },
        })
      ).data as Operations,
  });
  const days = fillDays(timeline.data, 29);
  const max = Math.max(1, ...days.map((d) => d.xp));
  const total = days.reduce((sum, d) => sum + d.xp, 0);
  const best = days.reduce((top, d) => (d.xp > top.xp ? d : top), days[0] ?? { day: "", xp: 0 });
  const recent = streak?.recent?.slice(-14) ?? [];
  return (
    <Screen title={t("nav:nav.progression")} scrolled={scrolled} back="/app/play" className="mc-play">
      {pending ? (
        <Ghosts count={3} />
      ) : data ? (
        <section className="mc-play__level" aria-label={t("gamification:progression.title")}>
          <LevelRing ratio={ratio} level={data.level} />
          <strong>
            {data.next_level_at
              ? t("gamification:progression.next", {
                  remaining: Math.max(0, data.next_level_at - data.xp),
                  next: data.level + 1,
                })
              : t("gamification:progression.max")}
          </strong>
          <span className="mc-play__figures">
            <span>
              <strong>{format.number(data.xp)}</strong>
              <small>{t("gamification:value.xp")}</small>
            </span>
            <span>
              <strong>{format.number(data.coins)}</strong>
              <small>{t("gamification:value.coins")}</small>
            </span>
            <span>
              <strong>{format.number(data.contribution)}</strong>
              <small>{t("gamification:value.contribution")}</small>
            </span>
          </span>
        </section>
      ) : null}

      <Section title={t("media:center.play.month")}>
        <div className="mc-play__card mc-pad-card">
          <p className="mc-muted">
            {t("media:center.play.monthXp", { xp: format.number(total) })}
            {best?.xp
              ? ` · ${t("media:center.play.bestDay", { date: format.date(best.day), xp: format.number(best.xp) })}`
              : ""}
          </p>
          <div className="mc-play__bars" aria-hidden="true">
            {days.map((d) => (
              <span
                key={d.day}
                style={{ "--h": d.xp / max } as CSSProperties}
                data-empty={d.xp ? undefined : true}
              />
            ))}
          </div>
          <table className="mc-sr">
            <caption>{t("media:center.play.month")}</caption>
            <tbody>
              {days
                .filter((d) => d.xp)
                .map((d) => (
                  <tr key={d.day}>
                    <th scope="row">{format.date(d.day)}</th>
                    <td>
                      {t("gamification:quests.reward", { amount: d.xp, value: t("gamification:value.xp") })}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </Section>

      {streak?.enabled ? (
        <Section title={t("gamification:streak.title", { days: streak.days })}>
          <div className="mc-play__card mc-pad-card">
            <p className="mc-muted">
              {streak.today
                ? t("gamification:streak.safe")
                : streak.days
                  ? t("gamification:streak.atRisk")
                  : t("gamification:streak.start")}
            </p>
            <ol className="mc-streak" aria-label={t("gamification:streak.recent")}>
              {recent.map((day) => (
                <li key={day.day} data-state={day.state} title={t(`gamification:streak.state.${day.state}`)}>
                  <span className="mc-sr">
                    {format.date(day.day)} — {t(`gamification:streak.state.${day.state}`)}
                  </span>
                </li>
              ))}
            </ol>
            <span className="mc-play__chips">
              <Pill tone="warning">
                <Icon name="flame" size={12} />
                {t("gamification:streak.best")} · {t("gamification:streak.days", { count: streak.best })}
              </Pill>
              <Pill tone="info">
                <Icon name="snowflake" size={12} />
                {t("gamification:streak.freezes")} · {format.number(streak.freezes)}
              </Pill>
              {streak.next ? (
                <Pill tone="success">
                  {t("gamification:streak.tierDay", { days: streak.next.days })} · ×{streak.next.multiplier}
                </Pill>
              ) : null}
            </span>
          </div>
        </Section>
      ) : null}

      <Section title={t("media:center.play.history")}>
        {operations.isPending ? (
          <Ghosts count={4} />
        ) : !operations.data?.items?.length ? (
          <Empty icon="sparkles" title={t("media:center.play.noHistory")} />
        ) : (
          <Group>
            {operations.data.items.map((op) => (
              <Item
                key={op.id}
                icon={VALUE_ICONS[op.value] ?? "sparkles"}
                tone={op.delta < 0 ? "muted" : op.level_up ? "success" : undefined}
                title={op.label ?? op.title ?? op.name ?? t(`gamification:kind.${op.kind}`)}
                subtitle={op.reason ?? format.dateTime(op.occurred_at)}
                meta={
                  <span className="mc-play__delta" data-negative={op.delta < 0 || undefined}>
                    {op.delta > 0 ? "+" : ""}
                    {format.number(op.delta)} {t(`gamification:value.${op.value}`)}
                  </span>
                }
              />
            ))}
          </Group>
        )}
      </Section>
    </Screen>
  );
}

// --- cards ---------------------------------------------------------------------------------------------------
function PackFace({ pack, style }: { pack: CardPack; style?: CSSProperties }) {
  const art = cardImage(pack.look?.poster ?? null, "w342");
  return (
    <span className="mc-pack" style={style} data-family={pack.look?.family ?? undefined}>
      {art ? <img src={art} alt="" loading="lazy" /> : <Icon name="layers" size={28} />}
    </span>
  );
}

function CardFace({ card, index }: { card: MediaCard; index: number }) {
  const t = useT();
  const art = cardImage(card.role_art ?? card.art ?? card.set_poster ?? null, "w342");
  return (
    <li className="mc-drawn" data-rarity={card.rarity} style={{ "--i": index } as CSSProperties}>
      <span className="mc-drawn__inner">
        <span className="mc-drawn__back" aria-hidden="true">
          <Icon name="sparkles" size={26} />
        </span>
        <span className="mc-drawn__front">
          {art ? <img src={art} alt="" /> : <Icon name="film" size={26} />}
          {card.new ? <span className="mc-drawn__new">{t("media:center.play.newCard")}</span> : null}
          <span className="mc-drawn__name">
            <strong>{card.name}</strong>
            <small>{t(`gamification:achievements.rarity.${card.rarity}`)}</small>
          </span>
        </span>
      </span>
    </li>
  );
}

export function CardsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const collects = useCollectsCards();
  const summary = useMyCards();
  const packs = usePacks(collects);
  const sets = useCardSets("", true, 1);
  const opening = useOpenPack();
  const [opened, setOpened] = useState<CardPack | null>(null);
  const unopened = (packs.data ?? []).filter((p) => !p.opened_at);
  const data = summary.data;
  return (
    <Screen title={t("nav:nav.cards")} scrolled={scrolled} back="/app/play" className="mc-play">
      {data ? (
        <section
          className="mc-play__figures mc-play__figures--cards"
          aria-label={t("gamification:cards.summary")}
        >
          <span>
            <strong>
              {format.number(data.unique)}
              <small>/{format.number(data.cards)}</small>
            </strong>
            <small>{t("gamification:cards.stats.cards")}</small>
          </span>
          <span>
            <strong>{format.number(data.copies)}</strong>
            <small>{t("gamification:cards.stats.copies")}</small>
          </span>
          <span>
            <strong>
              {format.number(data.sets_started)}
              <small>/{format.number(data.sets)}</small>
            </strong>
            <small>{t("gamification:cards.stats.sets")}</small>
          </span>
        </section>
      ) : summary.isPending ? (
        <Ghosts count={1} />
      ) : null}

      {unopened.length ? (
        <Section title={t("gamification:cards.packs", { count: unopened.length })}>
          <ul className="mc-packs">
            {unopened.map((pack) => (
              <li key={pack.id}>
                <PackFace pack={pack} />
                <span className="mc-packs__text">
                  <strong>{packName(t, pack)}</strong>
                  <small>{t("gamification:cards.pack.cards", { count: pack.count })}</small>
                </span>
                <button
                  type="button"
                  className="mc-button mc-button--primary"
                  disabled={opening.isPending}
                  onClick={() => opening.mutate(pack.id, { onSuccess: (result) => setOpened(result) })}
                >
                  <Icon
                    name={opening.isPending && opening.variables === pack.id ? "spinner" : "gift"}
                    size={16}
                  />
                  {opening.isPending && opening.variables === pack.id
                    ? t("gamification:cards.pack.opening")
                    : t("gamification:cards.pack.open")}
                </button>
              </li>
            ))}
          </ul>
          {opening.isError ? (
            <p className="mc-error mc-pad" role="alert">
              {t("gamification:cards.pack.failed")}
            </p>
          ) : null}
        </Section>
      ) : null}

      <Section
        title={t("media:center.play.sets")}
        more={t("media:center.play.allCards")}
        onMore={() => navigate("/cards")}
      >
        {sets.isPending ? (
          <Ghosts count={2} />
        ) : !sets.data?.items?.length ? (
          <Empty icon="layers" title={t("media:center.play.noSets")} />
        ) : (
          <ul className="mc-sets">
            {sets.data.items.map((set) => {
              const poster = cardImage(set.poster, "w342");
              return (
                <li key={set.key}>
                  <button type="button" className="mc-set" onClick={() => navigate(`/cards/sets/${set.key}`)}>
                    <span className="mc-set__art">
                      {poster ? <img src={poster} alt="" loading="lazy" /> : <Icon name="layers" size={24} />}
                    </span>
                    <strong>{set.name}</strong>
                    <Progress percent={(set.owned / (set.size || 1)) * 100} label={set.name} />
                    <small>
                      {format.number(set.owned)}/{format.number(set.size)}
                    </small>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Section>

      {opened ? (
        <BottomSheet
          label={packName(t, opened)}
          title={packName(t, opened)}
          onClose={() => setOpened(null)}
          footer={
            <button
              type="button"
              className="mc-button mc-button--primary mc-button--block"
              onClick={() => setOpened(null)}
            >
              {t("gamification:levelUp.continue")}
            </button>
          }
        >
          <ul className="mc-drawns" aria-live="polite">
            {opened.cards.map((card, i) => (
              <CardFace key={`${card.id}-${card.copy ?? i}`} card={card} index={i} />
            ))}
          </ul>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

// --- games ---------------------------------------------------------------------------------------------------
function gamePath(game: HubGame): string {
  if (game.key === "cinemot") return "/games/cinemot";
  if (game.solo) return `/games/play/${game.key}`;
  return `/games/party?game=${game.key}`;
}

export function GamesView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const hub = useGamesHub();
  const data = hub.data;
  const live = (data?.parties ?? []).filter((p) => p.status === "lobby" || p.status === "playing");
  return (
    <Screen title={t("nav:nav.games")} scrolled={scrolled} back="/app/play" className="mc-play">
      {hub.isPending ? (
        <Ghosts count={4} />
      ) : !data?.enabled ? (
        <Empty page icon="gamepad" title={t("media:center.play.gamesOff")} />
      ) : (
        <>
          {data.cinemot ? (
            <button type="button" className="mc-play__cinemot" onClick={() => navigate("/games/cinemot")}>
              <span className="mc-play__cinemot-icon" aria-hidden="true">
                <Icon name={data.cinemot.won ? "check" : "type"} size={26} />
              </span>
              <span>
                <strong>{t("gamification:games.game.cinemot.name")}</strong>
                <small>
                  {data.cinemot.won
                    ? t("media:center.play.cinemotWon")
                    : t("gamification:games.game.cinemot.pitch")}
                </small>
              </span>
              <Icon name="external" size={16} />
            </button>
          ) : null}
          <Tiles label={t("nav:nav.games")}>
            {data.games
              .filter((game) => game.key !== "cinemot")
              .map((game) => {
                const quota = gamesLeft(game);
                return (
                  <Tile
                    key={game.key}
                    icon={GAME_ICONS[game.key] ?? "gamepad"}
                    tone="play"
                    label={t(`gamification:games.game.${game.key}.name`)}
                    hint={quota ? t("gamification:games.today.short", quota) : undefined}
                    onClick={() => navigate(gamePath(game))}
                  />
                );
              })}
          </Tiles>
          {data.party ? (
            <Group title={t("gamification:games.party.title")}>
              {live.map((party) => (
                <Item
                  key={party.code}
                  icon={GAME_ICONS[party.game] ?? "users"}
                  title={t(`gamification:games.game.${party.game}.name`)}
                  subtitle={`${t("gamification:games.party.codeIs", { code: party.code })} · ${t(`gamification:games.party.status.${party.status}`)}`}
                  meta={party.host ? t("gamification:games.party.hosting") : undefined}
                  external
                  onClick={() => navigate(`/games/party/${party.code}`)}
                />
              ))}
              <Item
                icon="plus"
                title={t("gamification:games.party.open")}
                external
                onClick={() => navigate("/games/party")}
              />
            </Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}
