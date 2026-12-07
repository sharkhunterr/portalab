import { Link, useSearchParams } from "react-router";
import { AdminPage, AdminSection, AdminTabs } from "../../../design-system/admin/AdminKit";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import { AchievementsPanel, QuestsPanel } from "./AchievementsPanel";
import { ActionRules } from "./ActionRules";
import { HouseholdGrouping } from "./HouseholdGrouping";
import { LevelsPanel } from "./LevelsPanel";
import { Overview } from "./Overview";
import { ProgressionTuner } from "./ProgressionTuner";
import { StreakPanel } from "./StreakPanel";
import "../gamification.css";

const MODE_KEY = "portalab.gamification.mode";
// issue 105: no « economy » tab — a member's balances are given and taken on their card. Admin
// reorganisation (trial): « gains » groups what earns (pace, XP per action, streaks), « achievements » the
// goals (achievements and quests); the former tabs still lead to their group.
const TABS = ["overview", "gains", "levels", "achievements"];
const FORMER: Record<string, string> = {
  progression: "gains",
  actions: "gains",
  streak: "gains",
  quests: "achievements",
};

function storedMode(): "simple" | "detailed" {
  try {
    return localStorage.getItem(MODE_KEY) === "detailed" ? "detailed" : "simple";
  } catch {
    return "simple";
  }
}

/**
 * ``/admin/gamification`` (spec 013; 027 redesign): two ways to tune the economy — **simple** (shape the
 * progression curve: one pace for every gain, level rewards, streaks) or **detailed** (also the XP of each
 * action and the level formula) — plus the overview (curves, anomalies), achievements and quests. Issue 557:
 * the overview ends on a « danger zone » — every member's progression back to zero.
 */
export default function GamificationAdmin() {
  const t = useT();
  const resettable = useHasPermission("economy.manage"); // issue 557: the danger zone (the server decides)
  const [params, setParams] = useSearchParams();
  const mode =
    params.get("mode") === "detailed" || (!params.get("mode") && storedMode() === "detailed")
      ? "detailed"
      : "simple";
  const asked = params.get("tab") ?? "";
  const tab = TABS.includes(asked) ? asked : (FORMER[asked] ?? "overview");
  const go = (next: { tab?: string; mode?: string }) => {
    const nextMode = next.mode ?? mode;
    const nextTab = next.tab ?? tab;
    const out: Record<string, string> = {};
    if (nextTab !== "overview") out.tab = nextTab;
    if (nextMode === "detailed") out.mode = "detailed";
    setParams(out, { replace: true });
  };
  return (
    <AdminPage
      icon="trophy"
      title={t("gamification:admin.title")}
      description={t("gamification:admin.description")}
      wide
      secondary={
        <AdminTabs
          label={t("gamification:admin.mode.label")}
          current={mode}
          onChange={(next) => {
            try {
              localStorage.setItem(MODE_KEY, next);
            } catch {
              // a convenience only
            }
            go({ mode: next });
          }}
          tabs={[
            { key: "simple", label: t("gamification:admin.mode.simple") },
            { key: "detailed", label: t("gamification:admin.mode.detailed") },
          ]}
        />
      }
      tabs={
        <AdminTabs
          label={t("gamification:admin.title")}
          current={tab}
          onChange={(next) => go({ tab: next })}
          tabs={TABS.map((key) => ({ key, label: t(`gamification:admin.tabs.${key}`) }))}
        />
      }
    >
      {tab === "overview" ? (
        <>
          <HouseholdGrouping />
          <Overview />
          {resettable ? (
            // issue 568: the reset lives with the portal's other data (backups, portal reset)
            <AdminSection
              span="full"
              icon="alert"
              title={t("gamification:admin.reset.zone")}
              description={t("gamification:admin.reset.zoneHint")}
            >
              <Link to="/admin/backups#danger-zone" className="ds-button ds-button--secondary">
                <Icon name="database" size={16} />
                {t("admin:data.open")}
              </Link>
            </AdminSection>
          ) : null}
        </>
      ) : null}
      {tab === "gains" ? (
        <>
          <ProgressionTuner />
          {mode === "simple" ? (
            <p className="admin-muted">
              <Icon name="info" size={14} /> {t("gamification:admin.mode.simpleHint")}
            </p>
          ) : (
            <ActionRules />
          )}
          <StreakPanel />
        </>
      ) : null}
      {tab === "levels" ? <LevelsPanel detailed={mode === "detailed"} /> : null}
      {tab === "achievements" ? (
        <>
          <AchievementsPanel />
          <QuestsPanel />
        </>
      ) : null}
    </AdminPage>
  );
}
