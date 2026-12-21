import { type CSSProperties, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useShellPreference } from "../../../shell/preferences";
import { usePortalSignals } from "../../../shell/status/signals";
import { useHasPermission } from "../../authz/useMyPermissions";
import { type CalendarItem, useCalendar } from "../../calendar/api";
import { useCampaigns } from "../../campaigns/api";
import { useQuests } from "../../gamification/api";
import { ordered, useQuestText } from "../../gamification/quests/QuestList";
import type { MediaCard } from "../../media/api";
import { posterOf, type SoonCard, useSoon } from "../../media/requests/api";
import { useCategories, useNewsList } from "../../news/api";
import { channelHues } from "../../news/cover";
import { libraryOf, ROWS, RowView } from "../shared";
import { CampaignHero } from "./campaign";
import { NewsTile } from "./content";
import { AppTop } from "./home";
import { Pill, Section, Tile, Tiles, useAllowed, useGo } from "./kit";
import { LiveRow } from "./live";
import { RadioCard } from "./players";
import { StatusSheet } from "./StatusPulse";
import { useApp, useProgress } from "./ui";

/**
 * « Today », the phone app's first screen (issue 548): what the portal has for me now, in the order I would look
 * — something wrong with the portal (first, when there is), the season's campaign, a row of round shortcuts,
 * where I stopped, my quests of the day, what is coming (the titles awaited — the library's releases and my
 * requests on their way — as posters, one rail, no title twice), the agenda's other dates, the news with their
 * covers, the newest titles. Each part shows only when the member may see it and it has something to say.
 */
const DAY = 86_400_000;

export function TodayView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const allowed = useAllowed();
  const { open, peek } = useApp();
  const navigate = useNavigate();
  const progress = useProgress().data;
  const campaigns = useHasPermission("campaigns.read");
  const choose = (card: MediaCard, from: HTMLElement) => open(card, from);
  const range = useMemo(() => {
    const from = new Date();
    from.setHours(0, 0, 0, 0);
    return { from, to: new Date(from.getTime() + 30 * DAY) };
  }, []);
  const calendar = useCalendar(range.from, range.to);
  const calendarItems = allowed("calendar.page") ? (calendar.data?.items ?? []) : [];

  return (
    <>
      <AppTop scrolled={scrolled} />
      <main className="mc-screen mc-today">
        <StatusAlert />

        {campaigns ? <LiveCampaign /> : null}
        <QuickActions />

        <Section
          title={t("media:center.row.continue")}
          className="mc-today__resume"
          more={t("media:center.today.all")}
          onMore={() => navigate(libraryOf({ key: "continue", shelf: "continue" }) ?? "/app/library")}
        >
          <RowView
            row={ROWS.home[0] ?? { key: "continue", shelf: "continue" }}
            variant="app"
            onFocus={() => {}}
            onOpen={choose}
            onPeek={(card) => peek(card)}
            progress={progress}
          />
        </Section>
        {/* the live radio and TV, each a row, under where I stopped */}
        <RadioCard />
        {/* issue 553: the live TV channels, as the radio */}
        <LiveRow variant="app" />

        <TodayQuests />
        <UpNext items={calendarItems} />
        <Agenda items={calendarItems} />
        {allowed("news.page") ? <LatestNews /> : null}

        <Section
          title={t("media:center.row.new")}
          more={t("media:center.today.all")}
          onMore={() => navigate("/app/library", { viewTransition: true })} // the library, the latest added first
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
    </>
  );
}

/**
 * Something wrong with the portal (an incident, an announcement, a maintenance): the first, the others named
 * under it, the whole list one tap away — nothing when all is well. Issue 659: above the media tab's segments.
 */
export function StatusAlert({ className }: { className?: string | undefined }) {
  const t = useT();
  const signals = usePortalSignals();
  const [status, setStatus] = useState(false);
  const top = signals.signals[0];
  if (!top) return null;
  return (
    <>
      <button
        type="button"
        className={className ? `mc-today__alert ${className}` : "mc-today__alert"}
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
      {status ? <StatusSheet signals={signals} onClose={() => setStatus(false)} /> : null}
    </>
  );
}

/** The few things I do most: asking for a title, the agenda, the games, the news, help and my figures. */
function QuickActions() {
  const t = useT();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const actions = [
    allowed("media.requests") && {
      icon: "plus",
      label: t("media:center.today.ask"),
      tone: "media",
      path: "/app/search",
    },
    allowed("calendar.page") && {
      icon: "calendar",
      label: t("media:center.today.agenda"),
      tone: "calendar",
      path: "/app/agenda",
    },
    allowed("games.page") && {
      icon: "gamepad",
      label: t("nav:nav.games"),
      tone: "play",
      path: "/app/play/games",
    },
    allowed("news.page") && {
      icon: "newspaper",
      label: t("nav:nav.news"),
      tone: "content",
      path: "/app/news",
    },
    allowed("support.tickets") && {
      icon: "lifebuoy",
      label: t("media:center.today.helpShort"),
      tone: "help",
      path: "/app/support",
    },
    allowed("media.insights") && {
      icon: "chart",
      label: t("nav:nav.statistics"),
      tone: "stats",
      path: "/app/me/stats",
    },
  ].filter((x): x is { icon: string; label: string; tone: string; path: string; badge?: number } =>
    Boolean(x),
  );
  if (!actions.length) return null;
  return (
    <Tiles label={t("media:center.today.shortcuts")}>
      {actions.slice(0, 6).map((a) => (
        <Tile
          key={a.path}
          icon={a.icon}
          label={a.label}
          tone={a.tone}
          badge={a.badge}
          onClick={() => navigate(a.path, { viewTransition: true })}
        />
      ))}
    </Tiles>
  );
}

/** The campaign running now (the first), as a card of its own: its boosts, the time left, how far it went —
 *  issue 659: at the top of « Play ». */
export function LiveCampaign() {
  const campaigns = useCampaigns();
  const live = (campaigns.data ?? []).filter((c) => c.status === "live");
  const first = live[0];
  if (!first) return null;
  return <CampaignHero campaign={first} others={live.length - 1} />;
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
                <span
                  className="mc-quest-ring"
                  style={{ "--ring": percent } as CSSProperties}
                  aria-hidden="true"
                >
                  <Icon name={quest.icon ?? "target"} size={18} />
                </span>
                <span className="mc-item__text">
                  <span className="mc-item__title">{text(quest).label}</span>
                  {step ? (
                    <span className="mc-item__sub">
                      {step.current} / {step.target}
                    </span>
                  ) : null}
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

interface Awaited {
  key: string;
  title: string;
  poster: string | null;
  at: string | null;
  /** from my requests: where it stands */
  phase?: SoonCard["phase"] | undefined;
  percent?: number | undefined;
  /** issue 620: a film in cinemas — when it comes home (digital or physical), if told */
  cinema?: { home: string | null } | undefined;
  open: () => void;
}

const OBJECT = /^\/media\/([0-9a-f-]{8,})$/i;

/** The titles awaited — the library's releases of the month and my requests on their way — as one poster rail. */
function UpNext({ items }: { items: CalendarItem[] }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const allowed = useAllowed();
  const { open } = useApp();
  const go = useGo();
  const soon = useSoon();
  const mine = allowed("media.requests") ? (soon.data ?? []) : [];
  const awaited: Awaited[] = [];
  const seen = new Set<string>();
  for (const item of mine) {
    const percent =
      typeof item.progress === "number" ? (item.progress > 1 ? item.progress : item.progress * 100) : 0;
    if (item.id) seen.add(item.id);
    awaited.push({
      key: `r-${item.request_id}`,
      title: item.title,
      poster: posterOf(item),
      at: item.release_at ?? item.eta ?? null,
      phase: item.phase,
      percent,
      open: () => (item.id ? open({ id: item.id }) : item.route ? navigate(item.route) : undefined),
    });
  }
  for (const item of items) {
    if (item.source_kind !== "media_release") continue;
    if (item.status === "available") continue; // issue 620: already in the library — nothing to await
    const id = item.url_ref?.match(OBJECT)?.[1];
    if (id && seen.has(id)) continue;
    if (id) seen.add(id);
    const image = (item as CalendarItem & { image?: string | null }).image;
    awaited.push({
      key: `c-${item.source_id}`,
      title: item.title,
      poster: image?.startsWith("/api/") ? image : null,
      at: item.starts_at ?? item.date ?? null,
      cinema: item.release === "cinema" ? { home: item.home_on ?? null } : undefined,
      open: () => go(item.url_ref),
    });
  }
  awaited.sort(
    (a, b) =>
      (a.at ? Date.parse(a.at) : Number.POSITIVE_INFINITY) -
      (b.at ? Date.parse(b.at) : Number.POSITIVE_INFINITY),
  );
  if (!awaited.length) return null;
  return (
    <Section
      title={t("media:center.today.upNext")}
      more={t("media:center.today.all")}
      onMore={() =>
        navigate(allowed("calendar.page") ? "/app/agenda" : "/app/requests", { viewTransition: true })
      }
    >
      <ul className="mc-upnext">
        {awaited.slice(0, 16).map((item) => {
          const when = item.at ? new Date(item.at) : null;
          const today = when ? new Date().toDateString() === when.toDateString() : false;
          return (
            <li key={item.key}>
              <button type="button" className="mc-upnext__card" onClick={item.open}>
                <span className="mc-upnext__poster">
                  {item.poster ? (
                    <img src={item.poster} alt="" loading="lazy" />
                  ) : (
                    <Icon name="film" size={28} />
                  )}
                  {when && !Number.isNaN(when.getTime()) ? (
                    <span className="mc-upnext__date" data-today={today || undefined}>
                      <strong>{today ? t("media:center.today.today") : format.dayMonth(when).day}</strong>
                      {today ? null : <small>{format.dayMonth(when).month}</small>}
                    </span>
                  ) : null}
                  {item.phase ? (
                    <span className="mc-upnext__mine" data-phase={item.phase}>
                      {t(`media:center.requests.phase.${item.phase}`)}
                    </span>
                  ) : item.cinema ? (
                    <span className="mc-upnext__mine" data-phase="cinema">
                      <Icon name="clapperboard" size={11} />
                      {t("media:center.today.cinema")}
                    </span>
                  ) : null}
                  {item.percent ? (
                    <span className="mc-card__progress">
                      <span style={{ inlineSize: `${Math.round(item.percent)}%` }} />
                    </span>
                  ) : null}
                </span>
                <span className="mc-upnext__title">{item.title}</span>
                {item.cinema ? (
                  <span className="mc-upnext__when" data-cinema="true">
                    {item.cinema.home
                      ? t("media:center.today.homeOn", {
                          date: `${format.dayMonth(item.cinema.home).day} ${format.dayMonth(item.cinema.home).month}`,
                        })
                      : t("media:center.today.homeSoon")}
                  </span>
                ) : when && !Number.isNaN(when.getTime()) ? (
                  <span className="mc-upnext__when">{format.weekday(when, "short")}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

/** The agenda's other dates of the coming week (events, campaigns, maintenances): the four first. */
function Agenda({ items }: { items: CalendarItem[] }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const navigate = useNavigate();
  const now = Date.now();
  const week = now + 7 * DAY;
  const list = items
    .filter((item) => item.source_kind !== "media_release")
    .filter((item) => {
      const at = Date.parse(item.starts_at ?? item.date ?? "");
      const end = Date.parse(item.ends_at ?? item.starts_at ?? item.date ?? "");
      return (Number.isNaN(end) || end >= now) && (Number.isNaN(at) || at <= week);
    })
    .slice(0, 4);
  if (!list.length) return null;
  return (
    <Section
      title={t("media:center.today.coming")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/agenda", { viewTransition: true })}
    >
      <ul className="mc-today__agenda">
        {list.map((item) => {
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

/** The latest news, their covers as the portal draws them (a newsletter's poster wall too), in a rail —
 *  issue 659: on « Community ». */
export function LatestNews() {
  const t = useT();
  const navigate = useNavigate();
  const news = useNewsList();
  const categories = useCategories().data ?? [];
  const hues = useMemo(() => channelHues(categories), [categories]);
  const names = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const items = (news.data?.items ?? []).slice(0, 6);
  if (!items.length) return null;
  return (
    <Section
      title={t("nav:nav.news")}
      more={t("media:center.today.all")}
      onMore={() => navigate("/app/news", { viewTransition: true })}
    >
      <ul className="mc-today__news">
        {items.map((item) => (
          <li key={item.id}>
            <NewsTile
              item={item}
              hero
              label={names.get(item.category_id ?? "")}
              hue={hues.get(item.category_id ?? "")}
              onOpen={(card) => navigate(`/app/news/${card.slug}`, { viewTransition: true })}
            />
          </li>
        ))}
      </ul>
    </Section>
  );
}
