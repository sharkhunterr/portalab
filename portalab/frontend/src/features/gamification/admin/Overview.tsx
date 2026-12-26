import { Link } from "react-router";
import { AdminSection, AdminStats } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useRules, useVerify } from "../api";
import { SOURCES } from "../progression/GainSources";
import { PlaysByKind } from "../progression/PlaysByKind";
import { Evolution, nameOf, useEvolution, useEvolutionData } from "./Evolution";
import { MemberDetails } from "./MemberDetails";
import { MemberStreaks } from "./MemberStreaks";
import { Operations } from "./Operations";
import { useLevelRewards, useProgress, useStreak } from "./tuning";

/**
 * Overview (027): how members progress — with the key figures of the economy (rules in force, streak,
 * rewards). Issue 104: for every member or one of them (a filter over all the charts): what made them gain day
 * by day, stacked by kind as on a member's own progression page; each one's running balance; and every
 * member side by side, their gains stacked by kind.
 */
export function Overview() {
  const t = useT();
  const format = useFormat();
  const choice = useEvolution();
  const { value, days, member, setMember } = choice;
  const evolution = useEvolutionData(choice);
  const { all, shown, label, sources, total, unit } = evolution;
  const progress = useProgress(value, days);
  const rules = useRules();
  const streak = useStreak().query;
  const levels = useLevelRewards().query;
  const verify = useVerify();
  const data = progress.data;
  const active = (rules.data ?? []).filter((r) => r.status === "active").length;
  const leaders = [...shown].sort((a, b) => b.gained - a.gained).slice(0, 10);
  return (
    <>
      <AdminStats
        label={t("gamification:admin.overview.figures")}
        stats={[
          {
            key: "gained",
            icon: "trending",
            label: t("gamification:admin.overview.gained", { days }),
            value: `${format.number(total)} ${unit}`,
            tone: "info",
          },
          {
            key: "members",
            icon: "users",
            label: t("gamification:admin.overview.members"),
            value: format.number(Math.max(0, ...(data?.days ?? []).map((d) => d.members))),
            hint: t("gamification:admin.overview.membersHint"),
          },
          {
            key: "rules",
            icon: "zap",
            label: t("gamification:admin.overview.rules"),
            value: active,
            tone: active ? "ok" : "warn",
          },
          {
            key: "streak",
            icon: "flame",
            label: t("gamification:admin.tabs.streak"),
            value: streak.data?.enabled
              ? t("gamification:admin.streak.tierCount", { count: streak.data.tiers.length })
              : t("gamification:admin.off"),
            tone: streak.data?.enabled ? "ok" : "neutral",
          },
          {
            key: "levels",
            icon: "gift",
            label: t("gamification:admin.overview.levelRewards"),
            value: levels.data?.rewards.length ?? 0,
          },
        ]}
      />
      <Evolution choice={choice} data={evolution} />
      <MemberStreaks onMember={setMember} />
      <PlaysByKind admin days={days} member={member} />
      <Operations
        days={days}
        member={member}
        memberName={member ? nameOf(all.find((m) => m.user_id === member) ?? { user_id: member }) : null}
        onMember={setMember}
      />
      <MemberDetails days={days} member={member} onMember={setMember} />
      <div className="admin-grid">
        <AdminSection icon="trophy" title={t("gamification:admin.overview.top")}>
          <ol className="gam-leaders">
            {leaders.map((m) => (
              <li key={m.user_id}>
                <button type="button" className="ds-link" onClick={() => setMember(m.user_id)}>
                  {nameOf(m)}
                </button>
                <strong>
                  +{format.number(m.gained)} {unit}
                </strong>
              </li>
            ))}
          </ol>
        </AdminSection>
        <AdminSection icon="zap" title={t("gamification:admin.overview.sources")}>
          <ul className="gam-sources">
            {sources.map((source) => (
              <li key={source.source}>
                <span className="gam-sources__name">
                  <Icon name={SOURCES[source.source]?.icon ?? "sparkles"} size={14} />
                  <span>{label(source.source)}</span>
                </span>
                <span className="gam-sources__bar" aria-hidden="true">
                  <span
                    style={{
                      inlineSize: `${total ? Math.round((source.amount / total) * 100) : 0}%`,
                      background: SOURCES[source.source]?.color ?? "var(--cal-other)",
                    }}
                  />
                </span>
                <strong>{format.number(source.amount)}</strong>
              </li>
            ))}
          </ul>
        </AdminSection>
        <AdminSection
          icon="shield"
          title={t("gamification:admin.verify")}
          description={t("gamification:admin.overview.verifyHint")}
        >
          <Button variant="secondary" onClick={() => verify.mutate()} disabled={verify.isPending}>
            <Icon name="check" size={16} />
            {t("gamification:admin.verify")}
          </Button>
          {verify.data ? (
            <p role="status">
              {verify.data.ok
                ? t("gamification:admin.verify.ok")
                : t("gamification:admin.verify.drift", { count: verify.data.drifts.length })}
            </p>
          ) : null}
          <p className="admin-muted">
            <Link to="/admin/statistics">{t("gamification:admin.overview.statistics")}</Link>
            {" · "}
            <Link to="/admin/campaigns">{t("gamification:admin.overview.campaigns")}</Link>
            {" · "}
            <Link to="/admin/members">{t("gamification:admin.overview.balances")}</Link>
          </p>
        </AdminSection>
      </div>
    </>
  );
}
