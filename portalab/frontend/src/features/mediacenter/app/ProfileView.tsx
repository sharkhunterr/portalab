import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type CSSProperties, type ReactNode, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import { usePreferences } from "../../../design-system/a11y/PreferencesProvider";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { useNavigationView } from "../../../shell/nav/NavigationProvider";
import { useShellPreference } from "../../../shell/preferences";
import { usePortalSignals } from "../../../shell/status/signals";
import { useShellStrings } from "../../../shell/strings";
import { useLogout, useMe } from "../../auth/useAuth";
import { useMyStreak } from "../../gamification/boost";
import { chooseProfile, type HouseholdSession, useHouseholdSession } from "../../household/api";
import type { MediaCard } from "../../media/api";
import { useInsights, useMeasures } from "../../media/insights/api";
import { posterOf, type RequestCard, useRequestList } from "../../media/requests/api";
import { useTasteList } from "../../media/taste/api";
import { CardView, Track } from "../shared";
import { AppTop } from "./home";
import { useAllowed } from "./kit";
import { LevelRing, useCoins, useLevel, useLevelGained } from "./level";
import { StatusSheet } from "./StatusPulse";
import { BottomSheet, Chips, useApp } from "./ui";

/**
 * « Me » in the phone app (issue 548): who I am (my level round my face, my streak), my month in three
 * figures and a trace (the way to all my statistics), my requests and where they stand, my lists, and my
 * settings — those of the app set right here in a sheet (language, display), the rest one tap away in the
 * portal — the portal's state, my tickets, and the way out.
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
  const [sheet, setSheet] = useState<"language" | "display" | "status" | null>(null);
  const profile = Boolean(me?.profile_of);
  const ratio = level?.ratio ?? 0;
  const days = gaming && streak.data?.enabled ? (streak.data.days ?? 0) : 0;
  const others = (household.data?.members ?? []).length > 1;
  const portal = (path: string) => navigate(path);
  const inside = (path: string) => navigate(path, { viewTransition: true }); // issue 548: settings in the app
  const to = (path: string) => navigate(path, { viewTransition: true });
  const allowed = useAllowed();

  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.me")} />
      <main className="mc-me">
        <section className="mc-me__hero">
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
            {level ? (
              <span className="mc-me__level" data-gained={gained || undefined}>
                {t("media:center.me.level", { level: level.level })}
              </span>
            ) : null}
          </span>
          <h2 className="mc-me__name">{name}</h2>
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
        </section>

        <MonthTeaser onOpen={() => navigate("/app/me/stats", { viewTransition: true })} />
        <MyRequests />
        <MyList verdict="later" title={t("media:center.discover.later")} />
        <MyList verdict="like" title={t("media:center.me.liked")} />

        <SettingsGroup title={t("media:center.me.app")}>
          <SettingRow
            icon="globe"
            label={t("media:center.me.language")}
            value={<LanguageName />}
            onClick={() => setSheet("language")}
          />
          <SettingRow
            icon="palette"
            label={t("media:center.me.display")}
            onClick={() => setSheet("display")}
          />
          <SettingRow
            icon={signals.signals[0]?.icon ?? "heart"}
            label={t("media:center.status.title")}
            value={signals.signals.length ? signals.signals[0]?.label : t("media:center.status.allGood")}
            tone={signals.signals[0]?.state ?? "ok"}
            onClick={() => setSheet("status")}
          />
        </SettingsGroup>

        <SettingsGroup title={t("media:center.me.account")}>
          <SettingRow
            icon="user"
            label={t("media:center.me.editProfile")}
            onClick={() => inside("/app/me/settings/account")}
          />
          <SettingRow
            icon="bell"
            label={t("media:center.me.notifications")}
            onClick={() => inside("/app/me/settings/notifications")}
          />
          {profile ? null : (
            <>
              <SettingRow
                icon="link"
                label={t("media:center.me.accounts")}
                onClick={() => inside("/app/me/settings/media-accounts")}
              />
              <SettingRow
                icon="lock"
                label={t("media:center.me.privacy")}
                onClick={() => inside("/app/me/settings/privacy")}
              />
            </>
          )}
          <SettingRow
            icon="settings"
            label={t("media:center.me.allSettings")}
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
          {allowed("support.tickets") ? (
            <SettingRow
              icon="ticket"
              label={t("media:center.me.tickets")}
              onClick={() => to("/app/support")}
            />
          ) : null}
          {allowed("support.feedback") ? (
            <SettingRow
              icon="message-square"
              label={t("nav:nav.feedback")}
              onClick={() => to("/app/feedback")}
            />
          ) : null}
          {allowed("wiki.page") ? (
            <SettingRow icon="book-open" label={t("media:center.me.wiki")} onClick={() => to("/app/wiki")} />
          ) : null}
          {allowed("support.incidents") ? (
            <SettingRow icon="alert" label={t("nav:nav.incidents")} onClick={() => to("/app/incidents")} />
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
      {sheet === "language" ? <LanguageSheet onClose={() => setSheet(null)} /> : null}
      {sheet === "display" ? <DisplaySheet onClose={() => setSheet(null)} /> : null}
      {sheet === "status" ? <StatusSheet signals={signals} onClose={() => setSheet(null)} /> : null}
    </>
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

function MyRequests() {
  const t = useT();
  const navigate = useNavigate();
  const { open } = useApp();
  const items = (useRequestList().data ?? []).slice(0, 15);
  if (!items.length) return null;
  const go = (item: RequestCard, el: HTMLElement) => {
    if (item.id) open({ id: item.id }, el);
    else if (item.route) navigate(item.route);
  };
  return (
    <Track title={t("media:center.me.requests")}>
      {items.map((item) => {
        const poster = posterOf(item);
        return (
          <button
            key={item.request_id}
            type="button"
            className="mc-request"
            data-state={item.state}
            onClick={(event) => go(item, event.currentTarget)}
          >
            <span className="mc-request__art">
              {poster ? <img src={poster} alt="" loading="lazy" /> : <Icon name="film" size={26} />}
              <span className="mc-request__state">{t(`media:requests.state.${item.state}`)}</span>
              {typeof item.progress === "number" && item.state !== "available" ? (
                <span className="mc-card__progress">
                  <span
                    style={{ inlineSize: `${Math.round(item.progress * (item.progress > 1 ? 1 : 100))}%` }}
                  />
                </span>
              ) : null}
            </span>
            <span className="mc-request__title">{item.title}</span>
          </button>
        );
      })}
    </Track>
  );
}

function MyList({ verdict, title }: { verdict: "later" | "like"; title: string }) {
  const { open, peek } = useApp();
  const items = (useTasteList(verdict).data ?? []) as unknown as MediaCard[];
  if (!items.length) return null;
  return (
    <Track title={title}>
      {items.slice(0, 20).map((card) => (
        <CardView
          key={card.id}
          card={card}
          variant="app"
          onFocus={() => {}}
          onOpen={(c, el) => open(c, el)}
          onPeek={(c) => peek(c)}
        />
      ))}
    </Track>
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
    <section className="mc-settings">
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
}: {
  icon: string;
  label: string;
  value?: ReactNode;
  onClick: () => void;
  external?: boolean;
  tone?: string;
}) {
  return (
    <li>
      <button type="button" className="mc-setting" data-tone={tone} onClick={onClick}>
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <span className="mc-setting__label">{label}</span>
        {value ? <span className="mc-setting__value">{value}</span> : null}
        <Icon name={external ? "external" : "chevron-right"} size={16} />
      </button>
    </li>
  );
}

interface LanguageItem {
  code: string;
  name_native: string;
  direction: "ltr" | "rtl";
}

function useLanguages() {
  return useQuery({
    queryKey: ["i18n", "languages"],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await api.GET("/api/v1/i18n/languages")).data as unknown as { default: string; items: LanguageItem[] },
  });
}

function LanguageName() {
  const { language } = useLocaleContext();
  const item = useLanguages().data?.items?.find((l) => l.code === language);
  return <>{item?.name_native ?? language}</>;
}

/** The interface's language, chosen here; the whole portal follows. */
function LanguageSheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const languages = useLanguages();
  const preferences = useQuery({
    queryKey: ["me", "preferences", "views"],
    retry: false,
    queryFn: async () =>
      (
        (await api.GET("/api/v1/me/preferences")).data as unknown as {
          preferences: Array<{ key: string; user_value: unknown; locked?: boolean }>;
        }
      ).preferences,
  });
  const view = preferences.data?.find((p) => p.key === "i18n.language");
  const current = typeof view?.user_value === "string" ? view.user_value : "";
  const save = useMutation({
    mutationFn: async (code: string) => {
      await api.PUT("/api/v1/me/preferences", { body: { "i18n.language": code || null } as never });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ["me", "preferences"] });
      await client.invalidateQueries({ queryKey: ["i18n"] });
    },
  });
  const options = [
    { code: "", name_native: t("i18n:auto"), direction: "ltr" as const },
    ...(languages.data?.items ?? []),
  ];
  return (
    <BottomSheet
      label={t("media:center.me.language")}
      title={t("media:center.me.language")}
      onClose={onClose}
    >
      {view?.locked ? <p className="mc-muted">{t("media:center.me.locked")}</p> : null}
      <fieldset className="mc-options">
        <legend className="mc-sr">{t("media:center.me.language")}</legend>
        {options.map((option) => (
          <button
            key={option.code || "auto"}
            type="button"
            className="mc-option"
            lang={option.code || undefined}
            dir={option.direction}
            aria-pressed={option.code === current}
            disabled={Boolean(view?.locked) || save.isPending}
            onClick={() => save.mutate(option.code)}
          >
            <span>{option.name_native}</span>
            {option.code === current ? <Icon name="check" size={18} /> : null}
          </button>
        ))}
      </fieldset>
      {save.isError ? (
        <p className="mc-error" role="alert">
          {t("media:center.me.saveFailed")}
        </p>
      ) : null}
    </BottomSheet>
  );
}

/** How the app looks and moves: the animations, the badges on the thumbnails, the sounds. */
function DisplaySheet({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { preferences, setPreference } = usePreferences();
  return (
    <BottomSheet label={t("media:center.me.display")} title={t("media:center.me.display")} onClose={onClose}>
      <section className="mc-filter">
        <h3>{t("media:center.me.animations")}</h3>
        <Chips<"all" | "discreet" | "none">
          wrap
          label={t("media:center.me.animations")}
          value={preferences.animations}
          onChange={(value) => setPreference("animations", value)}
          options={(["all", "discreet", "none"] as const).map((value) => ({
            value,
            label: t(`media:center.me.motion.${value}`),
          }))}
        />
      </section>
      <Toggle
        label={t("media:center.me.ageBadge")}
        hint={t("media:center.me.ageBadgeHint")}
        checked={preferences.cardAgeBadge}
        onChange={(on) => setPreference("cardAgeBadge", on)}
      />
      <Toggle
        label={t("media:center.me.actorBadge")}
        hint={t("media:center.me.actorBadgeHint")}
        checked={preferences.cardActorBadge}
        onChange={(on) => setPreference("cardActorBadge", on)}
      />
      <Toggle
        label={t("media:center.me.sounds")}
        hint={t("media:center.me.soundsHint")}
        checked={preferences.soundEnabled}
        onChange={(on) => setPreference("soundEnabled", on)}
      />
    </BottomSheet>
  );
}

function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="mc-switch">
      <span>
        <strong>{label}</strong>
        <small>{hint}</small>
      </span>
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
    </label>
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
