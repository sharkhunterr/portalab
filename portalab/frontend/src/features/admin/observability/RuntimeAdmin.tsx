import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router";
import { api } from "../../../api/client";
import {
  AdminEmpty,
  AdminGrid,
  AdminPage,
  AdminSection,
  AdminStats,
  AdminTable,
  StatusBadge,
} from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { formatBytes } from "../ControlCenter";
import "../admin.css";

/**
 * Issue 580 — how the portal runs, to analyse a problem: every process (the web server, each worker) with
 * its state and resources, the job queues, the jobs running and failing (their error, their log lines, queued
 * again), each kind's last success and next run, the latest warnings and errors of each process. Refreshed
 * every 10 seconds.
 */
interface Process {
  instance: string;
  process: string;
  version: string;
  started_at: string;
  seen_at: string;
  alive: boolean;
  facts: {
    rss_bytes?: number | null;
    cpu_percent?: number | null;
    threads?: number;
    tasks?: number | null;
    pool?: { size?: number; checkedout?: number; overflow?: number } | null;
    loop_lag_ms?: number | null;
    log_dropped?: number;
    queues?: string[];
  };
}
interface Queue {
  queue: string;
  queued: number;
  due: number;
  oldest_due_seconds: number;
  running: number;
  retrying: number;
  dead: number;
}
interface JobRow {
  id: string;
  kind: string;
  queue: string;
  status: string;
  attempts: number;
  max_attempts: number;
  run_at: string | null;
  updated_at: string | null;
  locked_by: string | null;
  correlation_id: string | null;
  error: string | null;
}
interface KindRow {
  kind: string;
  last_success: string | null;
  next_run: string | null;
  running: number;
  retrying: number;
  dead: number;
}
interface Runtime {
  processes: Process[];
  jobs: { queues: Queue[]; running: JobRow[]; failed: JobRow[]; kinds: KindRow[] };
  full_context: boolean;
}
interface LogLine {
  seq: number;
  at: string;
  process: string;
  level: string;
  source: string;
  message: string;
}

const EVERY = 10_000;
const PROBLEMS = ["WARNING", "ERROR", "CRITICAL"] as const;

function since(value: string | null | undefined): number | null {
  return value ? (Date.parse(value) - Date.now()) / 1000 : null;
}

function ProcessState({ process }: { process: Process }) {
  const t = useT();
  const format = useFormat();
  const lag = process.facts.loop_lag_ms ?? 0;
  if (!process.alive) {
    const ago = since(process.seen_at);
    return (
      <StatusBadge tone="bad">
        {t("admin:runtime.process.silent", { when: ago === null ? "—" : format.relative(ago) })}
      </StatusBadge>
    );
  }
  return (
    <StatusBadge tone={lag > 500 ? "warn" : "ok"}>
      {t(lag > 500 ? "admin:runtime.process.slow" : "admin:runtime.process.alive")}
    </StatusBadge>
  );
}

function ProcessCard({ process }: { process: Process }) {
  const t = useT();
  const format = useFormat();
  const f = process.facts;
  const up = since(process.started_at);
  const pool = f.pool;
  return (
    <li className="runtime-process" data-alive={process.alive || undefined}>
      <div className="runtime-process__head">
        <strong>{t(`admin:runtime.kind.${process.process === "worker" ? "worker" : "web"}`)}</strong>
        <ProcessState process={process} />
      </div>
      <dl className="runtime-process__facts">
        <dt>{t("admin:runtime.process.instance")}</dt>
        <dd>{process.instance}</dd>
        <dt>{t("admin:runtime.process.version")}</dt>
        <dd>{process.version}</dd>
        <dt>{t("admin:runtime.process.up")}</dt>
        <dd>{up === null ? "—" : format.relative(up)}</dd>
        <dt>{t("admin:runtime.process.memory")}</dt>
        <dd>{f.rss_bytes ? formatBytes(f.rss_bytes) : "—"}</dd>
        <dt>{t("admin:runtime.process.cpu")}</dt>
        <dd>{f.cpu_percent == null ? "—" : `${format.number(f.cpu_percent)} %`}</dd>
        <dt>{t("admin:runtime.process.loop")}</dt>
        <dd>{f.loop_lag_ms == null ? "—" : `${format.number(f.loop_lag_ms)} ms`}</dd>
        <dt>{t("admin:runtime.process.pool")}</dt>
        <dd>
          {pool
            ? t("admin:runtime.process.poolValue", {
                used: pool.checkedout ?? 0,
                size: pool.size ?? 0,
                overflow: Math.max(0, pool.overflow ?? 0), // negative: overflow room not taken
              })
            : "—"}
        </dd>
        <dt>{t("admin:runtime.process.threads")}</dt>
        <dd>
          {format.number(f.threads ?? 0)}
          {f.tasks != null ? ` · ${t("admin:runtime.process.tasks", { count: f.tasks })}` : ""}
        </dd>
        {f.queues?.length ? (
          <>
            <dt>{t("admin:runtime.process.queues")}</dt>
            <dd>{f.queues.join(", ")}</dd>
          </>
        ) : null}
        {f.log_dropped ? (
          <>
            <dt>{t("admin:runtime.process.dropped")}</dt>
            <dd>{format.number(f.log_dropped)}</dd>
          </>
        ) : null}
      </dl>
      <Link to={`/admin/observability/logs?process=${process.process === "worker" ? "worker" : "serve"}`}>
        <Icon name="terminal" size={14} /> {t("admin:runtime.process.logs")}
      </Link>
    </li>
  );
}

function Problems({ process }: { process: "serve" | "worker" }) {
  const t = useT();
  const format = useFormat();
  const lines = useQuery({
    queryKey: ["admin", "runtime", "problems", process],
    retry: false,
    refetchInterval: EVERY,
    queryFn: async () =>
      (
        (
          await api.GET("/api/v1/admin/observability/logs", {
            params: { query: { process, level: [...PROBLEMS], limit: 8 } },
          })
        ).data as unknown as { items: LogLine[] }
      ).items,
  });
  if (lines.isError) return <p className="admin-muted">{t("admin:runtime.problems.forbidden")}</p>;
  if (!lines.data?.length) return <p className="admin-muted">{t("admin:runtime.problems.none")}</p>;
  return (
    <ul className="runtime-problems">
      {lines.data.map((line) => (
        <li key={line.seq} data-level={line.level.toLowerCase()}>
          <span className="admin-muted">
            {format.relative(since(line.at) ?? 0)} · {line.level} · {line.source}
          </span>
          <span className="runtime-problems__message">{line.message}</span>
        </li>
      ))}
    </ul>
  );
}

function FailedActions({ job, canRetry }: { job: JobRow; canRetry: boolean }) {
  const t = useT();
  const client = useQueryClient();
  const retry = useMutation({
    mutationFn: async () =>
      api.POST("/api/v1/admin/observability/jobs/{job_id}/retry", { params: { path: { job_id: job.id } } }),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["admin", "runtime"] }),
  });
  return (
    <>
      {job.correlation_id ? (
        <Link
          className="ds-button ds-button--ghost"
          to={`/admin/observability/logs?correlation=${encodeURIComponent(job.correlation_id)}`}
          aria-label={`${t("admin:runtime.failed.logs")} — ${job.kind}`}
        >
          <Icon name="terminal" size={16} />
          {t("admin:runtime.failed.logs")}
        </Link>
      ) : null}
      {canRetry ? (
        <Button
          variant="secondary"
          disabled={retry.isPending || retry.isSuccess}
          onClick={() => retry.mutate()}
          aria-label={`${t("admin:runtime.failed.retry")} — ${job.kind}`}
        >
          <Icon name="sync" size={16} />
          {t(retry.isSuccess ? "admin:runtime.failed.queued" : "admin:runtime.failed.retry")}
        </Button>
      ) : null}
    </>
  );
}

export default function RuntimeAdmin() {
  const t = useT();
  const format = useFormat();
  const runtime = useQuery({
    queryKey: ["admin", "runtime"],
    refetchInterval: EVERY,
    queryFn: async () => (await api.GET("/api/v1/admin/observability/runtime")).data as unknown as Runtime,
  });
  const data = runtime.data;
  const alive = (data?.processes ?? []).filter((p) => p.alive);
  const workers = alive.filter((p) => p.process === "worker").length;
  const queues = data?.jobs.queues ?? [];
  const due = queues.reduce((n, q) => n + q.due, 0);
  const oldest = Math.max(0, ...queues.map((q) => q.oldest_due_seconds));
  const dead = queues.reduce((n, q) => n + q.dead, 0);
  const retrying = queues.reduce((n, q) => n + q.retrying, 0);
  const stopped = [...(data?.processes ?? [])]
    .filter((p) => !p.alive)
    .sort((x, y) => Date.parse(y.seen_at) - Date.parse(x.seen_at));
  return (
    <AdminPage
      icon="activity"
      title={t("admin:runtime.title")}
      description={t("admin:runtime.subtitle")}
      secondary={
        <Link className="ds-button ds-button--ghost" to="/admin/observability/logs?problems=1">
          <Icon name="terminal" size={16} />
          {t("admin:runtime.allProblems")}
        </Link>
      }
    >
      {runtime.isError ? <AdminEmpty icon="lock" title={t("admin:runtime.forbidden")} /> : null}
      {data ? (
        <>
          <AdminStats
            label={t("admin:runtime.title")}
            stats={[
              {
                key: "workers",
                label: t("admin:runtime.stat.workers"),
                value: format.number(workers),
                icon: "cpu",
                tone: workers ? "ok" : "bad",
                hint: workers ? undefined : t("admin:runtime.workerSilent"),
              },
              {
                key: "due",
                label: t("admin:runtime.stat.due"),
                value: format.number(due),
                icon: "clock",
                tone: oldest > 300 ? "warn" : "info",
                hint: oldest ? t("admin:runtime.stat.oldest", { when: format.relative(-oldest) }) : undefined,
              },
              {
                key: "retrying",
                label: t("admin:runtime.stat.retrying"),
                value: format.number(retrying),
                icon: "sync",
                tone: retrying ? "warn" : "ok",
              },
              {
                key: "dead",
                label: t("admin:runtime.stat.dead"),
                value: format.number(dead),
                icon: "alert",
                tone: dead ? "bad" : "ok",
              },
            ]}
          />
          <AdminSection
            title={t("admin:runtime.processes.title")}
            description={t("admin:runtime.processes.hint")}
            icon="server"
          >
            {alive.length ? (
              <ul className="runtime-processes">
                {alive.map((p) => (
                  <ProcessCard key={p.instance} process={p} />
                ))}
              </ul>
            ) : (
              <AdminEmpty icon="server" title={t("admin:runtime.processes.none")} />
            )}
            {stopped.length ? (
              // a restart leaves the former processes silent: kept apart (a crash shows here), pruned after a day
              <details className="runtime-stopped">
                <summary>{t("admin:runtime.processes.stopped", { count: stopped.length })}</summary>
                <ul className="runtime-processes">
                  {stopped.map((p) => (
                    <ProcessCard key={p.instance} process={p} />
                  ))}
                </ul>
              </details>
            ) : null}
          </AdminSection>
          <AdminGrid>
            <AdminSection title={t("admin:runtime.problems.web")} icon="alert">
              <Problems process="serve" />
            </AdminSection>
            <AdminSection title={t("admin:runtime.problems.worker")} icon="alert">
              <Problems process="worker" />
            </AdminSection>
          </AdminGrid>
          <AdminSection title={t("admin:runtime.queues.title")} icon="layers" flush>
            <AdminTable<Queue>
              label={t("admin:runtime.queues.title")}
              rows={queues}
              rowKey={(q) => q.queue}
              empty={<p className="admin-muted admin-pad">{t("admin:runtime.queues.none")}</p>}
              columns={[
                {
                  key: "queue",
                  header: t("admin:runtime.queues.queue"),
                  primary: true,
                  render: (q) => q.queue,
                },
                {
                  key: "queued",
                  header: t("admin:runtime.queues.queued"),
                  render: (q) => format.number(q.queued),
                },
                {
                  key: "due",
                  header: t("admin:runtime.queues.due"),
                  render: (q) =>
                    q.due
                      ? `${format.number(q.due)} · ${format.relative(-q.oldest_due_seconds)}`
                      : format.number(0),
                },
                {
                  key: "running",
                  header: t("admin:runtime.queues.running"),
                  render: (q) => format.number(q.running),
                },
                {
                  key: "failed",
                  header: t("admin:runtime.queues.failed"),
                  render: (q) =>
                    q.retrying || q.dead ? (
                      <StatusBadge tone={q.dead ? "bad" : "warn"}>
                        {t("admin:runtime.queues.failedValue", { retrying: q.retrying, dead: q.dead })}
                      </StatusBadge>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          </AdminSection>
          <AdminSection title={t("admin:runtime.running.title")} icon="play" flush>
            <AdminTable<JobRow>
              label={t("admin:runtime.running.title")}
              rows={data.jobs.running}
              rowKey={(j) => j.id}
              empty={<p className="admin-muted admin-pad">{t("admin:runtime.running.none")}</p>}
              columns={[
                {
                  key: "kind",
                  header: t("admin:runtime.job.kind"),
                  primary: true,
                  render: (j) => <code>{j.kind}</code>,
                },
                { key: "queue", header: t("admin:runtime.queues.queue"), render: (j) => j.queue },
                { key: "worker", header: t("admin:runtime.job.worker"), render: (j) => j.locked_by ?? "—" },
                {
                  key: "since",
                  header: t("admin:runtime.job.since"),
                  render: (j) => (j.updated_at ? format.relative(since(j.updated_at) ?? 0) : "—"),
                },
              ]}
            />
          </AdminSection>
          <AdminSection
            title={t("admin:runtime.failed.title")}
            description={t(data.full_context ? "admin:runtime.failed.hint" : "admin:runtime.failed.hidden")}
            icon="alert"
            flush
          >
            <AdminTable<JobRow>
              label={t("admin:runtime.failed.title")}
              rows={data.jobs.failed}
              rowKey={(j) => j.id}
              empty={<p className="admin-muted admin-pad">{t("admin:runtime.failed.none")}</p>}
              columns={[
                {
                  key: "kind",
                  header: t("admin:runtime.job.kind"),
                  primary: true,
                  render: (j) => (
                    <span className="services-admin__name">
                      <code>{j.kind}</code>
                      {j.error ? <span className="admin-muted runtime-error">{j.error}</span> : null}
                    </span>
                  ),
                },
                {
                  key: "state",
                  header: t("admin:runtime.job.state"),
                  render: (j) => (
                    <StatusBadge tone={j.status === "dead" ? "bad" : "warn"}>
                      {t(j.status === "dead" ? "admin:runtime.job.dead" : "admin:runtime.job.retrying", {
                        attempts: j.attempts,
                        max: j.max_attempts,
                      })}
                    </StatusBadge>
                  ),
                },
                {
                  key: "when",
                  header: t("admin:runtime.job.when"),
                  render: (j) => (j.updated_at ? format.relative(since(j.updated_at) ?? 0) : "—"),
                },
              ]}
              actions={(j) => <FailedActions job={j} canRetry={data.full_context} />}
            />
          </AdminSection>
          <AdminSection
            title={t("admin:runtime.kinds.title")}
            description={t("admin:runtime.kinds.hint")}
            icon="clock"
            flush
          >
            <AdminTable<KindRow>
              label={t("admin:runtime.kinds.title")}
              rows={data.jobs.kinds}
              rowKey={(k) => k.kind}
              empty={<p className="admin-muted admin-pad">{t("admin:runtime.queues.none")}</p>}
              columns={[
                {
                  key: "kind",
                  header: t("admin:runtime.job.kind"),
                  primary: true,
                  render: (k) => <code>{k.kind}</code>,
                },
                {
                  key: "last",
                  header: t("admin:runtime.kinds.last"),
                  render: (k) => (k.last_success ? format.relative(since(k.last_success) ?? 0) : "—"),
                },
                {
                  key: "next",
                  header: t("admin:runtime.kinds.next"),
                  render: (k) =>
                    k.running
                      ? t("admin:runtime.kinds.running")
                      : k.next_run
                        ? format.relative(since(k.next_run) ?? 0)
                        : "—",
                },
                {
                  key: "failed",
                  header: t("admin:runtime.queues.failed"),
                  render: (k) =>
                    k.retrying || k.dead ? (
                      <StatusBadge tone={k.dead ? "bad" : "warn"}>
                        {t("admin:runtime.queues.failedValue", { retrying: k.retrying, dead: k.dead })}
                      </StatusBadge>
                    ) : (
                      "—"
                    ),
                },
              ]}
            />
          </AdminSection>
        </>
      ) : null}
    </AdminPage>
  );
}
