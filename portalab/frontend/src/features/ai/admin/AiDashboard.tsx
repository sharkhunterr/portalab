import { useState } from "react";
import { Link } from "react-router";
import {
  AdminEmpty,
  AdminGrid,
  AdminSection,
  AdminStats,
  AdminTable,
  StatusBadge,
} from "../../../design-system/admin/AdminKit";
import { BarsChart } from "../../../design-system/charts/Charts";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { maybe } from "../../automations/labels";
import { useAiDashboard } from "../api";

const PERIODS = [7, 30, 90] as const;

/** The hours, the viewer's own: the server counts them in UTC. */
function localHours(hoursUtc: number[]): number[] {
  const shift = Math.round(-new Date().getTimezoneOffset() / 60);
  return Array.from({ length: 24 }, (_, hour) => hoursUtc[(((hour - shift) % 24) + 24) % 24] ?? 0);
}

/**
 * Issue 176 — the assistant at a glance: how many questions, from how many members, how many answered
 * (with the portal's data or not), the errors, how long an answer takes, what the members thought of the
 * answers; day by day, hour by hour; who asks most, which tools it used (and failed), which models
 * answered — and the answers rated « not as expected », with their question, to improve its instructions.
 */
export function AiDashboard() {
  const t = useT();
  const format = useFormat();
  const [days, setDays] = useState<number>(30);
  const board = useAiDashboard(days);
  if (board.isPending) return <FunctionalState state="loading" />;
  if (board.isError || !board.data)
    return <FunctionalState state="unavailable" onRetry={() => board.refetch()} />;
  const data = board.data;
  const { totals } = data;
  const share = (part: number, whole: number) => (whole ? format.percent(part / whole) : "—");
  const seconds = (ms: number | null) =>
    ms === null ? "—" : t("ai:board.seconds", { s: format.number(Math.round(ms / 100) / 10) });
  const rated = totals.rated_up + totals.rated_down;
  const dayLabel = (value: string) => {
    const { day, month } = format.dayMonth(value);
    return `${day} ${month}`;
  };
  const series = data.per_day.map((day) => ({
    // « 16 déc. »: short enough for every day of the period to keep its label
    day: dayLabel(`${day.day}T12:00:00Z`),
    questions: day.questions - day.errors > 0 ? day.questions - day.errors : 0,
    errors: day.errors,
    members: day.members,
  }));
  // issue 647: a real chart (one baseline, a scale, each hour's count) — the hand-made strip raised the
  // labelled hours' bars and drew them shorter
  const hours = localHours(data.hours_utc).map((count, hour) => ({
    hour: t("ai:board.hourTick", { hour }),
    questions: count,
  }));
  const toolLabel = (name: string) => maybe(t, `ai:tool.${name}.label`, name);
  // issue 647: the slowest first — what makes an answer wait
  const timed = data.tools
    .filter((row) => row.median_ms != null)
    .sort((a, b) => (b.median_ms ?? 0) - (a.median_ms ?? 0))
    .map((row) => ({
      tool: toolLabel(row.name),
      median: (row.median_ms ?? 0) / 1000,
      p90: (row.p90_ms ?? row.median_ms ?? 0) / 1000,
    }));
  const inSeconds = (value: number) =>
    value > 0 && value < 0.1
      ? t("ai:board.underTenth")
      : t("ai:board.seconds", { s: format.number(Math.round(value * 10) / 10) });
  // the longest tool name sets the room for the names (a phone keeps most of the width for the bars)
  const nameRoom = Math.min(
    180,
    Math.max(96, 7 * Math.max(0, ...data.tools.map((row) => toolLabel(row.name).length))),
  );
  return (
    <div className="ds-stack">
      <fieldset className="ds-subnav ai-board__period">
        <legend className="visually-hidden">{t("ai:board.period")}</legend>
        {PERIODS.map((value) => (
          <button key={value} type="button" aria-pressed={days === value} onClick={() => setDays(value)}>
            {t("ai:board.days", { count: value })}
          </button>
        ))}
      </fieldset>
      <AdminStats
        label={t("ai:board.figures")}
        stats={[
          {
            key: "questions",
            icon: "message",
            label: t("ai:board.questions"),
            value: format.number(totals.questions),
            hint: t("ai:board.members", { count: totals.members }),
          },
          {
            key: "answered",
            icon: "check",
            tone: totals.errors ? "warn" : "ok",
            label: t("ai:board.answered"),
            value: share(totals.answered, totals.questions),
            hint: t("ai:board.errors", { count: totals.errors + totals.unanswered }),
          },
          {
            key: "sourced",
            icon: "database",
            label: t("ai:board.sourced"),
            value: share(totals.sourced, totals.answered),
            hint: t("ai:board.nudged", { count: totals.nudged }),
          },
          {
            key: "latency",
            icon: "clock",
            label: t("ai:board.latency"),
            value: seconds(totals.latency_median_ms),
            hint: t("ai:board.latencyP90", { s: seconds(totals.latency_p90_ms) }),
          },
          {
            key: "verdicts",
            icon: "thumbs-up",
            tone: rated && totals.rated_down > totals.rated_up ? "bad" : rated ? "ok" : "neutral",
            label: t("ai:board.verdicts"),
            value: rated ? share(totals.rated_up, rated) : "—",
            hint: t("ai:board.verdictsHint", { up: totals.rated_up, down: totals.rated_down }),
          },
          {
            key: "tokens",
            icon: "activity",
            label: t("ai:board.perAnswer"),
            value: totals.tokens_per_answer === null ? "—" : format.compact(totals.tokens_per_answer),
          },
        ]}
      />
      <AdminGrid>
        <AdminSection title={t("ai:board.perDay")} icon="chart" span="full">
          {series.length ? (
            <div className="ai-board__chart">
              <BarsChart
                data={series}
                x="day"
                stacked
                height={220}
                format={(value) => format.number(value)}
                series={[
                  { key: "questions", label: t("ai:board.chart.answered"), color: "var(--color-accent)" },
                  { key: "errors", label: t("ai:board.chart.errors"), color: "var(--state-error-fg)" },
                ]}
              />
            </div>
          ) : (
            <AdminEmpty icon="message" title={t("ai:board.none")} />
          )}
        </AdminSection>
        <AdminSection title={t("ai:board.hours")} icon="clock" description={t("ai:board.hoursHint")}>
          <div className="ai-board__chart">
            <BarsChart
              data={hours}
              x="hour"
              height={180}
              legend={false}
              format={(value) => format.number(value)}
              series={[{ key: "questions", label: t("ai:board.questions"), color: "var(--color-accent)" }]}
            />
          </div>
        </AdminSection>
        <AdminSection title={t("ai:board.who")} icon="users" flush>
          <AdminTable
            label={t("ai:board.who")}
            rows={data.members}
            rowKey={(row) => row.user_id}
            empty={<AdminEmpty icon="users" title={t("ai:board.none")} />}
            columns={[
              {
                key: "name",
                header: t("ai:board.member"),
                primary: true,
                render: (row) => (
                  <Link to={`/community/members/${row.user_id}`}>{row.name ?? t("ai:board.someone")}</Link>
                ),
              },
              {
                key: "questions",
                header: t("ai:board.questions"),
                align: "end",
                render: (row) => format.number(row.questions),
              },
              { key: "last", header: t("ai:board.last"), render: (row) => format.dateTime(row.last_at) },
            ]}
          />
        </AdminSection>
        <AdminSection
          title={t("ai:board.tools")}
          icon="wrench"
          description={t("ai:board.toolsHint")}
          span="full"
          flush
        >
          {data.tools.length ? (
            // issue 647: every tool called (« Une envie ? » too), its failures stacked at the end of its bar;
            // the table below says the same in figures
            <div className="ai-board__chart ai-board__tools">
              <BarsChart
                data={data.tools.map((row) => ({
                  tool: toolLabel(row.name),
                  ok: row.calls - row.failed,
                  failed: row.failed,
                }))}
                x="tool"
                horizontal
                categoryWidth={nameRoom}
                stacked
                height={48 + 36 * data.tools.length}
                format={(value) => format.number(value)}
                series={[
                  { key: "ok", label: t("ai:board.chart.calls"), color: "var(--color-accent)" },
                  { key: "failed", label: t("ai:board.failed"), color: "var(--state-error-fg)" },
                ]}
              />
            </div>
          ) : null}
          <AdminTable
            label={t("ai:board.tools")}
            rows={data.tools}
            rowKey={(row) => row.name}
            empty={<AdminEmpty icon="wrench" title={t("ai:board.noTools")} />}
            columns={[
              {
                key: "name",
                header: t("ai:board.tool"),
                primary: true,
                render: (row) => toolLabel(row.name),
              },
              {
                key: "calls",
                header: t("ai:board.calls"),
                align: "end",
                render: (row) => format.number(row.calls),
              },
              {
                key: "median",
                header: t("ai:board.chart.median"),
                align: "end",
                render: (row) => (row.median_ms == null ? "—" : inSeconds(row.median_ms / 1000)),
              },
              {
                key: "failed",
                header: t("ai:board.failed"),
                align: "end",
                render: (row) =>
                  row.failed ? (
                    <StatusBadge tone="warn">{format.number(row.failed)}</StatusBadge>
                  ) : (
                    format.number(0)
                  ),
              },
            ]}
          />
        </AdminSection>
        <AdminSection
          title={t("ai:board.toolTimes")}
          icon="clock"
          description={t("ai:board.toolTimesHint")}
          span="full"
        >
          {timed.length ? (
            <div className="ai-board__chart">
              <BarsChart
                data={timed}
                x="tool"
                horizontal
                categoryWidth={nameRoom}
                height={48 + 44 * timed.length}
                format={inSeconds}
                series={[
                  { key: "median", label: t("ai:board.chart.median"), color: "var(--color-accent)" },
                  { key: "p90", label: t("ai:board.chart.p90") },
                ]}
              />
            </div>
          ) : (
            <AdminEmpty icon="clock" title={t("ai:board.noToolTimes")} />
          )}
        </AdminSection>
        <AdminSection title={t("ai:board.models")} icon="brain" flush>
          <AdminTable
            label={t("ai:board.models")}
            rows={[
              ...data.models.map((m) => ({
                key: `m:${m.model}`,
                label: m.model,
                count: m.answers,
                bad: false,
              })),
              ...data.errors.map((e) => ({
                key: `e:${e.code}`,
                label: maybe(t, `ai:board.error.${e.code}`, e.code),
                count: e.count,
                bad: true,
              })),
            ]}
            rowKey={(row) => row.key}
            empty={<AdminEmpty icon="brain" title={t("ai:board.none")} />}
            columns={[
              {
                key: "label",
                header: t("ai:board.modelOrError"),
                primary: true,
                render: (row) => (row.bad ? <StatusBadge tone="bad">{row.label}</StatusBadge> : row.label),
              },
              {
                key: "count",
                header: t("ai:board.answers"),
                align: "end",
                render: (row) => format.number(row.count),
              },
            ]}
          />
        </AdminSection>
        <AdminSection
          title={t("ai:board.ratedDown")}
          icon="thumbs-down"
          span="full"
          description={t("ai:board.ratedDownHint")}
        >
          {data.rated_down.length ? (
            <ol className="ai-board__rated">
              {data.rated_down.map((item) => (
                <li key={item.message_id} className="ai-board__case">
                  <header>
                    <span>{item.member ?? t("ai:board.someone")}</span>
                    <span>{format.dateTime(item.at)}</span>
                    {item.tools.length ? <span>{item.tools.map(toolLabel).join(" · ")}</span> : null}
                    {item.error ? <StatusBadge tone="bad">{item.error}</StatusBadge> : null}
                  </header>
                  <p className="ai-board__question">{item.question || "—"}</p>
                  <p className="ai-board__answer">{item.answer}</p>
                  {item.comment ? <p className="ai-board__comment">{item.comment}</p> : null}
                </li>
              ))}
            </ol>
          ) : (
            <AdminEmpty icon="thumbs-up" title={t("ai:board.noRatedDown")} />
          )}
        </AdminSection>
      </AdminGrid>
    </div>
  );
}
