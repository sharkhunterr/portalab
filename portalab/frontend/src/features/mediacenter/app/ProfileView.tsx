import { type CSSProperties, type ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useAttention } from "../../../shell/nav/attention";
import { useNavigationView } from "../../../shell/nav/NavigationProvider";
import { useShellPreference } from "../../../shell/preferences";
import { useOpenIncidents } from "../../../shell/status/portalStatus";
import { usePortalSignals } from "../../../shell/status/signals";
import { useShellStrings } from "../../../shell/strings";
import { useLogout, useMe } from "../../auth/useAuth";
import { useProfileLooks } from "../../community/profile/looks";
import { useAchievements } from "../../gamification/api";
import { useMyStreak } from "../../gamification/boost";
import { chooseProfile, type HouseholdSession, useHouseholdSession } from "../../household/api";
import { MyRestrictions } from "../../measures/MyMeasures";
import { useInsights, useMeasures } from "../../media/insights/api";
import { GROUP_OF, useRequestList } from "../../media/requests/api";
import { useMyTickets } from "../../support/tickets/api";
import { isActive } from "../../support/tickets/TicketBadges";
import { AppTop } from "./home";
import { useAllowed } from "./kit";
import { LevelRing, useCoins, useLevel, useLevelGained } from "./level";
import { MemberHero } from "./memberHero";
import { useReserveWaiting } from "./reserveWaiting";
import { StatusSheet } from "./StatusPulse";

/**
 * « Me » in the phone app (issue 548): who I am (my level round my face, my streak), my month in three
 * figures and a trace (the way to all my statistics), what I follow — my requests, my feed, my reserve, my
 * purchases, each with how many are under way —, the one way to my settings (issue 633: the settings screen
 * holds them all), my household, help (my open tickets counted) and the portal's state, and the way out. My
 * lists (« for later », favourites) live on the media tab.
 */
export function ProfileView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const format = useFormat();
  const me = useMe().data;
  const name = me ? (me.display_name ?? me.login ?? "") : "";
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  const gaming = play !== "none";
  const level = useLevel();
  const coins = useCoins(level ? level.coins : null);
  const gained = useLevelGained(level ? level.level : null);
  const streak = useMyStreak();
  const household = useHouseholdSession();
  const signals = usePortalSignals();
  const logout = useLogout();
  const [sheet, setSheet] = useState<"status" | null>(null);
  const profile = Boolean(me?.profile_of);
  const looks = useProfileLooks(Boolean(me));
  const ratio = level?.ratio ?? 0;
  const days = gaming && streak.data?.enabled ? (streak.data.days ?? 0) : 0;
  const others = (household.data?.members ?? []).length > 1;
  const portal = (path: string) => navigate(path);
  const inside = (path: string) => navigate(path, { viewTransition: true }); // issue 548: settings in the app
  const to = (path: string) => navigate(path, { viewTransition: true });
  const allowed = useAllowed();
  const attention = useAttention();
  const myProfile = me && !profile && allowed("community.members") ? me.id : null;

  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.me")} />
      <main className="mc-me">
        <MemberHero
          memberId={me?.id ?? ""}
          name={name}
          looks={looks.data?.equipped ?? {}}
          level={level ? level.level : null}
          gained={gained}
          avatarSrc={me?.has_avatar ? `/api/v1/users/${me.id}/avatar` : null}
          brief
          // customised on « My profile »; here only for who has none (a household profile)
          own={Boolean(me && looks.data?.equipped && !myProfile)}
          className="mc-me__hero"
          face={
            <span className="mc-me__face" style={{ "--mc-level": ratio } as CSSProperties}>
              {level ? <LevelRing level={level.level} ratio={ratio} className="mc-me__ring" /> : null}
              {me ? (
                <Avatar
                  name={name}
                  userId={me.id}
                  src={me.has_avatar ? `/api/v1/users/${me.id}/avatar` : null}
                  size="xl"
                  decorative
                />
              ) : null}
            </span>
          }
        >
          {others ? <ProfileSwitch session={household.data} /> : null}
          <p className="mc-muted">
            {profile
              ? t("media:center.me.householdProfile")
              : me
                ? t("media:center.me.since", { date: format.date(me.created_at, "long") })
                : " "}
          </p>
          {level || days ? (
            <div className="mc-me__badges">
              {level?.next_level_at ? (
                <span className="mc-me__badge">
                  <Icon name="sparkles" size={15} />
                  {t("media:center.me.toNext", {
                    xp: format.number(Math.max(0, level.next_level_at - level.xp)),
                  })}
                </span>
              ) : null}
              {days ? (
                <span className="mc-me__badge" data-kind="streak">
                  <Icon name="flame" size={15} />
                  {t("media:center.me.streak", { count: days })}
                </span>
              ) : null}
              {level ? (
                <span className="mc-me__badge" data-kind="coins" data-rising={coins.rising || undefined}>
                  <Icon name="coins" size={15} />
                  {format.number(coins.value)}
                </span>
              ) : null}
            </div>
          ) : null}
        </MemberHero>

        <MyRestrictions />

        <Shortcuts
          memberId={myProfile}
          progression={gaming && allowed("gamification.progression") ? level : null}
          achievements={gaming && allowed("community.achievements")}
          onGo={to}
        />
        <MonthTeaser onOpen={() => navigate("/app/me/stats", { viewTransition: true })} />
        <Following onGo={to} />

        {/* issue 633: one way to every setting — the settings screen holds them all, nothing twice */}
        <SettingsGroup title={t("media:center.me.account")}>
          <SettingRow
            icon="settings"
            label={t("media:center.me.allSettings")}
            value={t("media:center.me.settingsHint")}
            count={attention.counts["media.accounts"]}
            onClick={() => inside("/app/me/settings")}
          />
        </SettingsGroup>

        {allowed("shell.household") ? (
          <SettingsGroup title={t("nav:nav.section.household")}>
            <SettingRow
              icon="users"
              label={t("media:center.me.household")}
              onClick={() => to("/app/household")}
            />
          </SettingsGroup>
        ) : null}

        <SettingsGroup title={t("media:center.me.help")}>
          <SettingRow
            icon={signals.signals[0]?.icon ?? "heart"}
            label={t("media:center.status.title")}
            value={signals.signals.length ? signals.signals[0]?.label : t("media:center.status.allGood")}
            tone={signals.signals[0]?.state ?? "ok"}
            onClick={() => setSheet("status")}
          />
          {allowed("support.tickets") ? <TicketsRow onGo={to} /> : null}
          {allowed("support.feedback") ? (
            <SettingRow
              icon="message-square"
              label={t("nav:nav.feedback")}
              count={attention.counts["support.feedback"]}
              onClick={() => to("/app/feedback")}
            />
          ) : null}
          {allowed("wiki.page") ? (
            <SettingRow icon="book-open" label={t("media:center.me.wiki")} onClick={() => to("/app/wiki")} />
          ) : null}
          {allowed("support.incidents") ? (
            <IncidentsRow staffCount={attention.counts["support.incidents"]} onGo={to} />
          ) : null}
          {allowed("shell.guide") ? (
            <SettingRow icon="compass" label={t("nav:nav.guide")} external onClick={() => portal("/guide")} />
          ) : null}
        </SettingsGroup>

        <MorePortal />

        <SettingsGroup title={t("media:center.me.portalTitle")}>
          <SettingRow icon="home" label={t("media:center.me.portal")} external onClick={() => portal("/")} />
        </SettingsGroup>

        <button
          type="button"
          className="mc-me__logout"
          disabled={logout.isPending}
          onClick={() => logout.mutate()}
        >
          <Icon name={logout.isPending ? "spinner" : "logout"} size={18} />
          {t("media:center.me.signOut")}
        </button>
      </main>
      {sheet === "status" ? <StatusSheet signals={signals} onClose={() => setSheet(null)} /> : null}
    </>
  );
}

/**
 * Two doors side by side, not rows (issue 648): my page as the others see it (with how many achievements I
 * unlocked) and my progression (where I am in my level, as a bar). Either alone takes the whole width.
 */
function Shortcuts({
  memberId,
  progression,
  achievements,
  onGo,
}: {
  memberId: string | null;
  progression: ReturnType<typeof useLevel>;
  achievements: boolean;
  onGo: (path: string) => void;
}) {
  const t = useT();
  const format = useFormat();
  const list = useAchievements();
  const unlocked =
    achievements && Array.isArray(list.data) ? list.data.filter((a) => a.state === "unlocked").length : null;
  if (!memberId && !progression) return null;
  return (
    <nav className="mc-me__duo" aria-label={t("media:center.me.shortcuts")}>
      {memberId ? (
        <button
          type="button"
          className="mc-me__door"
          data-kind="profile"
          onClick={() => onGo(`/app/community/members/${memberId}`)}
        >
          <span className="mc-me__door-icon">
            <Icon name="user" size={18} />
          </span>
          <strong className="mc-me__door-title">{t("media:center.me.open")}</strong>
          <small className="mc-me__door-hint">
            {unlocked
              ? t("media:center.me.achievements", { count: unlocked })
              : t("media:center.me.profileHint")}
          </small>
        </button>
      ) : null}
      {progression ? (
        <button
          type="button"
          className="mc-me__door"
          data-kind="progression"
          onClick={() => onGo("/app/play/progression")}
        >
          <span className="mc-me__door-icon">
            <Icon name="trending" size={18} />
          </span>
          <strong className="mc-me__door-title">{t("media:center.me.progression")}</strong>
          <small className="mc-me__door-hint">
            {progression.next_level_at
              ? t("media:center.me.levelShare", {
                  level: progression.level,
                  share: format.percent(progression.ratio),
                })
              : t("media:center.me.level", { level: progression.level })}
          </small>
          {progression.next_level_at ? (
            <span className="mc-me__door-bar" aria-hidden="true">
              <span
                className="mc-me__door-fill"
                style={{ inlineSize: `${Math.round(progression.ratio * 100)}%` }}
              />
            </span>
          ) : null}
        </button>
      ) : null}
    </nav>
  );
}

/** My last 30 days in three figures and their trace: the way to all my statistics. */
function MonthTeaser({ onOpen }: { onOpen: () => void }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const insights = useInsights("me", "all", "30d").data;
  const data = insights?.totals ? insights : undefined;
  const points = data?.timeline?.points ?? [];
  const values = points.map((p) => Object.values(p.seconds).reduce((a, b) => a + b, 0));
  const max = Math.max(1, ...values);
  const line = values
    .map(
      (v, i) =>
        `${i ? "L" : "M"}${((i / Math.max(1, values.length - 1)) * 100).toFixed(2)} ${(30 - (v / max) * 26).toFixed(2)}`,
    )
    .join(" ");
  return (
    <button type="button" className="mc-me__month" onClick={onOpen}>
      <span className="mc-me__month-head">
        <strong>{t("media:center.me.month")}</strong>
        <span className="mc-link">
          {t("media:center.me.allStats")}
          <Icon name="chevron-right" size={16} />
        </span>
      </span>
      <span className="mc-me__figures">
        <span>
          <strong>{data ? measures.duration(data.totals.seconds) : "—"}</strong>
          <small>{t("media:center.stats.watched")}</small>
        </span>
        <span>
          <strong>{data ? format.number(data.totals.works) : "—"}</strong>
          <small>{t("media:center.stats.titles")}</small>
        </span>
        <span>
          <strong>{data ? format.number(data.totals.active_days) : "—"}</strong>
          <small>{t("media:center.stats.activeDays")}</small>
        </span>
      </span>
      {values.length > 1 ? (
        <svg className="mc-me__spark" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
          <path d={`${line} L100 32 L0 32 Z`} className="mc-me__spark-area" />
          <path d={line} className="mc-me__spark-line" />
        </svg>
      ) : null}
    </button>
  );
}

/**
 * What I follow, each with how many are under way: my requests (waiting or on their way), my feed (what is
 * new), my reserve (what waits for me), my purchases — the portal's list « My requests » with its « soon ».
 */
function Following({ onGo }: { onGo: (path: string) => void }) {
  const t = useT();
  const allowed = useAllowed();
  const attention = useAttention();
  const asks = allowed("media.requests");
  const requests = useRequestList(asks).data ?? [];
  const underWay = requests.filter((r) => ["pending", "approved"].includes(GROUP_OF[r.state] ?? "")).length;
  const rows = [
    asks ? (
      <SettingRow
        key="requests"
        icon="inbox"
        label={t("media:center.me.requests")}
        count={underWay}
        onClick={() => onGo(underWay ? "/app/requests?group=approved" : "/app/requests")}
      />
    ) : null,
    allowed("media.feed") ? (
      <SettingRow
        key="feed"
        icon="rss"
        label={t("nav:nav.my_feed")}
        count={attention.counts["media.feed"]}
        onClick={() => onGo("/app/feed")}
      />
    ) : null,
    allowed("marketplace.reserve") ? <ReserveRow key="reserve" onGo={onGo} /> : null,
    allowed("marketplace.owned") ? (
      <SettingRow
        key="owned"
        icon="package"
        label={t("nav:nav.marketplace_owned")}
        onClick={() => onGo("/app/shop/owned")}
      />
    ) : null,
  ].filter(Boolean);
  if (!rows.length) return null;
  return <SettingsGroup title={t("media:center.me.following")}>{rows}</SettingsGroup>;
}

/** My reserve, with how many things wait for me there: to open, to complete, to use. */
function ReserveRow({ onGo }: { onGo: (path: string) => void }) {
  const t = useT();
  const waiting = useReserveWaiting();
  return (
    <SettingRow
      icon="potion"
      label={t("nav:nav.marketplace_reserve")}
      count={waiting}
      onClick={() => onGo("/app/shop/reserve")}
    />
  );
}

/** The incidents, with how many are still open (or, for the staff, waiting for them — whichever is more). */
function IncidentsRow({
  staffCount,
  onGo,
}: {
  staffCount: number | undefined;
  onGo: (path: string) => void;
}) {
  const t = useT();
  const open = (useOpenIncidents().data ?? []).length;
  return (
    <SettingRow
      icon="alert"
      label={t("nav:nav.incidents")}
      count={Math.max(open, staffCount ?? 0)}
      onClick={() => onGo("/app/incidents")}
    />
  );
}

/** My tickets, with how many are still open. */
function TicketsRow({ onGo }: { onGo: (path: string) => void }) {
  const t = useT();
  const open = (useMyTickets().data ?? []).filter((ticket) => isActive(ticket.state)).length;
  return (
    <SettingRow
      icon="ticket"
      label={t("media:center.me.tickets")}
      count={open}
      onClick={() => onGo("/app/support")}
    />
  );
}

/** Every page of the member's menu the app has no screen of its own for: one tap away, in the portal. */
const NATIVE = new Set([
  "shell.home",
  "shell.settings",
  "identity.account",
  "ui.appearance",
  "i18n.language",
  "notifications.preferences",
  "privacy.center",
  "search.page",
  "statistics.page",
  "media.home",
  "media.requests",
  "media.insights",
  "media.accounts",
  "media.discover", // « Discover » on the media tab: ask for a title from there
  "media.taste", // my taste: « Discover »'s deck and the « liked » / « later » rails
  "media.feed",
  "media.requests_stats", // the statistics' « Requests »
  "statistics.mine", // the statistics' « Activity »
  "news.page",
  "wiki.page",
  "calendar.page",
  "shell.guide",
  "support.tickets",
  "support.feedback",
  "support.incidents",
  "health.services",
  "campaigns.list",
  "community.page",
  "community.members",
  "community.leaderboards",
  "community.events",
  "community.proposals",
  "community.quests",
  "community.achievements",
  "marketplace.catalog",
  "marketplace.projects",
  "marketplace.owned",
  "marketplace.reserve",
  "games.party", // in the games
  "gamification.progression",
  "cards.collection",
  "games.page",
  "shell.household",
  "shell.household.profiles",
  "shell.household.schedule",
  "shell.household.requests",
  "shell.shortcuts_help",
]);

function MorePortal() {
  const t = useT();
  const strings = useShellStrings();
  const navigate = useNavigate();
  const { view } = useNavigationView();
  const seen = new Set<string>();
  const entries = [];
  for (const section of view.sections ?? []) {
    if (section.audience === "administration") continue;
    for (const entry of [...section.entries, ...section.topics.flatMap((topic) => topic.entries)]) {
      if (!entry.route || NATIVE.has(entry.key) || seen.has(entry.key)) continue;
      seen.add(entry.key);
      entries.push(entry);
    }
  }
  if (!entries.length) return null;
  return (
    <SettingsGroup title={t("media:center.me.more")}>
      {entries.map((entry) => (
        <SettingRow
          key={entry.key}
          icon={entry.icon ?? "apps"}
          label={strings.label(entry.label_key)}
          external
          onClick={() => navigate(entry.route ?? "/")}
        />
      ))}
    </SettingsGroup>
  );
}

function SettingsGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mc-settings" aria-label={title}>
      <h2 className="mc-row__title">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function SettingRow({
  icon,
  label,
  value,
  onClick,
  external = false,
  tone,
  count,
}: {
  icon: string;
  label: string;
  value?: ReactNode;
  onClick: () => void;
  external?: boolean;
  tone?: string;
  /** how many are under way (a pill; none when nothing is) */
  count?: number | undefined;
}) {
  const t = useT();
  const format = useFormat();
  return (
    <li>
      <button type="button" className="mc-setting" data-tone={tone} onClick={onClick}>
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <span className="mc-setting__label">{label}</span>
        {value ? <span className="mc-setting__value">{value}</span> : null}
        {count ? (
          <>
            <span className="mc-setting__count" aria-hidden="true">
              {count > 99 ? "99+" : format.number(count)}
            </span>
            <span className="mc-sr">{`, ${t("media:center.me.underWay", { count })}`}</span>
          </>
        ) : null}
        <Icon name={external ? "external" : "chevron-right"} size={16} />
      </button>
    </li>
  );
}

/**
 * Issue 620: who else shares the account, by my name — their faces in their colours, a tap opens « who is
 * watching » (the app's sheet: their code if they have one, and back on this screen as them).
 */
function ProfileSwitch({ session }: { session: HouseholdSession | undefined }) {
  const t = useT();
  const others = (session?.members ?? []).filter((m) => m.id !== session?.active_id).slice(0, 3);
  return (
    <button type="button" className="mc-me__switch" onClick={() => chooseProfile()}>
      <span className="mc-me__faces" aria-hidden="true">
        {others.map((member) => (
          <span key={member.id} style={{ "--house": member.color } as CSSProperties}>
            <Avatar
              name={member.display_name}
              userId={member.id}
              src={member.has_avatar ? `/api/v1/users/${member.id}/avatar` : null}
              size="sm"
              decorative
            />
          </span>
        ))}
      </span>
      {t("media:center.me.switch")}
      <Icon name="chevron-down" size={14} />
    </button>
  );
}
