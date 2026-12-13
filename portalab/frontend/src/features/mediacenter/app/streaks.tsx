import { useQuery } from "@tanstack/react-query";
import type { CSSProperties } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { useShellPreference } from "../../../shell/preferences";
import { useMyStreak } from "../../gamification/boost";

type MemberStreak = components["schemas"]["MemberStreakOut"];
type Streak = components["schemas"]["MyStreakOut"];

/** Whether a member plays the portal's game (the onboarding's choice): no streak shown to those who don't. */
function usePlaying(): boolean {
  const [play] = useShellPreference<string | null>("shell.onboarding.play", null);
  return play !== "none";
}

/**
 * Issue 620: the play streak on the app's statistics, when the administrator turned the streaks on — mine (its
 * last fourteen days as a chart, the road to its next bonus, its record), or for whoever manages the portal and
 * looks at the whole server, every member's streak now beside their record.
 */
export function StatsStreaks({ server }: { server: boolean }) {
  const playing = usePlaying();
  const mine = useMyStreak().data;
  if (!playing || !mine?.enabled) return null;
  return server ? <ServerStreaks /> : <MyStreak streak={mine} />;
}

function MyStreak({ streak }: { streak: Streak }) {
  const t = useT();
  const format = useFormat();
  const { locale } = useLocaleContext();
  const days = streak.days ?? 0;
  const tiers = streak.tiers ?? [];
  const end = tiers.length ? Math.max(...tiers.map((tier) => tier.days)) : 0;
  const recent = streak.recent ?? [];
  const weekday = (iso: string) =>
    new Intl.DateTimeFormat(locale, { weekday: "narrow", timeZone: "UTC" }).format(new Date(iso));
  const hint = !days
    ? t("gamification:streak.start")
    : streak.today
      ? t("gamification:streak.safe")
      : t("gamification:streak.atRisk");
  return (
    <section className="mc-stats__card mc-streak" aria-label={t("gamification:streak.road")}>
      <h2 className="mc-row__title">{t("media:center.stats.streak")}</h2>
      <div className="mc-streak__now">
        <span className="mc-streak__flame" data-on={days > 0 || undefined} aria-hidden="true">
          <Icon name="flame" size={22} />
        </span>
        <span>
          <strong>{days ? t("gamification:streak.title", { days }) : t("gamification:streak.none")}</strong>
          <small>{hint}</small>
        </span>
        {streak.multiplier > 1 ? (
          <span className="mc-streak__bonus">×{format.number(streak.multiplier)}</span>
        ) : null}
      </div>
      {recent.length ? (
        <figure className="mc-streak__days">
          <figcaption className="mc-sr">{t("gamification:streak.recent")}</figcaption>
          <ol>
            {recent.map((day, index) => {
              const today = index === recent.length - 1;
              return (
                <li key={day.day} data-state={day.state}>
                  <span className="mc-streak__day" aria-hidden="true">
                    {day.state === "frozen" ? <Icon name="snowflake" size={11} /> : null}
                  </span>
                  <small aria-hidden="true">
                    {today ? t("gamification:streak.todayShort") : weekday(day.day)}
                  </small>
                  <span className="mc-sr">
                    {format.date(day.day, "medium")} : {t(`gamification:streak.state.${day.state}`)}
                  </span>
                </li>
              );
            })}
          </ol>
          <ul className="mc-stats__keys" aria-hidden="true">
            {(["done", "frozen", "missed"] as const).map((state) => (
              <li key={state} data-state={state}>
                <span className="mc-streak__key" />
                {t(`gamification:streak.legend.${state}`)}
              </li>
            ))}
          </ul>
        </figure>
      ) : null}
      {end > 0 ? (
        <div className="mc-streak__road">
          <span
            className="mc-streak__track"
            role="progressbar"
            aria-label={t("gamification:streak.road")}
            aria-valuemin={0}
            aria-valuemax={end}
            aria-valuenow={Math.min(days, end)}
          >
            <span style={{ inlineSize: `${(Math.min(days, end) / end) * 100}%` }} />
            {tiers.map((tier) => (
              <i
                key={tier.days}
                data-reached={days >= tier.days || undefined}
                style={{ insetInlineStart: `${(tier.days / end) * 100}%` } as CSSProperties}
              />
            ))}
          </span>
          <span className="mc-streak__tiers" aria-hidden="true">
            {tiers.map((tier) => (
              <small
                key={tier.days}
                data-reached={days >= tier.days || undefined}
                style={{ insetInlineStart: `${(tier.days / end) * 100}%` } as CSSProperties}
              >
                ×{format.number(tier.multiplier)}
              </small>
            ))}
          </span>
          <p className="mc-stats__caption">
            {streak.next
              ? t("gamification:streak.dayOf", {
                  days,
                  end: streak.next.days,
                  multiplier: format.number(streak.next.multiplier),
                })
              : t("gamification:streak.top")}
          </p>
        </div>
      ) : null}
      <div className="mc-stats__tiles">
        <span>
          <strong>{t("gamification:streak.days", { count: streak.best ?? 0 })}</strong>
          <small>{t("gamification:streak.best")}</small>
        </span>
        <span>
          <strong>{format.number(streak.freezes ?? 0)}</strong>
          <small>{t("gamification:streak.freezes")}</small>
        </span>
        <span>
          <strong>
            {format.number(recent.filter((day) => day.state === "done").length)}/
            {format.number(recent.length)}
          </strong>
          <small>{t("media:center.stats.streakActive")}</small>
        </span>
      </div>
    </section>
  );
}

/** Every member's streak now (the bar) beside their record (the tick), the longest first. */
function ServerStreaks() {
  const t = useT();
  const board = useQuery({
    queryKey: ["gamification", "admin", "member-streaks"],
    staleTime: 60_000,
    retry: false, // not a manager: refused, and nothing shown
    queryFn: async () => {
      const { data, response } = await api.GET("/api/v1/admin/gamification/streaks", {
        params: { query: { limit: 10 } },
      });
      return response.ok ? (data as MemberStreak[]) : [];
    },
  }).data;
  const rows = (board ?? []).filter((m) => (m.best ?? 0) > 0 || m.days > 0).slice(0, 10);
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((m) => Math.max(m.days, m.best ?? 0)));
  return (
    <section className="mc-stats__card" aria-label={t("media:center.stats.streaks")}>
      <h2 className="mc-row__title">{t("media:center.stats.streaks")}</h2>
      <p className="mc-stats__caption">{t("media:center.stats.streaksHint")}</p>
      <ol className="mc-ranked mc-streak__board">
        {rows.map((m) => (
          <li key={m.user_id}>
            <span className="mc-ranked__name">{m.name ?? t("media:insights.unknownMember")}</span>
            <span className="mc-ranked__value">
              {t("gamification:streak.days", { count: m.days })}
              <small> · {t("media:center.stats.streakRecord", { count: m.best ?? 0 })}</small>
            </span>
            <span className="mc-ranked__bar" aria-hidden="true">
              <span style={{ inlineSize: `${(m.days / max) * 100}%` }} />
              <i style={{ insetInlineStart: `${((m.best ?? 0) / max) * 100}%` } as CSSProperties} />
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}
