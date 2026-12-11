import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { AdminSection, AdminTable } from "../../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type AnomalyView, useAnomalies, useAnomalyDecision } from "../api";

/**
 * Anomaly review (spec 013 T022, ``economy.manage``): withheld rewards wait for an audited decision —
 * everyone's, or one member's (``userId``, their admin card).
 */
export function AnomalyQueue({ userId }: { userId?: string } = {}) {
  const t = useT();
  const format = useFormat();
  const anomalies = useAnomalies(userId);
  const decide = useAnomalyDecision();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [layout, setLayout] = useLayoutPreference("gamification.anomalies");
  const flags = anomalies.data ?? [];
  return (
    <AdminSection title={t("gamification:admin.anomalies")} icon="alert">
      {anomalies.data?.length === 0 ? <p>{t("gamification:admin.anomalies.empty")}</p> : null}
      {flags.length ? (
        <div className="admin-list__tools">
          <LayoutSwitch value={layout} onChange={setLayout} />
        </div>
      ) : null}
      {flags.length && layout === "list" ? <AnomalyTable flags={flags} member={!userId} /> : null}
      {layout === "cards" ? (
        <ul className="ds-stack">
          {flags.map((flag) => {
            const reason = reasons[flag.id] ?? "";
            return (
              <li key={flag.id} className="ds-card">
                <h3>{t(`gamification:admin.anomaly.kind.${flag.kind}`)}</h3>
                <p className="gamification-meta">
                  {flag.user_id} · {format.dateTime(flag.window_start)} ·{" "}
                  {t("gamification:admin.anomaly.withheld", { count: flag.withheld.length })}
                </p>
                <TextField
                  label={t("gamification:admin.anomaly.reason")}
                  value={reason}
                  onChange={(e) => setReasons({ ...reasons, [flag.id]: e.target.value })}
                />
                <div className="ds-stack--row">
                  {(["approve", "reject", "confirm-abuse"] as const).map((decision) => (
                    <Button
                      key={decision}
                      variant={decision === "approve" ? "primary" : "secondary"}
                      disabled={reason.trim().length < 3 || decide.isPending}
                      onClick={() => decide.mutate({ id: flag.id, decision, reason })}
                    >
                      {t(`gamification:admin.anomaly.${decision === "confirm-abuse" ? "confirm" : decision}`)}
                    </Button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      ) : null}
    </AdminSection>
  );
}

type Decision = "approve" | "reject" | "confirm-abuse";

/** The route's bounds for a decision's reason (``AnomalyDecisionIn``). */
export const REASON_MIN = 3;
export const REASON_MAX = 200;

/** One anomaly's decision, through its own route (its rights, its audit line). */
async function decideAnomaly(id: string, decision: Decision, reason = "") {
  const why = reason.trim();
  // the route refuses a reason under 3 characters: nothing sent, the anomaly stays ticked
  if (why.length < REASON_MIN) throw new Error("reason too short");
  const options = { params: { path: { flag_id: id } }, body: { reason: why } };
  if (decision === "approve") await api.POST("/api/v1/admin/economy/anomalies/{flag_id}/approve", options);
  else if (decision === "reject") await api.POST("/api/v1/admin/economy/anomalies/{flag_id}/reject", options);
  else await api.POST("/api/v1/admin/economy/anomalies/{flag_id}/confirm-abuse", options);
}

/** The members' names, from their ids (the queue lists ids); one page — an id unknown stays short. */
function useMemberNames() {
  const members = useQuery({
    queryKey: ["admin", "members", "names"],
    staleTime: 60_000,
    queryFn: async () =>
      ((await api.GET("/api/v1/users", { params: { query: { limit: 100 } } })).data?.items ?? []) as Array<{
        id: string;
        login: string;
        display_name?: string | null;
      }>,
  });
  const byId = new Map((members.data ?? []).map((m) => [m.id, m.display_name || m.login]));
  return (id: string) => byId.get(id) ?? id.slice(0, 8);
}

const flagKey = (flag: AnomalyView) => flag.id;

/** Issue 601: the compact list — one line per anomaly, ticked and decided together with one reason. */
function AnomalyTable({ flags, member }: { flags: AnomalyView[]; member: boolean }) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const nameOf = useMemberNames();
  const selection = useSelection(flags, flagKey);
  const kindOf = (flag: AnomalyView) => t(`gamification:admin.anomaly.kind.${flag.kind}`);
  const reason = {
    label: t("gamification:admin.anomaly.reason"),
    hint: t("gamification:admin.anomaly.bulk.reasonHint", { min: REASON_MIN, max: REASON_MAX }),
    required: true,
    minLength: REASON_MIN,
    maxLength: REASON_MAX,
  };
  const action = (key: Decision, icon: string, tone: "primary" | "danger"): BulkAction<AnomalyView> => {
    const name = key === "confirm-abuse" ? "confirm" : key;
    return {
      key,
      icon,
      label: t(`gamification:admin.anomaly.${name}`),
      run: (flag, why) => decideAnomaly(flag.id, key, why),
      confirm: {
        title: (count) => t(`gamification:admin.anomaly.bulk.${name}Title`, { count }),
        description: t(`gamification:admin.anomaly.bulk.${name}Hint`),
        action: t(`gamification:admin.anomaly.${name}`),
        tone,
        reason,
      },
      done: (count) => t(`gamification:admin.anomaly.bulk.done.${name}`, { count }),
    };
  };
  const actions = [
    action("approve", "check", "primary"),
    action("reject", "close", "primary"),
    action("confirm-abuse", "shield", "danger"),
  ];
  return (
    <div className="admin-list anomaly-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("gamification:admin.anomaly.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: ["gamification", "anomalies"] })}
      />
      <AdminTable
        label={t("gamification:admin.anomalies")}
        rows={flags}
        rowKey={flagKey}
        selection={selection}
        pickLabel={(flag) =>
          t("gamification:admin.anomaly.bulk.pick", {
            kind: kindOf(flag),
            name: nameOf(flag.user_id),
            when: format.dateTime(flag.window_start),
          })
        }
        dense
        columns={[
          {
            key: "kind",
            header: t("gamification:admin.anomaly.column.kind"),
            primary: true,
            render: (flag) => <span className="anomaly-list__kind">{kindOf(flag)}</span>,
          },
          ...(member
            ? [
                {
                  key: "member",
                  header: t("gamification:admin.anomaly.column.member"),
                  meta: true,
                  // plain text: the phones' line of details is hidden from assistive tech (no link in it)
                  render: (flag: AnomalyView) => (
                    <span className="anomaly-list__member" title={flag.user_id}>
                      {nameOf(flag.user_id)}
                    </span>
                  ),
                },
              ]
            : []),
          {
            key: "window",
            header: t("gamification:admin.anomaly.column.window"),
            meta: true,
            render: (flag) => (
              <time
                className="anomaly-list__when"
                dateTime={flag.window_start}
                title={format.dateTime(flag.window_start)}
              >
                {format.date(flag.window_start, "short")} {format.time(flag.window_start)}
              </time>
            ),
          },
          {
            key: "withheld",
            header: t("gamification:admin.anomaly.column.withheld"),
            meta: true,
            render: (flag) => (
              <span className="anomaly-list__withheld">
                {t("gamification:admin.anomaly.bulk.withheld", { count: flag.withheld.length })}
              </span>
            ),
          },
        ]}
      />
    </div>
  );
}
