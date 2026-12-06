import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useId, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useCalendar } from "../../calendar/api";
import { CATEGORY_ICONS, categoryOf } from "../../calendar/MonthGrid";
import {
  type CommunityEvent,
  useCommunityEvents,
  useFeed,
  useMembers,
  useProfile,
} from "../../community/api";
import { MemberAvatar, type MemberLook } from "../../community/MemberFace";
import {
  type Proposal,
  useCreateProposal,
  useParticipations,
  useProposal,
  useProposalActions,
  useProposals,
} from "../../community/projects/api";
import { useAchievements } from "../../gamification/api";
import { type NewsCard, useNewsList } from "../../news/api";
import {
  Empty,
  Fab,
  Ghosts,
  Group,
  Item,
  Pill,
  Prose,
  Screen,
  Section,
  Tile,
  Tiles,
  useAgo,
  useAllowed,
  useGo,
} from "./kit";
import { BottomSheet, Chips, Sentinel } from "./ui";
import "./community.css";

/**
 * The community in the phone app (issue 548): the tab's hub — where to go (news, agenda, events, proposals,
 * leaderboards, members, campaigns, projects: what the member's menu holds), the latest news, what is coming,
 * the week's podium, the proposals to support, what the others just did — then each part as its own screen:
 * the members and a member's profile, the leaderboards, the events, the proposals (a vote, a hand, a new one).
 */
type Rank = components["schemas"]["CommunityRankOut"];
type Board = components["schemas"]["CommunityLeaderboardOut"];
type FeedItem = components["schemas"]["CommunityFeedItemOut"];
type Participation = "contributor" | "tester" | "helper";

const DAY = 86_400_000;
const PERIODS = ["week", "month", "year", "all"] as const;
const ROLES: Participation[] = ["contributor", "tester", "helper"];

function useMetrics(enabled = true) {
  return useQuery({
    queryKey: ["community", "leaderboards"],
    enabled,
    retry: false,
    queryFn: async () => ((await api.GET("/api/v1/community/leaderboards")).data ?? []) as string[],
  });
}

function useBoard(metric: string, period: string, enabled = true) {
  return useQuery({
    queryKey: ["community", "leaderboard", metric, period],
    enabled,
    retry: false,
    queryFn: async () =>
      (
        await api.GET("/api/v1/community/leaderboards/{metric}", {
          params: { path: { metric }, query: { period: period as (typeof PERIODS)[number] } },
        })
      ).data as Board,
  });
}

function nameOf(row: { display_name?: string | null }, fallback: string): string {
  return row.display_name ?? fallback;
}

// --- the hub -----------------------------------------------------------------------------------------------
export function CommunityView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const to = (path: string) => () => navigate(path, { viewTransition: true });
  const tiles = [
    { key: "news.page", icon: "newspaper", label: t("nav:nav.news"), path: "/app/news", tone: "content" },
    {
      key: "calendar.page",
      icon: "calendar",
      label: t("nav:nav.calendar"),
      path: "/app/agenda",
      tone: "calendar",
    },
    {
      key: "community.events",
      icon: "party",
      label: t("nav:nav.community_events"),
      path: "/app/community/events",
      tone: "community",
    },
    {
      key: "community.proposals",
      icon: "lightbulb",
      label: t("nav:nav.community_proposals"),
      path: "/app/community/proposals",
      tone: "play",
    },
    {
      key: "community.leaderboards",
      icon: "trophy",
      label: t("nav:nav.community_leaderboards"),
      path: "/app/community/leaderboards",
      tone: "shop",
    },
    {
      key: "community.members",
      icon: "users",
      label: t("nav:nav.community_members"),
      path: "/app/community/members",
      tone: "media",
    },
    {
      key: "campaigns.list",
      icon: "star",
      label: t("nav:nav.campaigns"),
      path: "/app/campaigns",
      tone: "stats",
    },
    {
      key: "marketplace.projects",
      icon: "rocket",
      label: t("nav:nav.projects"),
      path: "/app/projects",
      tone: "help",
    },
  ].filter((tile) => allowed(tile.key));

  return (
    <Screen title={t("nav:nav.community")} scrolled={scrolled} className="mc-comm">
      {tiles.length ? (
        <Tiles label={t("nav:nav.community")}>
          {tiles.map((tile) => (
            <Tile
              key={tile.key}
              icon={tile.icon}
              label={tile.label}
              tone={tile.tone}
              onClick={to(tile.path)}
            />
          ))}
        </Tiles>
      ) : (
        <Empty page icon="users" title={t("community:discovery.empty")} />
      )}
      {allowed("news.page") ? <LatestNews /> : null}
      {allowed("calendar.page") ? <ComingUp /> : null}
      {allowed("community.leaderboards") || allowed("community.page") ? <WeekPodium /> : null}
      {allowed("community.proposals") ? <ToSupport /> : null}
      {allowed("community.page") ? <Activity /> : null}
    </Screen>
  );
}

function LatestNews() {
  const t = useT();
  const navigate = useNavigate();
  const ago = useAgo();
  const news = useNewsList();
  const items = ((news.data?.items ?? []) as NewsCard[]).slice(0, 3);
  if (!items.length) return null;
  return (
    <Section
      title={t("media:center.community.news")}
      more={t("community:discovery.more")}
      onMore={() => navigate("/app/news", { viewTransition: true })}
    >
      <div className="mc-comm__news">
        {items.map((item) => {
          const picture = item.cover?.pictures?.[0];
          return (
            <button
              key={item.id}
              type="button"
              className="mc-comm__story"
              data-unread={item.unread || undefined}
              onClick={() => navigate(`/app/news/${item.slug}`, { viewTransition: true })}
            >
              <span className="mc-comm__story-art" aria-hidden="true">
                {picture ? <img src={picture} alt="" loading="lazy" /> : <Icon name="newspaper" size={28} />}
              </span>
              <span className="mc-comm__story-text">
                <strong>{item.title}</strong>
                <small>{ago(item.published_at)}</small>
              </span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

function ComingUp() {
  const t = useT();
  const navigate = useNavigate();
  const go = useGo();
  const format = useFormat();
  const [range] = useState(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    return { from, to: new Date(from.getTime() + 8 * DAY) };
  });
  const calendar = useCalendar(range.from, range.to);
  const items = (calendar.data?.items ?? [])
    .filter((item) => item.status !== "cancelled")
    .sort((a, b) => (a.starts_at ?? a.date ?? "").localeCompare(b.starts_at ?? b.date ?? ""))
    .slice(0, 4);
  if (!items.length) return null;
  return (
    <Section
      title={t("media:center.community.soon")}
      more={t("community:discovery.more")}
      onMore={() => navigate("/app/agenda", { viewTransition: true })}
    >
      <Group>
        {items.map((item) => {
          const when = item.starts_at ?? item.date;
          const category = categoryOf({ kind: item.source_kind, category: item.category });
          return (
            <Item
              key={`${item.source_kind}-${item.source_id}`}
              lead={when ? <DateBadge iso={when} /> : undefined}
              icon={CATEGORY_ICONS[category] ?? "calendar"}
              title={item.title}
              subtitle={
                when
                  ? item.all_day || !item.starts_at
                    ? format.date(when, "long")
                    : `${format.weekday(when, "short")} ${format.time(when)}`
                  : undefined
              }
              onClick={item.url_ref ? () => go(item.url_ref) : undefined}
            />
          );
        })}
      </Group>
    </Section>
  );
}

function WeekPodium() {
  const t = useT();
  const navigate = useNavigate();
  const format = useFormat();
  const board = useBoard("xp", "week");
  const entries = board.data?.entries ?? [];
  if (!entries.length) return null;
  const me = board.data?.me;
  return (
    <Section
      title={t("community:overview.leaderboard")}
      more={t("community:discovery.more")}
      onMore={() => navigate("/app/community/leaderboards", { viewTransition: true })}
    >
      <Podium rows={entries.slice(0, 3)} metric="xp" />
      {me ? (
        <p className="mc-muted mc-pad mc-center">
          {t("gamification:leaderboard.myPosition", { rank: me.rank, score: format.number(me.score) })}
        </p>
      ) : null}
    </Section>
  );
}

function ToSupport() {
  const t = useT();
  const navigate = useNavigate();
  const proposals = useProposals();
  const items = [...(proposals.data ?? [])]
    .filter((p) => p.status === "open")
    .sort((a, b) => b.votes - a.votes)
    .slice(0, 3);
  if (!items.length) return null;
  return (
    <Section
      title={t("community:discovery.projects")}
      more={t("community:discovery.more")}
      onMore={() => navigate("/app/community/proposals", { viewTransition: true })}
    >
      <div className="mc-comm__proposals">
        {items.map((proposal) => (
          <ProposalCard key={proposal.id} proposal={proposal} />
        ))}
      </div>
    </Section>
  );
}

function Activity() {
  const t = useT();
  const feed = useFeed();
  const items = (feed.data?.pages ?? []).flatMap((page) => page?.items ?? []).slice(0, 6);
  if (!items.length) return null;
  return (
    <Section title={t("community:overview.activity")}>
      <Group>
        {items.map((item) => (
          <FeedRow key={item.id} item={item} />
        ))}
      </Group>
    </Section>
  );
}

const FEED_KINDS = new Set(["achievement.unlocked", "user.level_up", "quest.completed", "project.created"]);
const FEED_ICONS: Record<string, string> = {
  "achievement.unlocked": "trophy",
  "user.level_up": "arrow-up",
  "quest.completed": "target",
  "project.created": "lightbulb",
};

/** One thing a member just did, in words (an achievement named by its label, never its key). */
function FeedRow({ item }: { item: FeedItem }) {
  const t = useT();
  const ago = useAgo();
  const navigate = useNavigate();
  const achievements = useAchievements();
  const actor = item.anonymous
    ? t("community:feed.anonymous")
    : (item.actor_name ?? t("community:feed.someone"));
  const values = Object.fromEntries(
    Object.entries(item.params ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number"),
  ) as Record<string, string | number>;
  if (item.kind === "achievement.unlocked" && typeof values.achievement === "string") {
    const known = Array.isArray(achievements.data) ? achievements.data : [];
    const found = known.find((a) => a.key === values.achievement);
    if (found) values.achievement = found.label ?? t("community:feed.hiddenAchievement");
  }
  const key = FEED_KINDS.has(item.kind) ? `community:feed.${item.kind}` : "community:feed.generic";
  return (
    <Item
      lead={
        <MemberAvatar
          id={item.actor_id}
          name={actor}
          look={item.look as MemberLook | null | undefined}
          anonymous={item.anonymous}
          size="sm"
        />
      }
      title={t(key, { ...values, actor })}
      subtitle={
        <span className="mc-comm__feed-when">
          <Icon name={FEED_ICONS[item.kind] ?? "sparkles"} size={13} />
          {ago(item.occurred_at)}
        </span>
      }
      onClick={
        item.anonymous
          ? undefined
          : () => navigate(`/app/community/members/${item.actor_id}`, { viewTransition: true })
      }
    />
  );
}

function DateBadge({ iso }: { iso: string }) {
  const format = useFormat();
  const { day, month } = format.dayMonth(iso);
  return (
    <span className="mc-comm__date" aria-hidden="true">
      <strong>{day}</strong>
      <small>{month}</small>
    </span>
  );
}

// --- the podium (shared by the hub and the leaderboards) -----------------------------------------------------
function Podium({ rows, metric }: { rows: Rank[]; metric: string }) {
  const t = useT();
  const navigate = useNavigate();
  const format = useFormat();
  // second, first, third: the winner in the middle, the highest
  const order = [rows[1], rows[0], rows[2]].filter((row): row is Rank => Boolean(row));
  return (
    <ol className="mc-board__podium" aria-label={t("community:leaderboards.podium")}>
      {order.map((row) => {
        const name = row.anonymous
          ? t("gamification:leaderboard.anonymous")
          : nameOf(row, t("gamification:leaderboard.member"));
        const open = row.anonymous
          ? undefined
          : () => navigate(`/app/community/members/${row.user_id}`, { viewTransition: true });
        const face = (
          <>
            <span className="mc-board__face">
              <MemberAvatar
                id={row.user_id}
                name={name}
                look={row.look as MemberLook | null | undefined}
                anonymous={row.anonymous}
                size={row.rank === 1 ? "xl" : "lg"}
              />
              {row.rank === 1 ? (
                <span className="mc-board__crown" aria-hidden="true">
                  <Icon name="crown" size={18} />
                </span>
              ) : null}
            </span>
            <strong className="mc-board__name">
              {name}
              {row.me ? <span className="mc-sr"> ({t("gamification:leaderboard.you")})</span> : null}
            </strong>
            <span className="mc-board__score">
              {format.number(row.score)} {metric === "xp" ? "XP" : ""}
            </span>
          </>
        );
        return (
          <li
            key={row.user_id}
            className="mc-board__place"
            data-rank={row.rank}
            data-me={row.me || undefined}
          >
            {open ? (
              <button type="button" className="mc-board__who" onClick={open}>
                {face}
              </button>
            ) : (
              <span className="mc-board__who">{face}</span>
            )}
            <span className="mc-board__step" aria-hidden="true">
              {row.rank}
            </span>
            <span className="mc-sr">#{row.rank}</span>
          </li>
        );
      })}
    </ol>
  );
}

// --- the leaderboards ----------------------------------------------------------------------------------------
export function LeaderboardsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const metrics = useMetrics();
  const [metric, setMetric] = useState("xp");
  const [period, setPeriod] = useState<(typeof PERIODS)[number]>("week");
  const available = metrics.data ?? [];
  const current = available.includes(metric) ? metric : (available[0] ?? metric);
  const effective = current === "level" ? "all" : period;
  const board = useBoard(current, effective, available.length > 0);
  const entries = board.data?.entries ?? [];
  const me = board.data?.me;
  const meListed = entries.some((row) => row.me);
  return (
    <Screen
      title={t("community:leaderboards.title")}
      scrolled={scrolled}
      back="/app/community"
      className="mc-board"
      top={
        available.length > 1 ? (
          <Chips
            label={t("community:leaderboards.metric")}
            value={current}
            onChange={setMetric}
            options={available.map((value) => ({
              value,
              label: t(`community:leaderboards.metric.${value}`),
            }))}
          />
        ) : undefined
      }
    >
      {current !== "level" ? (
        <div className="mc-pad">
          <fieldset className="mc-segments">
            <legend className="mc-sr">{t("community:leaderboards.period")}</legend>
            {PERIODS.map((value) => (
              <button
                key={value}
                type="button"
                className="mc-segment"
                aria-pressed={value === period}
                onClick={() => setPeriod(value)}
              >
                {t(`community:leaderboards.period.${value}`)}
              </button>
            ))}
          </fieldset>
        </div>
      ) : null}
      {metrics.isError || board.isError || board.data?.state === "unavailable" ? (
        <Empty icon="trophy" title={t("community:leaderboards.unavailable")} />
      ) : board.isPending && available.length ? (
        <Ghosts count={6} />
      ) : !entries.length ? (
        <Empty icon="trophy" title={t("gamification:leaderboard.empty")} />
      ) : (
        <>
          <Podium rows={entries.slice(0, 3)} metric={current} />
          {entries.length > 3 ? (
            <Group>
              {entries.slice(3).map((row) => (
                <RankRow key={row.user_id} row={row} metric={current} />
              ))}
            </Group>
          ) : null}
          {me && !meListed ? (
            <div className="mc-board__mine">
              <Group>
                <RankRow row={me} metric={current} />
              </Group>
            </div>
          ) : null}
          {board.data?.computed_at ? (
            <p className="mc-muted mc-pad mc-center">
              {t("community:leaderboards.asOf", { date: format.dateTime(board.data.computed_at) })}
            </p>
          ) : null}
        </>
      )}
      {!me && entries.length ? (
        <p className="mc-muted mc-pad mc-center">{t("gamification:leaderboard.notRanked")}</p>
      ) : null}
    </Screen>
  );
}

function RankRow({ row, metric }: { row: Rank; metric: string }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const name = row.anonymous
    ? t("gamification:leaderboard.anonymous")
    : nameOf(row, t("gamification:leaderboard.member"));
  const change = typeof row.change === "number" ? row.change : 0;
  return (
    <li className="mc-item mc-board__row" data-me={row.me || undefined}>
      <button
        type="button"
        className="mc-setting mc-item__main"
        disabled={row.anonymous}
        onClick={() => navigate(`/app/community/members/${row.user_id}`, { viewTransition: true })}
      >
        <span className="mc-board__rank">{row.rank}</span>
        <span className="mc-item__lead">
          <MemberAvatar
            id={row.user_id}
            name={name}
            look={row.look as MemberLook | null | undefined}
            anonymous={row.anonymous}
            size="sm"
          />
        </span>
        <span className="mc-item__text">
          <span className="mc-item__title">
            {name}
            {row.me ? ` (${t("gamification:leaderboard.you")})` : ""}
          </span>
        </span>
        {row.new ? (
          <Pill tone="info">{t("gamification:leaderboard.new")}</Pill>
        ) : change ? (
          <span className="mc-board__move" data-up={change > 0 || undefined}>
            <Icon name={change > 0 ? "arrow-up" : "arrow-down"} size={13} />
            {Math.abs(change)}
          </span>
        ) : null}
        <span className="mc-board__points">
          {format.number(row.score)}
          {metric === "xp" ? " XP" : ""}
        </span>
      </button>
    </li>
  );
}

// --- the members -----------------------------------------------------------------------------------------------
export function MembersView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const id = useId();
  const navigate = useNavigate();
  const format = useFormat();
  const [typed, setTyped] = useState("");
  const [query, setQuery] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(typed.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [typed]);
  const members = useMembers(query);
  const items = (members.data?.pages ?? []).flatMap((page) => page?.items ?? []);
  return (
    <Screen
      title={t("community:members.title")}
      scrolled={scrolled}
      back="/app/community"
      top={
        <label className="mc-comm__search" htmlFor={`${id}-q`}>
          <Icon name="search" size={18} />
          <span className="mc-sr">{t("community:members.search")}</span>
          <input
            id={`${id}-q`}
            type="search"
            value={typed}
            placeholder={t("community:members.search")}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
      }
    >
      {members.isPending ? (
        <Ghosts count={8} />
      ) : !items.length ? (
        <Empty
          icon="users"
          title={t("community:members.empty")}
          action={
            typed ? (
              <button type="button" className="mc-button" onClick={() => setTyped("")}>
                {t("community:members.emptyAction")}
              </button>
            ) : undefined
          }
        />
      ) : (
        <Group>
          {items.map((member) => (
            <Item
              key={member.id}
              lead={
                <MemberAvatar
                  id={member.id}
                  name={member.display_name}
                  look={member.look as MemberLook | null | undefined}
                  size="md"
                />
              }
              title={member.display_name}
              subtitle={t("community:members.joined", { date: format.date(member.joined_at, "long") })}
              onClick={() => navigate(`/app/community/members/${member.id}`, { viewTransition: true })}
            />
          ))}
        </Group>
      )}
      <Sentinel
        enabled={Boolean(members.hasNextPage) && !members.isFetchingNextPage}
        onVisible={() => void members.fetchNextPage()}
      />
    </Screen>
  );
}

interface ShownAchievement {
  key: string;
  label: string;
  icon?: string;
  rarity?: string;
  unlocked_at?: string;
}
interface ShownActivity {
  id: string;
  kind: string;
  occurred_at: string;
  params?: Record<string, unknown>;
}

export function MemberView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const { id = "" } = useParams();
  const profile = useProfile(id);
  const data = profile.data;
  const name = data?.display_name ?? t("community:feed.someone");
  const looks = (data?.looks ?? {}) as { frame?: string | null; name?: string | null };
  const sections = data?.sections ?? [];
  const progression = sections.find((s) => s.key === "progression" && s.state !== "unavailable")?.data ?? {};
  const number = (key: string) =>
    typeof progression[key] === "number" ? (progression[key] as number) : null;
  const level = number("level");
  return (
    <Screen
      title={data ? name : t("community:members.title")}
      scrolled={scrolled}
      back="/app/community/members"
    >
      {profile.isPending ? (
        <Ghosts count={4} />
      ) : !data ? (
        <Empty page icon="user" title={t("community:profile.notFound")} />
      ) : (
        <>
          <section className="mc-comm__hero">
            <span className="mc-comm__hero-face">
              <MemberAvatar id={data.id} name={name} look={{ frame: looks.frame ?? null }} size="xl" />
              {level !== null ? (
                <span className="mc-me__level">{t("community:progression.level", { level })}</span>
              ) : null}
            </span>
            <h2 className="mc-me__name">{name}</h2>
          </section>
          {level !== null ? (
            <ul className="mc-comm__stats">
              {[
                { key: "level", icon: "star", label: t("community:progression.levelLabel") },
                { key: "xp", icon: "zap", label: "XP" },
                {
                  key: "contribution",
                  icon: "handshake",
                  label: t("community:progression.contributionLabel"),
                },
                { key: "achievements", icon: "trophy", label: t("community:progression.achievementsLabel") },
              ]
                .filter((tile) => number(tile.key) !== null)
                .map((tile) => (
                  <li key={tile.key}>
                    <Icon name={tile.icon} size={18} />
                    <strong>
                      {tile.key === "xp"
                        ? format.compact(number(tile.key) ?? 0)
                        : format.number(number(tile.key) ?? 0)}
                    </strong>
                    <small>{tile.label}</small>
                  </li>
                ))}
            </ul>
          ) : null}
          {sections
            .filter((s) => s.key !== "progression" && s.key !== "identity" && s.key !== "cosmetics")
            .map((section) => {
              const label = t(section.label_key);
              if (section.state === "unavailable")
                return (
                  <Section key={section.key} title={label}>
                    <p className="mc-muted mc-pad">{t("community:section.unavailable")}</p>
                  </Section>
                );
              const items = Array.isArray(section.data.items) ? (section.data.items as unknown[]) : null;
              if (section.key === "achievements") {
                const list = (items ?? []) as ShownAchievement[];
                return (
                  <Section key={section.key} title={label}>
                    {list.length ? (
                      <ul className="mc-comm__medals">
                        {list.slice(0, 18).map((item) => (
                          <li key={item.key} data-rarity={item.rarity ?? "common"}>
                            <span className="mc-comm__medal" aria-hidden="true">
                              <Icon name={item.icon ?? "trophy"} size={22} />
                            </span>
                            <span>{item.label}</span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="mc-muted mc-pad">{t("community:section.noData")}</p>
                    )}
                  </Section>
                );
              }
              if (section.key === "activity") {
                const list = (items ?? []) as ShownActivity[];
                return (
                  <Section key={section.key} title={label}>
                    {list.length ? (
                      <Group>
                        {list.slice(0, 8).map((item) => (
                          <Item
                            key={item.id}
                            icon={FEED_ICONS[item.kind] ?? "sparkles"}
                            title={t(
                              FEED_KINDS.has(item.kind)
                                ? `community:feed.${item.kind}`
                                : "community:feed.generic",
                              {
                                ...Object.fromEntries(
                                  Object.entries(item.params ?? {}).filter(
                                    ([, v]) => typeof v === "string" || typeof v === "number",
                                  ),
                                ),
                                actor: name,
                              },
                            )}
                            meta={ago(item.occurred_at)}
                          />
                        ))}
                      </Group>
                    ) : (
                      <p className="mc-muted mc-pad">{t("community:section.noData")}</p>
                    )}
                  </Section>
                );
              }
              const values = Object.entries(section.data).filter(
                ([, v]) => typeof v === "string" || typeof v === "number",
              );
              if (!values.length) return null;
              return (
                <Section key={section.key} title={label}>
                  <Group>
                    {values.map(([key, value]) => (
                      <Item
                        key={key}
                        title={key}
                        meta={typeof value === "number" ? format.number(value) : String(value)}
                      />
                    ))}
                  </Group>
                </Section>
              );
            })}
        </>
      )}
    </Screen>
  );
}

// --- the events --------------------------------------------------------------------------------------------------
export function EventsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const events = useCommunityEvents();
  const [open, setOpen] = useState<CommunityEvent | null>(null);
  const months = useMemo(() => {
    const now = Date.now();
    const upcoming = (events.data ?? [])
      .filter((event) => Date.parse(event.ends_at ?? event.starts_at) >= now - DAY)
      .sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    const groups: Array<[string, CommunityEvent[]]> = [];
    for (const event of upcoming) {
      const label = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(
        new Date(event.starts_at),
      );
      const last = groups[groups.length - 1];
      if (last && last[0] === label) last[1].push(event);
      else groups.push([label, [event]]);
    }
    return groups;
  }, [events.data]);
  const when = (event: CommunityEvent) =>
    event.all_day
      ? `${format.date(event.starts_at, "long")} · ${t("community:events.allDay")}`
      : `${format.weekday(event.starts_at, "short")} ${format.date(event.starts_at, "medium")} · ${format.time(event.starts_at)}`;
  return (
    <Screen title={t("community:events.title")} scrolled={scrolled} back="/app/community">
      {events.isPending ? (
        <Ghosts count={5} />
      ) : !months.length ? (
        <Empty page icon="party" title={t("community:events.empty")} />
      ) : (
        months.map(([month, list]) => (
          <Group key={month} title={month}>
            {list.map((event) => (
              <Item
                key={event.id}
                lead={<DateBadge iso={event.starts_at} />}
                title={event.title}
                subtitle={when(event)}
                meta={
                  event.status === "cancelled" ? (
                    <Pill tone="critical">{t("community:events.cancelled")}</Pill>
                  ) : undefined
                }
                onClick={() => setOpen(event)}
              />
            ))}
          </Group>
        ))
      )}
      {open ? (
        <BottomSheet label={open.title} title={open.title} onClose={() => setOpen(null)}>
          <p className="mc-comm__when">
            <Icon name="calendar" size={16} />
            {when(open)}
            {open.ends_at && !open.all_day ? ` → ${format.dateTime(open.ends_at)}` : ""}
          </p>
          {open.status === "cancelled" ? (
            <Pill tone="critical">{t("community:events.cancelled")}</Pill>
          ) : null}
          {open.rendered_html ? <Prose html={open.rendered_html} /> : null}
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

// --- the proposals -------------------------------------------------------------------------------------------------
function VoteButton({ proposal, compact = false }: { proposal: Proposal; compact?: boolean }) {
  const t = useT();
  const { vote } = useProposalActions(proposal.id);
  // what the member just did shows at once; the server's answer settles it
  const [mine, setMine] = useState(proposal.my_vote);
  const [count, setCount] = useState(proposal.votes);
  useEffect(() => {
    setMine(proposal.my_vote);
    setCount(proposal.votes);
  }, [proposal.my_vote, proposal.votes]);
  const closed = proposal.status !== "open" || proposal.mine;
  const toggle = () => {
    const next = !mine;
    setMine(next);
    setCount((c) => c + (next ? 1 : -1));
    vote.mutate(next, {
      onError: () => {
        setMine(!next);
        setCount((c) => c + (next ? -1 : 1));
      },
    });
  };
  return (
    <button
      type="button"
      className="mc-comm__vote"
      data-compact={compact || undefined}
      aria-pressed={mine}
      disabled={closed || vote.isPending}
      aria-label={`${mine ? t("community:proposals.unvote") : t("community:proposals.vote")} — ${proposal.title}`}
      onClick={(event) => {
        event.stopPropagation();
        toggle();
      }}
    >
      <Icon name="thumbs-up" size={compact ? 16 : 18} />
      <span>{t("community:proposals.votes", { count })}</span>
    </button>
  );
}

function ProposalCard({ proposal }: { proposal: Proposal }) {
  const t = useT();
  const navigate = useNavigate();
  return (
    <article className="mc-comm__proposal">
      <button
        type="button"
        className="mc-comm__proposal-open"
        onClick={() => navigate(`/app/community/proposals/${proposal.id}`, { viewTransition: true })}
      >
        <span className="mc-comm__proposal-kind">
          <Pill tone="info">{t(`community:proposals.kind.${proposal.kind}`)}</Pill>
          {proposal.help_wanted ? <Pill tone="warning">{t("community:proposals.helpWanted")}</Pill> : null}
          {proposal.status !== "open" ? (
            <Pill>{t(`community:proposals.status.${proposal.status}`)}</Pill>
          ) : null}
        </span>
        <strong>{proposal.title}</strong>
        {proposal.proposer?.display_name ? <small>{proposal.proposer.display_name}</small> : null}
      </button>
      <VoteButton proposal={proposal} compact />
    </article>
  );
}

export function ProposalsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const [tab, setTab] = useState<"open" | "mine">("open");
  const [writing, setWriting] = useState(false);
  const proposals = useProposals(tab === "mine");
  const items = [...(proposals.data ?? [])].sort((a, b) => b.votes - a.votes);
  return (
    <Screen
      title={t("nav:nav.community_proposals")}
      scrolled={scrolled}
      back="/app/community"
      top={
        <Chips
          label={t("nav:nav.community_proposals")}
          value={tab}
          onChange={setTab}
          options={[
            { value: "open", label: t("media:center.community.open") },
            { value: "mine", label: t("community:proposals.mine") },
          ]}
        />
      }
    >
      {proposals.isPending ? (
        <Ghosts count={5} />
      ) : !items.length ? (
        <Empty page icon="lightbulb" title={t("community:proposals.empty")} />
      ) : (
        <div className="mc-comm__proposals">
          {items.map((proposal) => (
            <ProposalCard key={proposal.id} proposal={proposal} />
          ))}
        </div>
      )}
      <Fab icon="plus" label={t("media:center.community.propose")} onClick={() => setWriting(true)} />
      {writing ? <NewProposal onClose={() => setWriting(false)} /> : null}
    </Screen>
  );
}

function NewProposal({ onClose }: { onClose: () => void }) {
  const t = useT();
  const id = useId();
  const create = useCreateProposal();
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState<"project" | "feature">("feature");
  const [body, setBody] = useState("");
  const [done, setDone] = useState<Proposal | null>(null);
  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!title.trim()) return;
    create.mutate(
      { title: title.trim(), body_md: body, kind },
      { onSuccess: (proposal) => setDone(proposal) },
    );
  };
  if (done)
    return (
      <BottomSheet label={t("community:proposals.new")} onClose={onClose}>
        <div className="mc-report__done" role="status">
          <span className="mc-report__check" aria-hidden="true">
            <Icon name="check" size={34} />
          </span>
          <h2>
            {done.status === "pending_moderation"
              ? t("community:proposals.pending")
              : t("community:proposals.published")}
          </h2>
          <button type="button" className="mc-button mc-button--primary" onClick={onClose}>
            {t("community:proposals.close")}
          </button>
        </div>
      </BottomSheet>
    );
  return (
    <BottomSheet
      label={t("community:proposals.new")}
      title={t("community:proposals.new")}
      onClose={onClose}
      footer={
        <button
          type="submit"
          form={`${id}-form`}
          className="mc-button mc-button--primary mc-button--block"
          disabled={!title.trim() || create.isPending}
        >
          <Icon name={create.isPending ? "spinner" : "send"} size={18} />
          {t("community:proposals.submit")}
        </button>
      }
    >
      <form id={`${id}-form`} className="mc-comm__form" onSubmit={submit}>
        <fieldset className="mc-segments">
          <legend className="mc-sr">{t("community:proposals.kindLabel")}</legend>
          {(["feature", "project"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="mc-segment"
              aria-pressed={value === kind}
              onClick={() => setKind(value)}
            >
              {t(`community:proposals.kind.${value}`)}
            </button>
          ))}
        </fieldset>
        <label className="mc-field" htmlFor={`${id}-title`}>
          <span>{t("community:proposals.form.title")}</span>
          <input
            id={`${id}-title`}
            value={title}
            maxLength={200}
            required
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>
        <label className="mc-field" htmlFor={`${id}-body`}>
          <span>{t("community:proposals.form.body")}</span>
          <textarea
            id={`${id}-body`}
            rows={6}
            value={body}
            maxLength={10_000}
            onChange={(event) => setBody(event.target.value)}
          />
        </label>
        {create.isError ? (
          <p className="mc-error" role="alert">
            {t("community:proposals.error.generic")}
          </p>
        ) : null}
      </form>
    </BottomSheet>
  );
}

export function ProposalView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const ago = useAgo();
  const { id = "" } = useParams();
  const proposal = useProposal(id);
  const participations = useParticipations(id);
  const actions = useProposalActions(id);
  const data = proposal.data;
  const rows = participations.data ?? [];
  const mine = rows.find((row) => row.mine);
  return (
    <Screen
      title={data?.title ?? t("nav:nav.community_proposals")}
      scrolled={scrolled}
      back="/app/community/proposals"
    >
      {proposal.isPending ? (
        <Ghosts count={4} />
      ) : !data ? (
        <Empty page icon="lightbulb" title={t("community:proposals.notFound")} />
      ) : (
        <>
          <header className="mc-comm__proposal-head mc-pad">
            <span className="mc-comm__proposal-kind">
              <Pill tone="info">{t(`community:proposals.kind.${data.kind}`)}</Pill>
              <Pill>{t(`community:proposals.status.${data.status}`)}</Pill>
              {data.help_wanted ? <Pill tone="warning">{t("community:proposals.helpWanted")}</Pill> : null}
            </span>
            <p className="mc-muted">
              {[data.proposer?.display_name, ago(data.created_at)].filter(Boolean).join(" · ")}
            </p>
            <VoteButton proposal={data} />
          </header>
          {data.help_wanted && data.help_note ? (
            <p className="mc-comm__help mc-pad">{data.help_note}</p>
          ) : null}
          {data.rendered_html ? <Prose html={data.rendered_html} /> : null}
          {data.status === "open" ? (
            <Section title={t("community:participation.title")}>
              <div className="mc-pad mc-comm__roles">
                {mine ? (
                  <>
                    <p className="mc-muted">
                      {t("community:participation.as")} {t(`community:participation.role.${mine.role}`)}
                    </p>
                    <button
                      type="button"
                      className="mc-button"
                      disabled={actions.leave.isPending}
                      onClick={() => actions.leave.mutate()}
                    >
                      <Icon name="logout" size={16} />
                      {t("community:participation.leave")}
                    </button>
                  </>
                ) : (
                  <>
                    <p className="mc-muted">{t("community:participation.as")}</p>
                    <div className="mc-comm__role-buttons">
                      {ROLES.map((role) => (
                        <button
                          key={role}
                          type="button"
                          className="mc-button"
                          disabled={actions.participate.isPending}
                          onClick={() => actions.participate.mutate(role)}
                        >
                          {t(`community:participation.role.${role}`)}
                        </button>
                      ))}
                    </div>
                  </>
                )}
                {actions.participate.isError || actions.leave.isError ? (
                  <p className="mc-error" role="alert">
                    {t("community:participation.error.generic")}
                  </p>
                ) : null}
              </div>
            </Section>
          ) : null}
          {rows.length ? (
            <Group title={t("media:center.community.people")}>
              {rows.map((row) => {
                const who = row.member?.display_name ?? t("community:feed.someone");
                return (
                  <Item
                    key={row.id}
                    lead={
                      row.member ? (
                        <MemberAvatar id={row.member.id} name={who} size="sm" />
                      ) : (
                        <Icon name="user" size={18} />
                      )
                    }
                    title={who}
                    subtitle={row.note ?? undefined}
                    meta={
                      <span className="mc-comm__role">
                        {t(`community:participation.role.${row.role}`)}
                        {row.recognized ? (
                          <Icon
                            name="badge-check"
                            size={14}
                            label={t("community:participation.recognized")}
                          />
                        ) : null}
                      </span>
                    }
                  />
                );
              })}
            </Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}
