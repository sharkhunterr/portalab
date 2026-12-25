import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { type CalendarItem, useCalendar, useReminderActions, useReminders } from "../../calendar/api";
import { CATEGORY_ICONS, categoryOf } from "../../calendar/MonthGrid";
import { type CampaignListItem, useCampaign, useCampaigns } from "../../campaigns/api";
import { type NewsCard, useArticle, useCategories, useMarkRead, useNewsList } from "../../news/api";
import { Cover, channelHues, channelStyle, readingMinutes } from "../../news/cover";
import { EditionFrame } from "../../news/editions/EditionsPage";
import { type TreeNode, usePage, useTree } from "../../wiki/api";
import { CampaignHero } from "./campaign";
import { Empty, Ghosts, Group, Item, Pill, Prose, Screen, useAgo, useGo } from "./kit";
import { Chips } from "./ui";
import "../../news/news.css";
import "./content.css";

/**
 * The portal's contents in the phone app (issue 548): the news (large covers, the unread dot, an article read in
 * place — its links stay in the app), the agenda (what comes, day after day, a bell to be reminded), the
 * campaigns (what earns more right now) and the wiki (its pages as a tree one can filter, a page read in place).
 */

// --- news ------------------------------------------------------------------------------------------------
export function NewsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const [category, setCategory] = useState("");
  const categories = (useCategories().data ?? []).filter((c) => c.enabled);
  const list = useNewsList(category || undefined);
  const hues = useMemo(() => channelHues(categories), [categories]);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  const items = list.data?.items ?? [];
  const [first, ...rest] = items;
  const open = (item: NewsCard) => navigate(`/app/news/${item.slug}`, { viewTransition: true });
  return (
    <Screen
      title={t("nav:nav.news")}
      scrolled={scrolled}
      back="/app/community"
      top={
        categories.length > 1 ? (
          <Chips
            label={t("news:category")}
            value={category}
            onChange={setCategory}
            options={[
              { value: "", label: t("news:allCategories") },
              ...categories.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        ) : null
      }
    >
      {list.isPending ? (
        <div className="mc-news__ghost mc-pad" aria-busy="true" />
      ) : !first ? (
        <Empty page icon="newspaper" title={t("news:empty")} />
      ) : (
        <>
          <NewsTile
            item={first}
            hero
            label={names.get(first.category_id ?? "")}
            hue={hues.get(first.category_id ?? "")}
            onOpen={open}
          />
          <ul className="mc-news__list">
            {rest.map((item) => (
              <li key={item.id}>
                <NewsTile
                  item={item}
                  label={names.get(item.category_id ?? "")}
                  hue={hues.get(item.category_id ?? "")}
                  onOpen={open}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </Screen>
  );
}

/** One news: its cover, its title (the unread dot before it), its summary, how long ago. ``compact``: a small
 *  card of a rail — a newsletter's title is on its cover already, it is not written again below. */
export function NewsTile({
  item,
  hero = false,
  compact = false,
  label,
  hue,
  onOpen,
}: {
  item: NewsCard;
  hero?: boolean;
  compact?: boolean;
  label?: string | undefined;
  hue?: number | undefined;
  onOpen: (item: NewsCard) => void;
}) {
  const t = useT();
  const ago = useAgo();
  const titled = compact && Boolean(item.cover);
  const dot = item.unread ? (
    <span className="mc-item__dot" role="img" aria-label={t("media:center.content.unread")} />
  ) : null;
  return (
    <button
      type="button"
      className="mc-news"
      data-hero={hero || undefined}
      data-compact={compact || undefined}
      data-unread={item.unread || undefined}
      onClick={() => onOpen(item)}
    >
      <span className="mc-news__cover">
        <Cover
          seed={item.category_id ?? item.slug}
          {...(label && hero ? { label } : {})}
          hue={hue}
          size={hero ? "lg" : "md"}
          art={item.cover}
          picture={item.picture}
        />
      </span>
      <span className="mc-news__body">
        {/* a small cover keeps its picture clear: its channel above the title, on one line */}
        {label && !hero ? (
          <span className="mc-news__kicker" style={channelStyle(hue)}>
            {label}
          </span>
        ) : null}
        {titled ? (
          <span className="visually-hidden">{item.title}</span>
        ) : (
          <span className="mc-news__title">
            {compact ? null : dot}
            {item.title}
          </span>
        )}
        {item.summary && (titled || !compact) ? (
          <span className="mc-news__summary">{item.summary}</span>
        ) : null}
        {item.published_at || (compact && dot) ? (
          <span className="mc-news__when">
            {compact ? dot : null}
            {item.published_at ? ago(item.published_at) : null}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export function ArticleView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const { slug = "" } = useParams();
  const article = useArticle(slug);
  const categories = useCategories().data ?? [];
  const markRead = useMarkRead();
  const marked = useRef<string | null>(null);
  const data = article.data;
  const published = data?.status === "published";
  useEffect(() => {
    if (!published || marked.current === slug) return;
    marked.current = slug;
    markRead.mutate(slug);
  }, [published, slug, markRead]);
  const category = categories.find((c) => c.id === data?.category_id)?.name ?? t("news:uncategorized");
  const hue = data?.category_id ? channelHues(categories).get(data.category_id) : undefined;
  return (
    <Screen title={t("nav:nav.news")} scrolled={scrolled} back="/app/news" className="mc-article">
      {article.isPending ? (
        <Ghosts count={5} />
      ) : !data ? (
        <Empty page icon="newspaper" title={t("news:notFound")} />
      ) : (
        <article aria-label={data.title} data-pictured={data.picture ? true : undefined}>
          <div className="mc-article__hero">
            <Cover
              seed={data.category_id ?? data.slug}
              hue={hue}
              size="lg"
              art={data.cover}
              picture={data.picture}
            />
          </div>
          <header className="mc-article__head mc-pad">
            <Pill tone="info">{category}</Pill>
            <h2>{data.title}</h2>
            <p className="mc-muted">
              {[
                data.published_at ? format.dateTime(data.published_at) : null,
                t("news:readingTime", { minutes: readingMinutes(data.html.replace(/<[^>]+>/g, " ")) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </header>
          {data.archived ? <p className="mc-muted mc-pad">{t("news:archived")}</p> : null}
          {data.translation_missing ? <p className="mc-muted mc-pad">{t("news:notTranslated")}</p> : null}
          {data.edition_id ? (
            <div className="mc-article__edition mc-pad">
              <EditionFrame src={`/api/v1/news/editions/${data.edition_id}/page`} title={data.title} fit />
            </div>
          ) : (
            <>
              {data.summary ? <p className="mc-article__lead mc-pad">{data.summary}</p> : null}
              <Prose html={data.html} />
            </>
          )}
        </article>
      )}
    </Screen>
  );
}

// --- agenda ----------------------------------------------------------------------------------------------
const KINDS = ["all", "media", "event", "watchparty", "campaign", "maintenance", "incident", "news"] as const;
type Kind = (typeof KINDS)[number];
const MEDIA_CATEGORIES = new Set(["movie", "series", "book"]);

function kindOf(item: CalendarItem): string {
  return categoryOf({ kind: item.source_kind, category: item.category ?? null });
}

/** Over several days (a campaign's season…): told « ongoing » once begun. */
function isSpan(item: CalendarItem): boolean {
  if (!item.starts_at || !item.ends_at) return false;
  return Date.parse(item.ends_at) - Date.parse(item.starts_at) > 20 * 3600_000;
}

/** Under way right now (issue 620): a span begun and not over, an incident still open, a maintenance going on. */
function isLive(item: CalendarItem, now: number): boolean {
  const start = Date.parse(item.starts_at ?? "");
  const end = Date.parse(item.ends_at ?? "");
  if (item.source_kind === "incident") return item.status !== "resolved";
  if (item.source_kind === "maintenance") return item.status !== "ended" && start <= now && end > now;
  return isSpan(item) && start <= now && end > now;
}

/** The local day an item falls on (``YYYY-MM-DD``), from its start or its all-day date. */
function dayKey(item: CalendarItem): string | null {
  if (item.date) return item.date.slice(0, 10);
  if (!item.starts_at) return null;
  const at = new Date(item.starts_at);
  return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, "0")}-${String(at.getDate()).padStart(2, "0")}`;
}

/** The items of a period, day after day (the earliest first; within a day, the all-day ones first). */
export function groupByDay(items: CalendarItem[]): Array<[string, CalendarItem[]]> {
  const days = new Map<string, CalendarItem[]>();
  for (const item of items) {
    const key = dayKey(item);
    if (!key) continue;
    const list = days.get(key) ?? [];
    list.push(item);
    days.set(key, list);
  }
  return [...days.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, list]) => [
      day,
      list.sort(
        (a, b) =>
          Number(b.all_day) - Number(a.all_day) || (a.starts_at ?? "").localeCompare(b.starts_at ?? ""),
      ),
    ]);
}

export function AgendaView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const { locale } = useLocaleContext();
  const [kind, setKind] = useState<Kind>("all");
  // issue 620: a whole month as the portal's calendar (the news, the incidents gone by included), this one first
  const [month, setMonth] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const range = useMemo(
    () => ({ from: month, to: new Date(month.getFullYear(), month.getMonth() + 1, 1) }),
    [month],
  );
  const current = (() => {
    const now = new Date();
    return now.getFullYear() === month.getFullYear() && now.getMonth() === month.getMonth();
  })();
  const shift = (by: number) => setMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const calendar = useCalendar(range.from, range.to);
  const reminders = useReminders();
  const { add, remove } = useReminderActions();
  const lead = calendar.data?.lead_options?.[0] ?? 60;
  const reminded = new Map(
    ((reminders.data ?? []) as Array<{ id: string; source_kind: string; source_id: string; status?: string }>)
      .filter((r) => r.status !== "cancelled")
      .map((r) => [`${r.source_kind}:${r.source_id}`, r.id]),
  );
  const all = calendar.data?.items ?? [];
  const shown = all.filter((item) => {
    if (kind === "all") return true;
    const category = kindOf(item);
    return kind === "media" ? MEDIA_CATEGORIES.has(category) : category === kind;
  });
  const present = new Set(all.map((item) => (MEDIA_CATEGORIES.has(kindOf(item)) ? "media" : kindOf(item))));
  // what is under way (a season's campaign, an open incident, a maintenance…): pinned in the sticky top, not on
  // its first day — in this month only
  const now = Date.now();
  // the most pressing first: an open incident, then a maintenance, then the seasons
  const rank = (item: CalendarItem) => ["incident", "maintenance"].indexOf(item.source_kind) >>> 0;
  const ongoing = current ? shown.filter((item) => isLive(item, now)).sort((a, b) => rank(a) - rank(b)) : [];
  const ago = useAgo();
  // the days' sticky dates and landing sit right under the top, however tall it is (the pinned « ongoing » row)
  useLayoutEffect(() => {
    const top = document.querySelector<HTMLElement>(".mc-apptop");
    if (top) document.documentElement.style.setProperty("--mc-agenda-top", `${top.offsetHeight}px`);
  });
  useEffect(() => {
    const top = document.querySelector<HTMLElement>(".mc-apptop");
    const root = document.documentElement;
    if (!top || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() =>
      root.style.setProperty("--mc-agenda-top", `${top.offsetHeight}px`),
    );
    observer.observe(top);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--mc-agenda-top");
    };
  }, []);
  const days = groupByDay(shown.filter((item) => !ongoing.includes(item)));
  const dayOf = (iso: string) => {
    const parts = format.dayMonth(new Date(iso));
    return `${parts.day} ${parts.month}`;
  };
  const today = dayKey({ starts_at: new Date().toISOString() } as CalendarItem) ?? "";
  // this month opens on today (the days gone by above it, a thumb away)
  const landed = useRef<string | null>(null);
  // today's day, else the next one with something, else the latest gone by
  const firstAhead = days.find(([day]) => day >= today)?.[0] ?? days.at(-1)?.[0] ?? null;
  const toToday = (behavior: ScrollBehavior) =>
    document
      .querySelector(`[data-agenda-day="${firstAhead}"]`)
      ?.scrollIntoView?.({ block: "start", behavior });
  useEffect(() => {
    if (!current || !firstAhead || calendar.isPending) return;
    const key = `${month.toISOString()}:${kind}`;
    if (landed.current === key) return;
    landed.current = key;
    document
      .querySelector(`[data-agenda-day="${firstAhead}"]`)
      ?.scrollIntoView?.({ block: "start", behavior: "instant" as ScrollBehavior });
  }, [current, firstAhead, calendar.isPending, month, kind]);
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(month);

  return (
    <Screen
      title={t("calendar:title")}
      scrolled={scrolled}
      back="/app/community"
      top={
        <>
          <Chips
            label={t("calendar:filters")}
            value={kind}
            onChange={setKind}
            options={KINDS.filter((k) => k === "all" || present.has(k)).map((k) => ({
              value: k,
              label:
                k === "all"
                  ? t("calendar:showAll")
                  : k === "media"
                    ? t("nav:nav.media")
                    : t(`calendar:category.${k}`),
              icon: k === "all" ? undefined : k === "media" ? "film" : CATEGORY_ICONS[k],
            }))}
          />
          <nav className="mc-agenda__month" aria-label={t("calendar:navigation")}>
            <button
              type="button"
              className="mc-icon-button mc-icon-button--small"
              aria-label={t("calendar:previous")}
              onClick={() => shift(-1)}
            >
              <Icon name="chevron-left" size={18} />
            </button>
            <strong aria-live="polite">{monthName}</strong>
            <button
              type="button"
              className="mc-icon-button mc-icon-button--small"
              aria-label={t("calendar:next")}
              onClick={() => shift(1)}
            >
              <Icon name="chevron-right" size={18} />
            </button>
            {/* always at hand: back to this month, on today */}
            <button
              type="button"
              className="mc-chip mc-agenda__today"
              data-here={current || undefined}
              onClick={() => {
                if (current) {
                  toToday("smooth");
                  return;
                }
                const now = new Date();
                landed.current = null;
                setMonth(new Date(now.getFullYear(), now.getMonth(), 1));
              }}
            >
              <Icon name="calendar" size={15} />
              {t("calendar:today")}
            </button>
          </nav>
          {ongoing.length ? (
            <section className="mc-agenda__now" aria-label={t("media:center.agenda.ongoing")}>
              <ul>
                {ongoing.map((item) => {
                  const category = kindOf(item);
                  const start = Date.parse(item.starts_at ?? "");
                  const end = Date.parse(item.ends_at ?? "");
                  const open = item.source_kind === "incident";
                  const elapsed = Math.min(100, Math.max(2, ((now - start) / (end - start)) * 100));
                  const sameDay = new Date(end).toDateString() === new Date(now).toDateString();
                  return (
                    <li
                      key={`${item.source_kind}:${item.source_id}`}
                      className="mc-agenda__item mc-agenda__item--span"
                      data-category={category}
                    >
                      <button
                        type="button"
                        className="mc-agenda__main"
                        disabled={!item.url_ref}
                        onClick={() => go(item.url_ref)}
                      >
                        <span className="mc-agenda__icon" aria-hidden="true">
                          <Icon name={CATEGORY_ICONS[category] ?? "calendar"} size={16} />
                        </span>
                        <span className="mc-item__text">
                          <span className="mc-item__title">{item.title}</span>
                          <span className="mc-item__sub">
                            <span className="mc-agenda__live">
                              {open
                                ? t(`support:state.${item.status ?? "investigating"}`)
                                : item.source_kind === "maintenance"
                                  ? t("media:center.agenda.ongoing")
                                  : t("media:center.agenda.continuous")}
                            </span>
                            {open
                              ? ` · ${t("media:center.agenda.opened", { ago: ago(item.starts_at) })}`
                              : sameDay
                                ? ` · ${t("media:center.agenda.untilTime", { time: format.time(item.ends_at ?? "") })}`
                                : ` · ${t("media:center.agenda.until", { date: dayOf(item.ends_at ?? "") })}`}
                          </span>
                          {open ? null : (
                            <span className="mc-agenda__elapsed" aria-hidden="true">
                              <span style={{ inlineSize: `${elapsed}%` }} />
                            </span>
                          )}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ) : null}
        </>
      }
    >
      {calendar.isPending ? (
        <Ghosts count={6} />
      ) : !days.length && !ongoing.length ? (
        <Empty page icon="calendar" title={t("calendar:empty")} />
      ) : (
        days.map(([day, list]) => {
          const date = new Date(`${day}T12:00:00`);
          const parts = format.dayMonth(date);
          return (
            <section
              key={day}
              className="mc-agenda__day"
              aria-label={format.date(date, "long")}
              data-agenda-day={day}
              data-past={day < today || undefined}
            >
              <div className="mc-agenda__date" data-today={day === today || undefined} aria-hidden="true">
                <small>{format.weekday(date, "short")}</small>
                <strong>{parts.day}</strong>
                <small>{parts.month}</small>
              </div>
              <ul className="mc-agenda__items">
                {list.map((item) => {
                  const category = kindOf(item);
                  const id = `${item.source_kind}:${item.source_id}`;
                  const reminder = reminded.get(id);
                  const future = item.starts_at ? Date.parse(item.starts_at) > Date.now() : false;
                  return (
                    <li key={id} className="mc-agenda__item" data-category={category}>
                      <button
                        type="button"
                        className="mc-agenda__main"
                        disabled={!item.url_ref}
                        onClick={() => go(item.url_ref)}
                      >
                        {item.image ? (
                          <span className="mc-agenda__poster" aria-hidden="true">
                            <img src={item.image} alt="" loading="lazy" />
                          </span>
                        ) : (
                          <span className="mc-agenda__icon" aria-hidden="true">
                            <Icon name={CATEGORY_ICONS[category] ?? "calendar"} size={16} />
                          </span>
                        )}
                        <span className="mc-item__text">
                          <span className="mc-item__title">
                            {item.episode ? item.title.replace(` ${item.episode}`, "") : item.title}
                          </span>
                          <span className="mc-item__sub">
                            {t(`calendar:category.${category}`)}
                            {isSpan(item) && dayOf(item.starts_at ?? "") !== dayOf(item.ends_at ?? "")
                              ? ` · ${t("media:center.agenda.span", { from: dayOf(item.starts_at ?? ""), to: dayOf(item.ends_at ?? "") })}`
                              : item.starts_at && item.ends_at && !item.all_day
                                ? ` · ${format.time(item.starts_at)} – ${format.time(item.ends_at)}`
                                : item.starts_at && !item.all_day
                                  ? ` · ${format.time(item.starts_at)}`
                                  : ""}
                          </span>
                          {item.episode || item.genres?.length ? (
                            <span className="mc-agenda__badges">
                              {item.episode ? (
                                <span className="mc-agenda__badge" data-strong>
                                  {item.episode}
                                </span>
                              ) : null}
                              {(item.genres ?? []).slice(0, 2).map((genre) => (
                                <span key={genre} className="mc-agenda__badge">
                                  {genre}
                                </span>
                              ))}
                            </span>
                          ) : null}
                        </span>
                      </button>
                      {future ? (
                        <button
                          type="button"
                          className="mc-icon-button mc-icon-button--small mc-agenda__bell"
                          aria-pressed={Boolean(reminder)}
                          aria-label={`${t(reminder ? "media:center.content.unremind" : "calendar:remind")} — ${item.title}`}
                          disabled={add.isPending || remove.isPending}
                          onClick={() =>
                            reminder
                              ? remove.mutate(reminder)
                              : add.mutate({
                                  source_kind: item.source_kind,
                                  source_id: item.source_id,
                                  lead_minutes: lead,
                                })
                          }
                        >
                          <Icon name={reminder ? "bell-ring" : "bell"} size={17} />
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          );
        })
      )}
    </Screen>
  );
}

// --- campaigns -------------------------------------------------------------------------------------------
const CAMPAIGN_STATES: Array<CampaignListItem["status"]> = ["live", "upcoming", "ended"];

export function CampaignsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const ago = useAgo();
  const campaigns = useCampaigns();
  const items = campaigns.data ?? [];
  const boosts = (item: CampaignListItem) =>
    item.boosts
      .map((b) => t("campaigns:boost", { value: t(`gamification:value.${b.value}`), factor: b.factor }))
      .join(" · ");
  return (
    <Screen title={t("campaigns:page.title")} scrolled={scrolled} back="/app/community">
      {campaigns.isPending ? (
        <Ghosts />
      ) : !items.length ? (
        <Empty page icon="star" title={t("campaigns:page.empty")} hint={t("campaigns:page.intro")} />
      ) : (
        CAMPAIGN_STATES.map((state) => {
          const list = items.filter((item) => item.status === state);
          if (!list.length) return null;
          if (state === "live")
            return (
              <section
                key={state}
                className="mc-campaigns__live"
                aria-label={t(`campaigns:page.section.${state}`)}
              >
                <h2 className="mc-row__title">{t(`campaigns:page.section.${state}`)}</h2>
                {list.map((item) => (
                  <CampaignHero key={item.key} campaign={item} />
                ))}
              </section>
            );
          return (
            <Group key={state} title={t(`campaigns:page.section.${state}`)}>
              {list.map((item) => (
                <Item
                  key={item.key}
                  icon="star"
                  tone={state === "ended" ? "muted" : undefined}
                  title={item.name}
                  subtitle={boosts(item) || item.description}
                  meta={
                    state === "upcoming" && item.starts_at
                      ? t("campaigns:page.startsIn", { when: ago(item.starts_at) })
                      : null
                  }
                  onClick={() => navigate(`/app/campaigns/${item.key}`, { viewTransition: true })}
                />
              ))}
            </Group>
          );
        })
      )}
    </Screen>
  );
}

export function CampaignView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const { key = "" } = useParams();
  const campaign = useCampaign(key);
  const data = campaign.data;
  const now = Date.now();
  const windows = (data?.windows ?? []).filter((w) => Date.parse(w.end_at) > now).slice(0, 5);
  return (
    <Screen title={data?.name ?? t("campaigns:page.title")} scrolled={scrolled} back="/app/campaigns">
      {campaign.isPending ? (
        <Ghosts />
      ) : !data ? (
        <Empty page icon="star" title={t("campaigns:page.empty")} />
      ) : (
        <>
          <section className="mc-campaign__hero mc-pad">
            {data.state === "live" ? <Pill tone="success">{t("campaigns:page.live")}</Pill> : null}
            {data.description ? <p>{data.description}</p> : null}
          </section>
          {data.modifiers.length ? (
            <Group title={t("campaigns:page.boosts")}>
              {data.modifiers.map((m) => (
                <Item
                  key={`${m.value}-${m.factor}-${(m.kinds ?? []).join()}-${(m.genres ?? []).join()}`}
                  icon={m.value === "coins" ? "coins" : "sparkles"}
                  title={t("campaigns:boost", {
                    value: t(`gamification:value.${m.value}`),
                    factor: m.factor,
                  })}
                  subtitle={
                    m.kinds?.length
                      ? t("campaigns:page.on.kinds", { kinds: m.kinds.join(", ") })
                      : m.genres?.length
                        ? t("campaigns:page.on.genres", { genres: m.genres.join(", ") })
                        : m.titles?.length
                          ? t("campaigns:page.on.titles", { titles: m.titles.join(", ") })
                          : t("campaigns:page.on.everything")
                  }
                />
              ))}
            </Group>
          ) : null}
          {data.quests?.length ? (
            <Group title={t("campaigns:page.quests", { count: data.quests.length })}>
              {data.quests.map((quest) => (
                <Item
                  key={quest.key}
                  icon={quest.icon ?? "target"}
                  title={quest.label}
                  subtitle={quest.description}
                  meta={(quest.rewards ?? [])
                    .map((r) => `+${format.number(r.amount)} ${t(`gamification:value.${r.value}`)}`)
                    .join(" · ")}
                  onClick={() => go("/games/quests")}
                />
              ))}
            </Group>
          ) : null}
          {data.discounts?.length ? (
            <Group title={t("campaigns:page.brings")}>
              {data.discounts.map((d) => (
                <Item
                  key={`${d.percent}-${d.products}-${d.categories.join()}`}
                  icon="shop"
                  title={`−${d.percent} %`}
                  subtitle={t("campaigns:page.discountOn", {
                    what: d.everything
                      ? t("campaigns:discount.everything")
                      : t("campaigns:discount.products", { count: d.products }),
                  })}
                  onClick={() => go("/marketplace")}
                />
              ))}
            </Group>
          ) : null}
          {windows.length ? (
            <Group title={t("campaigns:page.windows")}>
              {windows.map((w) => (
                <Item
                  key={w.start_at}
                  icon="calendar"
                  title={`${format.date(w.start_at, "medium")} → ${format.date(w.end_at, "medium")}`}
                />
              ))}
            </Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}

// --- wiki ------------------------------------------------------------------------------------------------
function flatten(
  nodes: TreeNode[],
  depth = 0,
  parent = "",
): Array<TreeNode & { depth: number; parent: string }> {
  return nodes.flatMap((node) => [
    { ...node, depth, parent },
    ...flatten(node.children ?? [], depth + 1, node.title),
  ]);
}

function findNode(nodes: TreeNode[], slug: string): TreeNode | null {
  for (const node of nodes) {
    if (node.slug === slug || node.id === slug) return node;
    const inside = findNode(node.children ?? [], slug);
    if (inside) return inside;
  }
  return null;
}

export function WikiView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const tree = useTree(useLocaleContext().language); // the titles in the member's language
  const [query, setQuery] = useState("");
  const nodes = (tree.data ?? []).filter((node) => node.status !== "deleted");
  const needle = query.trim().toLowerCase();
  const found = needle
    ? flatten(nodes).filter(
        (node) =>
          node.title.toLowerCase().includes(needle) || (node.summary ?? "").toLowerCase().includes(needle),
      )
    : [];
  const open = (node: TreeNode) => navigate(`/app/wiki/${node.slug}`, { viewTransition: true });
  return (
    <Screen
      title={t("wiki:title")}
      scrolled={scrolled}
      back="/app/me"
      top={
        <label className="mc-searchbox">
          <Icon name="search" size={18} />
          <span className="mc-sr">{t("wiki:search")}</span>
          <input
            type="search"
            value={query}
            placeholder={t("wiki:search")}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
      }
    >
      {tree.isPending ? (
        <Ghosts count={6} />
      ) : !nodes.length ? (
        <Empty page icon="book-open" title={t("wiki:empty")} />
      ) : needle ? (
        found.length ? (
          <Group>
            {found.map((node) => (
              <Item
                key={node.id}
                icon="book-open"
                title={node.title}
                subtitle={node.parent || node.summary}
                onClick={() => open(node)}
              />
            ))}
          </Group>
        ) : (
          <Empty icon="search" title={t("wiki:noMatch", { query })} />
        )
      ) : (
        <>
          <p className="mc-muted mc-pad">{t("wiki:subtitle")}</p>
          {nodes.map((node) =>
            node.children?.length ? (
              <Group key={node.id} title={node.title}>
                <Item
                  icon="book-open"
                  title={node.title}
                  subtitle={node.summary}
                  onClick={() => open(node)}
                />
                {node.children.map((child) => (
                  <Item
                    key={child.id}
                    icon="scroll"
                    title={child.title}
                    subtitle={child.summary}
                    meta={
                      child.children?.length ? t("wiki:subpages", { count: child.children.length }) : null
                    }
                    onClick={() => open(child)}
                  />
                ))}
              </Group>
            ) : null,
          )}
          {nodes.some((node) => !node.children?.length) ? (
            <Group title={t("wiki:loose")}>
              {nodes
                .filter((node) => !node.children?.length)
                .map((node) => (
                  <Item
                    key={node.id}
                    icon="scroll"
                    title={node.title}
                    subtitle={node.summary}
                    onClick={() => open(node)}
                  />
                ))}
            </Group>
          ) : null}
        </>
      )}
    </Screen>
  );
}

export function WikiPageView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const { slug = "" } = useParams();
  const { language } = useLocaleContext();
  const page = usePage(slug, language); // the page in the member's language, where it is translated
  const tree = useTree(language);
  const data = page.data;
  const node = findNode(tree.data ?? [], data?.slug ?? slug);
  const children = node?.children ?? [];
  const crumbs = (data?.breadcrumbs ?? []) as Array<{ id?: string; title?: string; slug?: string }>;
  return (
    <Screen title={t("wiki:title")} scrolled={scrolled} back="/app/wiki" className="mc-article">
      {page.isPending ? (
        <Ghosts count={5} />
      ) : !data ? (
        <Empty page icon="book-open" title={t("wiki:notFound")} />
      ) : (
        <article aria-label={data.title}>
          <header className="mc-article__head mc-pad">
            {crumbs.length ? (
              <nav className="mc-wiki__crumbs" aria-label={t("wiki:breadcrumbs")}>
                {crumbs.map((crumb) => (
                  <button
                    key={crumb.id ?? crumb.slug ?? crumb.title}
                    type="button"
                    className="mc-link"
                    onClick={() =>
                      crumb.slug && navigate(`/app/wiki/${crumb.slug}`, { viewTransition: true })
                    }
                  >
                    {crumb.title}
                  </button>
                ))}
              </nav>
            ) : null}
            <h2>{data.title}</h2>
            <p className="mc-muted">
              {t("media:center.content.updated", { when: format.date(data.updated_at, "long") })}
            </p>
          </header>
          {data.translation_missing ? <p className="mc-muted mc-pad">{t("wiki:notTranslated")}</p> : null}
          <Prose html={data.html} />
          {children.length ? (
            <Group title={t("wiki:subpages", { count: children.length })}>
              {children.map((child) => (
                <Item
                  key={child.id}
                  icon="scroll"
                  title={child.title}
                  subtitle={child.summary}
                  onClick={() => navigate(`/app/wiki/${child.slug}`, { viewTransition: true })}
                />
              ))}
            </Group>
          ) : null}
        </article>
      )}
    </Screen>
  );
}
