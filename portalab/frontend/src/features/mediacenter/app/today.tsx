import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useShellPreference } from "../../../shell/preferences";
import { usePortalSignals } from "../../../shell/status/signals";
import { type CalendarItem, useCalendar } from "../../calendar/api";
import { useQuests } from "../../gamification/api";
import { ordered, useQuestText } from "../../gamification/quests/QuestList";
import type { MediaCard } from "../../media/api";
import { posterOf, useSoon } from "../../media/requests/api";
import { useNewsList } from "../../news/api";
import { useUnreadCount } from "../../notifications/api";
import { ROWS, RowView } from "../shared";
import { AppTop } from "./home";
import { Group, Item, Pill, Section, Tile, Tiles, useAgo, useAllowed, useGo } from "./kit";
import { StatusSheet } from "./StatusPulse";
import { Progress, useApp, useProgress } from "./ui";

/**
 * « Today », the phone app's first screen (issue 548): what the portal has for me now, in the order I would look
 * — something wrong with the portal (first, when there is), what I have not read, the few things I do most (one
 * tap each), where I stopped, my quests of the day, what is coming in the agenda, the news, my requests arriving,
 * the newest titles. Each part shows only when the member may see it and it has something to say.
 */
const DAY = 86_400_000;

export function TodayView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const { open, peek } = useApp();
  const progress = useProgress().data;
  const signals = usePortalSignals();
  const unread = useUnreadCount().data ?? 0;
  const [status, setStatus] = useState(false);
  const to = (path: string) => navigate(path, { viewTransition: true });
  const top = signals.signals[0];
  const choose = (card: MediaCard, from: HTMLElement) => open(card, from);

  const shortcuts = [
    allowed("media.requests") && {
      icon: "plus",
      label: t("media:center.today.ask"),
      tone: "media",
      path: "/app/search",
    },
    allowed("media.requests") && {
      icon: "inbox",
      label: t("media:center.media.requests"),
      tone: "media",
      path: "/app/requests",
    },
    allowed("calendar.page") && {
      icon: "calendar",
      label: t("nav:nav.calendar"),
      tone: "calendar",
      path: "/app/agenda",
    },
    allowed("games.page") && {
      icon: "gamepad",
      label: t("nav:nav.games"),
      tone: "play",
      path: "/app/play/games",
    },
    allowed("marketplace.catalog") && {
      icon: "shop",
      label: t("nav:nav.marketplace"),
      tone: "shop",
      path: "/app/shop",
    },
    allowed("support.tickets") && {
      icon: "lifebuoy",
      label: t("media:center.today.help"),
      tone: "help",
      path: "/app/support/new",
    },
  ].filter((x): x is { icon: string; label: string; tone: string; path: string } => Boolean(x));

  return (
    <>
      <AppTop scrolled={scrolled} />
      <main className="mc-screen mc-today">
        {top ? (
          <button
            type="button"
            className="mc-today__alert"
            data-state={top.state}
            data-tone={top.tone}
            onClick={() => setStatus(true)}
          >
            <span className="mc-today__alert-icon" aria-hidden="true">
              <Icon name={top.icon} size={22} />
            </span>
            <span className="mc-item__text">
              <strong>{top.label}</strong>
              <small>
                {signals.signals
                  .slice(1)
                  .map((s) => s.label)
                  .join(" · ") || t("media:center.today.statusMore")}
              </small>
            </span>
            <Icon name="chevron-right" size={18} />
          </button>
        ) : null}

        {unread ? (
          <button type="button" className="mc-today__unread" onClick={() => to("/app/notifications")}>
            <Icon name="bell-ring" size={18} />
            {t("notifications:center.unread", { count: unread })}
            <Icon name="chevron-right" size={16} />
          </button>
        ) : null}

        {shortcuts.length ? (
          <Tiles label={t("media:center.today.shortcuts")}>
            {shortcuts.slice(0, 6).map((s) => (
              <Tile
                key={s.path + s.icon}
                icon={s.icon}
                label={s.label}
                tone={s.tone}
                onClick={() => to(s.path)}
              />
            ))}
          </Tiles>
        ) : null}

        <Section title={t("media:center.row.continue")} className="mc-today__resume">
          <RowView
            row={ROWS.home[0] ?? { key: "continue", shelf: "continue" }}
            variant="app"
            onFocus={() => {}}
            onOpen={choose}
            onPeek={(card) => peek(card)}
            progress={progress}
          />
        </Section>

        <TodayQuests />
        {allowed("calendar.page") ? <ComingUp /> : null}
        {allowed("news.page") ? <LatestNews /> : null}
        <Arriving />

        <Section
          title={t("media:center.row.new")}
          more={t("media:center.today.allMedia")}
          onMore={() => to("/app/media")}
        >
          <RowView
            row={{ key: "new-today", shelf: "new" }}
            variant="app"
            onFocus={() => {}}
            onOpen={choose}
            onPeek={(card) => peek(card)}
            progress={progress}
          />
        </Section>
      </main>
      {status ? <StatusSheet signals={signals} onClose={() => setStatus(false)} /> : null}
    </>
  );
}

/** My quests of the day: the three closest to their end, how far I got. */
function TodayQuests() {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  const enabled = allowed("community.quests") && play !== "none";
  const quests = useQuests();
  const text = useQuestText();
  const open = enabled && Array.isArray(quests.data) ? ordered(quests.data).open.slice(0, 3) : [];
  if (!open.length) return null;
  return (
    <Section
      title={t("media:center.today.quests")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/play/quests", { viewTransition: true })}
    >
      <ul className="mc-today__quests">
        {open.map((quest) => {
          const step = quest.steps[0];
          const percent = step?.target ? (step.current / step.target) * 100 : 0;
          const reward = quest.rewards[0];
          return (
            <li key={quest.key}>
              <button
                type="button"
                className="mc-today__quest"
                onClick={() => navigate("/app/play/quests", { viewTransition: true })}
              >
                <span className="mc-tile__icon" aria-hidden="true">
                  <Icon name={quest.icon ?? "target"} size={20} />
                </span>
                <span className="mc-item__text">
                  <span className="mc-item__title">{text(quest).label}</span>
                  {step ? <Progress percent={percent} label={`${step.current} / ${step.target}`} /> : null}
                </span>
                {reward ? (
                  <Pill tone="info">
                    +{reward.amount}{" "}
                    {t(`media:center.today.reward.${reward.value === "coins" ? "coins" : "xp"}`)}
                  </Pill>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** What the agenda holds for the coming week: the four first. */
function ComingUp() {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const navigate = useNavigate();
  const range = useMemo(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    return { from, to: new Date(from.getTime() + 7 * DAY) };
  }, []);
  const calendar = useCalendar(range.from, range.to);
  const now = Date.now();
  const items = (calendar.data?.items ?? [])
    .filter((item: CalendarItem) => {
      const end = Date.parse(item.ends_at ?? item.starts_at ?? item.date ?? "");
      return Number.isNaN(end) || end >= now;
    })
    .slice(0, 4);
  if (!items.length) return null;
  return (
    <Section
      title={t("media:center.today.coming")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/agenda", { viewTransition: true })}
    >
      <ul className="mc-today__agenda">
        {items.map((item) => {
          const at = item.starts_at ?? item.date;
          const parts = at ? format.dayMonth(at) : null;
          return (
            <li key={`${item.source_kind}-${item.source_id}`}>
              <button
                type="button"
                className="mc-today__event"
                onClick={() => go(item.url_ref ?? "/calendar")}
              >
                <span className="mc-today__date" aria-hidden="true">
                  <strong>{parts?.day}</strong>
                  <small>{parts?.month}</small>
                </span>
                <span className="mc-item__text">
                  <span className="mc-item__title">{item.title}</span>
                  <span className="mc-item__sub">
                    {at && !item.all_day
                      ? `${format.weekday(at, "short")} · ${format.time(at)}`
                      : at
                        ? format.weekday(at, "short")
                        : ""}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The latest news: three, the unread marked. */
function LatestNews() {
  const t = useT();
  const navigate = useNavigate();
  const ago = useAgo();
  const news = useNewsList();
  const items = (news.data?.items ?? []).slice(0, 3);
  if (!items.length) return null;
  return (
    <Section
      title={t("nav:nav.news")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/news", { viewTransition: true })}
    >
      <ul className="mc-today__news">
        {items.map((item) => {
          const picture = item.cover?.pictures?.[0];
          return (
            <li key={item.id}>
              <button
                type="button"
                className="mc-today__story"
                data-unread={item.unread || undefined}
                onClick={() => navigate(`/app/news/${item.slug}`, { viewTransition: true })}
              >
                <span className="mc-today__story-art" aria-hidden="true">
                  {picture ? (
                    <img src={picture} alt="" loading="lazy" />
                  ) : (
                    <Icon name="newspaper" size={26} />
                  )}
                </span>
                <span className="mc-today__story-text">
                  <strong>{item.title}</strong>
                  <small>{ago(item.published_at)}</small>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** My requests on their way: how far each got. */
function Arriving() {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const soon = useSoon();
  const items = allowed("media.requests") ? (soon.data ?? []).slice(0, 4) : [];
  if (!items.length) return null;
  return (
    <Section
      title={t("media:center.requests.soon")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/requests", { viewTransition: true })}
    >
      <Group>
        {items.map((item) => {
          const percent =
            typeof item.progress === "number" ? (item.progress > 1 ? item.progress : item.progress * 100) : 0;
          return (
            <Item
              key={item.request_id}
              art={posterOf(item)}
              icon="film"
              title={item.title}
              subtitle={
                <span className="mc-request-line">
                  <Pill tone={item.phase === "failed" || item.phase === "warning" ? "critical" : "info"}>
                    {t(`media:center.requests.phase.${item.phase}`)}
                  </Pill>
                  {percent ? <Progress percent={percent} /> : null}
                </span>
              }
              onClick={() => navigate("/app/requests", { viewTransition: true })}
            />
          );
        })}
      </Group>
    </Section>
  );
}
