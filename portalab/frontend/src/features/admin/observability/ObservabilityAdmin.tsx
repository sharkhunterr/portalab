import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api/client";
import {
  AdminGrid,
  AdminPage,
  AdminSection,
  AdminTable,
  FormActions,
  StatusBadge,
  type Tone,
} from "../../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { uiLocale } from "../../../i18n/format/uiLocale";
import { useStrings } from "../../../i18n/hooks/useStrings";
import { useT } from "../../../i18n/hooks/useT";
import { DataRegion } from "../../../state/regions";
import { useHasPermission } from "../../authz/useMyPermissions";
import "../admin.css";

/**
 * Portal observability (spec 025 T033): action-first overview, two-axis component health, errors with
 * acknowledge/resolve, anomalies with validate/dismiss, trends. Every status is a text label with an icon
 * (never color alone); each region loads, fails and reports "not allowed" on its own. Strings for 026.
 */
export const observabilityStrings = {
  title: "Observability",
  description: "How the portal is doing: problems first, then each component, errors, anomalies and trends.",
  component: "Component",
  count: "Seen",
  message: "Message",
  state: "State",
  severity: "Severity",
  detector: "Detector",
  info: "To know",
  run: "Run",
  done: "Done.",
  failedAction: "The action was refused.",
  errorStates: { open: "Open", acknowledged: "Acknowledged", resolved: "Resolved" } as Record<string, string>,
  overview: "Problems to look at",
  noProblems: "No problem detected.",
  portal: (status: string) => `Portal: ${status}`,
  actionNeeded: "Action needed",
  components: "Components",
  technical: "technical",
  functional: "functional",
  errors: "Errors",
  noErrors: "No error recorded.",
  acknowledge: "Acknowledge",
  resolve: "Resolve",
  resolutionField: "Resolution note",
  cancel: "Cancel",
  anomalies: "Anomalies",
  noAnomalies: "No anomaly.",
  validate: "Open an incident",
  dismiss: "Dismiss",
  // issue 601: errors and anomalies ticked and handled together
  bulk: {
    errorsNone: "Tick errors to acknowledge or resolve several at once.",
    anomaliesNone: "Tick anomalies to decide on several at once.",
    resolveTitle: (count: number) => `Resolve ${count} errors?`,
    resolveHint: "The same note is kept on each error resolved.",
    acknowledged: (count: number) => `${count} errors acknowledged`,
    resolved: (count: number) => `${count} errors resolved`,
    validated: (count: number) => `${count} incidents opened`,
    dismissed: (count: number) => `${count} anomalies dismissed`,
  },
  trends: "Trends (failed jobs per day)",
  noTrend: "No data for this period.",
  diagnostics: "Diagnostics",
  logs: "Read the logs",
  severities: { info: "Information", warning: "Warning", critical: "Critical" } as Record<string, string>,
  notFollowed: "Not followed",
  notFollowedHint: "This component has no check on this axis: nothing to watch there.",
  // issue 583: the actions and the detectors in the administrator's language
  actions: {
    validate: "Open an incident",
    dismiss: "Dismiss",
    rerun_sync: "Synchronize now",
    test_connector: "Test the connection",
    view_sync_history: "Sync history",
    view_dead_letters: "View dead letters",
    view_quarantine: "View quarantine",
  } as Record<string, string>,
  detectors: {
    error_spike: "Burst of errors",
    long_sync: "Unusually long sync",
    repeated_automation: "Automation running in a loop",
    stuck_consumer: "Events no longer processed",
    latency_spike: "Slow responses",
    repeated_failure: "Same failure again and again",
  } as Record<string, string>,
  states: {
    pending_validation: "To review",
    validated: "Validated",
    dismissed: "Dismissed",
    ok: "OK",
    healthy: "Healthy",
    degraded: "Degraded",
    down: "Down",
    failing: "Failing",
    unknown: "Unknown",
  } as Record<string, string>,
} as const;

/** Issue 201: the page's texts in the administrator's language (``admin:observability.*``). */
export function useObservabilityStrings() {
  return useStrings(observabilityStrings, "admin:observability", {
    portal: ["status"],
    "bulk.resolveTitle": ["count"],
    "bulk.acknowledged": ["count"],
    "bulk.resolved": ["count"],
    "bulk.validated": ["count"],
    "bulk.dismissed": ["count"],
  });
}

interface Diagnostic {
  key: string;
  label: string;
  method: string;
  path: string;
  permission: string;
}

interface Problem {
  kind: string;
  id: string;
  title: string;
  label?: string;
  detector?: string;
  action_needed: boolean;
  since: string;
  diagnostics: Diagnostic[];
}

interface ComponentHealth {
  component: string;
  label?: string;
  technical: string;
  functional: string;
  status: string;
  unobserved?: string[];
}

interface ErrorItem {
  id: string;
  component: string;
  category: string;
  message: string;
  count: number;
  state: string;
  last_seen_at: string;
}

interface AnomalyItem {
  id: string;
  detector: string;
  component: string;
  label?: string;
  severity: string;
  status: string;
}

const TONE: Record<string, Tone> = {
  ok: "ok",
  healthy: "ok",
  degraded: "warn",
  down: "bad",
  failing: "bad",
  unknown: "neutral",
  open: "bad",
  acknowledged: "warn",
  resolved: "ok",
  pending_validation: "warn",
  validated: "info",
  dismissed: "neutral",
};

function StatusLabel({ state }: { state: string }) {
  const s = useObservabilityStrings();
  return (
    <StatusBadge tone={TONE[state] ?? "neutral"}>
      {s.states[state] ?? s.errorStates[state] ?? state}
    </StatusBadge>
  );
}

/** An axis the component has no check for: "not followed", never a worrying "unknown" (issue 583). */
function AxisLabel({ health, axis }: { health: ComponentHealth; axis: "technical" | "functional" }) {
  const s = useObservabilityStrings();
  if (health.unobserved?.includes(axis) && health[axis] === "unknown") {
    return (
      <span className="admin-muted" title={s.notFollowedHint}>
        {s.notFollowed}
      </span>
    );
  }
  return <StatusLabel state={health[axis]} />;
}

function problemTitle(problem: Problem, s: ReturnType<typeof useObservabilityStrings>): string {
  if (problem.kind === "anomaly" && problem.detector) {
    const what = s.detectors[problem.detector] ?? problem.detector.replaceAll("_", " ");
    return `${what} — ${problem.label ?? ""}`;
  }
  return problem.title;
}

const unwrap = async <T,>(promise: Promise<{ data?: unknown }>): Promise<T> => (await promise).data as T;

/** Where a read-only diagnostic is shown in the portal (the API path itself is never shown). */
const DIAGNOSTIC_PAGES: Array<[string, string]> = [
  ["/api/v1/admin/events", "/admin/events"],
  ["/api/v1/services", "/admin/services"],
  ["/api/v1/admin/observability", "/admin/observability"],
];

function DiagnosticAction({ diagnostic }: { diagnostic: Diagnostic }) {
  const s = useObservabilityStrings();
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: () => api.POST(diagnostic.path as never, {} as never),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["admin", "observability"] }),
  });
  if (diagnostic.method === "GET") {
    const page = DIAGNOSTIC_PAGES.find(([prefix]) => diagnostic.path.startsWith(prefix))?.[1];
    return page ? (
      <Link className="ds-button ds-button--ghost" to={page}>
        {s.actions[diagnostic.key] ?? diagnostic.label}
      </Link>
    ) : null;
  }
  return (
    <>
      <Button variant="secondary" onClick={() => run.mutate()} disabled={run.isPending || run.isSuccess}>
        {s.actions[diagnostic.key] ?? diagnostic.label}
      </Button>
      {run.isSuccess ? <span role="status">{s.done}</span> : null}
      {run.isError ? <span role="alert">{s.failedAction}</span> : null}
    </>
  );
}

function Overview() {
  const s = useObservabilityStrings();
  return (
    <DataRegion<{ portal: { status: string }; problems: Problem[]; components: ComponentHealth[] }>
      label={s.overview}
      queryKey={["admin", "observability", "overview"]}
      queryFn={() => unwrap(api.GET("/api/v1/admin/observability/overview"))}
    >
      {(data) => (
        <AdminGrid>
          <AdminSection
            title={s.overview}
            icon="bell"
            flush
            actions={
              <span className="obs-portal">
                {s.portal("")}
                <StatusLabel state={data.portal.status} />
              </span>
            }
          >
            {data.problems.length === 0 ? (
              <p className="admin-muted admin-pad">{s.noProblems}</p>
            ) : (
              <ol className="admin-list" aria-label={s.overview}>
                {data.problems.map((problem) => (
                  <li key={`${problem.kind}-${problem.id}`}>
                    <StatusBadge tone={problem.action_needed ? "bad" : "neutral"}>
                      {problem.action_needed ? s.actionNeeded : s.info}
                    </StatusBadge>
                    <span className="admin-list__main">
                      <strong>{problemTitle(problem, s)}</strong>
                      <span className="admin-muted">
                        {new Date(problem.since).toLocaleString(uiLocale())}
                      </span>
                    </span>
                    {problem.diagnostics.length > 0 ? (
                      <fieldset className="admin-list__actions obs-diagnostics" aria-label={s.diagnostics}>
                        {problem.diagnostics.map((d) => (
                          <DiagnosticAction key={d.key} diagnostic={d} />
                        ))}
                      </fieldset>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </AdminSection>
          <AdminSection title={s.components} icon="server" flush>
            <AdminTable<ComponentHealth>
              label={s.components}
              rows={data.components}
              rowKey={(c) => c.component}
              columns={[
                {
                  key: "component",
                  header: s.component,
                  primary: true,
                  render: (c) => c.label ?? c.component,
                },
                {
                  key: "technical",
                  header: s.technical,
                  render: (c) => <AxisLabel health={c} axis="technical" />,
                },
                {
                  key: "functional",
                  header: s.functional,
                  render: (c) => <AxisLabel health={c} axis="functional" />,
                },
              ]}
            />
          </AdminSection>
        </AdminGrid>
      )}
    </DataRegion>
  );
}

// each error, each anomaly through its own route (its rights, its audit line) — a row's button or the bulk bar
const ackError = (id: string) =>
  api.POST("/api/v1/admin/observability/errors/{error_id}/ack", { params: { path: { error_id: id } } });
const resolveError = (id: string, resolution: string) =>
  api.POST("/api/v1/admin/observability/errors/{error_id}/resolve", {
    params: { path: { error_id: id } },
    body: { resolution },
  });
const decideAnomaly = (id: string, decision: "validate" | "dismiss") =>
  api.POST("/api/v1/admin/observability/anomalies/{anomaly_id}/{decision}", {
    params: { path: { anomaly_id: id, decision } },
  });
const OBSERVABILITY_KEY = ["admin", "observability"] as const;
const itemKey = (item: { id: string }) => item.id;

/** One error resolved with its note — in a dialog opened from its row (issue 601: the row stays one line). */
function ResolveDialog({ item }: { item: ErrorItem }) {
  const s = useObservabilityStrings();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const queryClient = useQueryClient();
  const mutation = useMutation({
    mutationFn: () => resolveError(item.id, note),
    onSuccess: () => {
      setOpen(false);
      setNote("");
      return queryClient.invalidateQueries({ queryKey: OBSERVABILITY_KEY });
    },
  });
  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate();
  }
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={`${s.resolve} — ${item.category}`}
      closeLabel={s.cancel}
      trigger={
        <Button variant="ghost" title={s.resolve}>
          <Icon name="badge-check" size={16} />
          <span className="visually-hidden">{s.resolve}</span>
        </Button>
      }
    >
      <form onSubmit={submit} className="admin-form">
        <TextField
          label={s.resolutionField}
          required
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {mutation.isError ? <p role="alert">{s.failedAction}</p> : null}
        <FormActions>
          <Button type="submit" disabled={mutation.isPending || !note.trim()}>
            {s.resolve}
          </Button>
        </FormActions>
      </form>
    </Dialog>
  );
}

function Errors() {
  const s = useObservabilityStrings();
  return (
    <DataRegion<ErrorItem[]>
      label={s.errors}
      queryKey={["admin", "observability", "errors"]}
      queryFn={async () =>
        (await unwrap<{ items: ErrorItem[] }>(api.GET("/api/v1/admin/observability/errors"))).items
      }
    >
      {(items) => <ErrorTable items={items} />}
    </DataRegion>
  );
}

function ErrorTable({ items }: { items: ErrorItem[] }) {
  const s = useObservabilityStrings();
  const t = useT();
  const queryClient = useQueryClient();
  const selection = useSelection(items, itemKey);
  const ack = useMutation({
    mutationFn: ackError,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OBSERVABILITY_KEY }),
  });
  const actions: BulkAction<ErrorItem>[] = [
    {
      key: "ack",
      label: s.acknowledge,
      icon: "check",
      applies: (item) => item.state === "open",
      run: (item) => ackError(item.id),
      done: (count) => s.bulk.acknowledged(count),
    },
    {
      key: "resolve",
      label: s.resolve,
      icon: "badge-check",
      applies: (item) => item.state !== "resolved",
      run: (item, note) => resolveError(item.id, note ?? ""),
      confirm: {
        title: (count) => s.bulk.resolveTitle(count),
        description: s.bulk.resolveHint,
        action: s.resolve,
        tone: "primary",
        reason: { label: s.resolutionField, required: true, maxLength: 2000 },
      },
      done: (count) => s.bulk.resolved(count),
    },
  ];
  if (items.length === 0) return <p className="admin-muted admin-pad">{s.noErrors}</p>;
  return (
    <div className="admin-list obs-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={s.bulk.errorsNone}
        onSettled={() => queryClient.invalidateQueries({ queryKey: OBSERVABILITY_KEY })}
      />
      <AdminTable<ErrorItem>
        label={s.errors}
        rows={items}
        rowKey={itemKey}
        selection={selection}
        pickLabel={(item) => t("core:bulk.pick", { name: `${item.category} — ${item.component}` })}
        dense
        columns={[
          {
            key: "what",
            header: s.component,
            primary: true,
            render: (item) => (
              <span className="services-admin__name obs-error">
                <strong>{item.category}</strong>
                <span className="admin-muted">{item.component}</span>
                {/* phones: the message under its error (its column is the wide list's) */}
                <span className="admin-mono obs-message obs-error__message" aria-hidden="true">
                  {item.message}
                </span>
              </span>
            ),
          },
          {
            key: "count",
            header: s.count,
            align: "end",
            meta: true,
            render: (item) => `×${item.count}`,
          },
          {
            key: "message",
            header: s.message,
            phone: "hide",
            render: (item) => <span className="admin-mono obs-message">{item.message}</span>,
          },
          {
            key: "state",
            header: s.state,
            meta: true,
            render: (item) => <StatusLabel state={item.state} />,
          },
        ]}
        actions={(item) =>
          item.state === "resolved" ? undefined : (
            <>
              {item.state === "open" ? (
                <Button variant="ghost" onClick={() => ack.mutate(item.id)} title={s.acknowledge}>
                  <Icon name="check" size={16} />
                  <span className="visually-hidden">{s.acknowledge}</span>
                </Button>
              ) : null}
              <ResolveDialog item={item} />
            </>
          )
        }
      />
    </div>
  );
}

function Anomalies() {
  const s = useObservabilityStrings();
  return (
    <DataRegion<AnomalyItem[]>
      label={s.anomalies}
      queryKey={["admin", "observability", "anomalies"]}
      queryFn={async () =>
        (await unwrap<{ items: AnomalyItem[] }>(api.GET("/api/v1/admin/observability/anomalies"))).items
      }
    >
      {(items) => <AnomalyTable items={items} />}
    </DataRegion>
  );
}

function AnomalyTable({ items }: { items: AnomalyItem[] }) {
  const s = useObservabilityStrings();
  const t = useT();
  const queryClient = useQueryClient();
  const selection = useSelection(items, itemKey);
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "validate" | "dismiss" }) =>
      decideAnomaly(id, decision),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: OBSERVABILITY_KEY }),
  });
  const pending = (item: AnomalyItem) => item.status === "pending_validation";
  const actions: BulkAction<AnomalyItem>[] = [
    {
      key: "validate",
      label: s.validate,
      icon: "alert",
      applies: pending,
      run: (item) => decideAnomaly(item.id, "validate"),
      done: (count) => s.bulk.validated(count),
    },
    {
      key: "dismiss",
      label: s.dismiss,
      icon: "close",
      applies: pending,
      run: (item) => decideAnomaly(item.id, "dismiss"),
      done: (count) => s.bulk.dismissed(count),
    },
  ];
  if (items.length === 0) return <p className="admin-muted admin-pad">{s.noAnomalies}</p>;
  return (
    <div className="admin-list obs-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={s.bulk.anomaliesNone}
        onSettled={() => queryClient.invalidateQueries({ queryKey: OBSERVABILITY_KEY })}
      />
      <AdminTable<AnomalyItem>
        label={s.anomalies}
        rows={items}
        rowKey={itemKey}
        selection={selection}
        pickLabel={(item) =>
          t("core:bulk.pick", {
            name: `${item.label ?? item.component} — ${s.detectors[item.detector] ?? item.detector}`,
          })
        }
        dense
        columns={[
          {
            key: "what",
            header: s.component,
            primary: true,
            render: (item) => (
              <span className="services-admin__name">
                <strong>{item.label ?? item.component}</strong>
                <span className="admin-muted">{s.detectors[item.detector] ?? item.detector}</span>
              </span>
            ),
          },
          {
            key: "severity",
            header: s.severity,
            meta: true,
            render: (item) => (
              <span className="obs-severity">{s.severities[item.severity] ?? item.severity}</span>
            ),
          },
          {
            key: "status",
            header: s.state,
            meta: true,
            render: (item) => <StatusLabel state={item.status} />,
          },
        ]}
        actions={(item) =>
          pending(item) ? (
            <>
              <Button
                variant="ghost"
                onClick={() => decide.mutate({ id: item.id, decision: "validate" })}
                title={s.validate}
              >
                <Icon name="alert" size={16} />
                <span className="visually-hidden">{s.validate}</span>
              </Button>
              <Button
                variant="ghost"
                onClick={() => decide.mutate({ id: item.id, decision: "dismiss" })}
                title={s.dismiss}
              >
                <Icon name="close" size={16} />
                <span className="visually-hidden">{s.dismiss}</span>
              </Button>
            </>
          ) : null
        }
      />
    </div>
  );
}

function Trends() {
  const s = useObservabilityStrings();
  return (
    <DataRegion<{ points: Array<{ bucket: string; count: number }> }>
      label={s.trends}
      queryKey={["admin", "observability", "trends"]}
      queryFn={() =>
        unwrap(
          api.GET("/api/v1/admin/observability/trends", {
            params: { query: { metric: "job.failed", bucket: "day", days: 30 } },
          }),
        )
      }
    >
      {(data) => {
        if (data.points.length === 0) return <p className="admin-muted">{s.noTrend}</p>;
        const top = Math.max(1, ...data.points.map((p) => p.count));
        return (
          <ul className="obs-trend" aria-label={s.trends}>
            {data.points.map((p) => (
              <li key={p.bucket} title={`${p.bucket}: ${p.count}`}>
                <span
                  className="obs-trend__bar"
                  style={{ blockSize: `${Math.max(4, (p.count / top) * 100)}%` }}
                />
                <span className="visually-hidden">
                  {p.bucket}: {p.count}
                </span>
              </li>
            ))}
          </ul>
        );
      }}
    </DataRegion>
  );
}

export function ObservabilityAdmin() {
  const s = useObservabilityStrings();
  const logs = useHasPermission("observability.logs.read"); // issue 158
  return (
    <AdminPage
      icon="activity"
      title={s.title}
      description={s.description}
      wide
      secondary={
        logs ? (
          <Link className="ds-button ds-button--secondary" to="/admin/observability/logs">
            {s.logs}
          </Link>
        ) : undefined
      }
    >
      <Overview />
      <AdminSection title={s.errors} icon="alert" flush>
        <Errors />
      </AdminSection>
      <AdminSection title={s.anomalies} icon="gauge" flush>
        <Anomalies />
      </AdminSection>
      <AdminSection title={s.trends} icon="chart">
        <Trends />
      </AdminSection>
    </AdminPage>
  );
}
