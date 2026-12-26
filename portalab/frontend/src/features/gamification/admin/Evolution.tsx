import { useId, useState } from "react";
import { AdminSection, AdminTabs, AdminToolbar } from "../../../design-system/admin/AdminKit";
import { BarsChart, LinesChart, paletteColor } from "../../../design-system/charts/Charts";
import { Button } from "../../../design-system/components/Button";
import { SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import type { LedgerValue } from "../api";
import { SOURCES } from "../progression/GainSources";
import { LEDGER_VALUES, useMembersProgress } from "./tuning";

const PERIODS = [7, 30, 90, 365];

function shortDay(day: string): string {
  return day.slice(5);
}

/** Members who gained over the period, the most first (issue 608: not their all-time balance's order). */
export function byGains<T extends { gained: number }>(members: readonly T[]): T[] {
  return members.filter((m) => m.gained > 0).sort((a, b) => b.gained - a.gained);
}

export const nameOf = (m: { name?: string | null; user_id: string }) => m.name ?? m.user_id.slice(0, 8);

/** What the charts show: the currency, the period, every member or one of them. */
export function useEvolution() {
  const [value, setValue] = useState<LedgerValue>("xp");
  const [days, setDays] = useState(30);
  const [member, setMember] = useState(""); // issue 104: every member, or one of them
  return { value, setValue, days, setDays, member, setMember };
}
export type EvolutionChoice = ReturnType<typeof useEvolution>;

/** The members' gains, told by day, by kind and by member. */
export function useEvolutionData({
  value,
  days,
  member,
}: Pick<EvolutionChoice, "value" | "days" | "member">) {
  const t = useT();
  const everyone = useMembersProgress(value, days);
  const all = everyone.data?.members ?? [];
  const shown = member ? all.filter((m) => m.user_id === member) : all;
  const label = (source: string) => t(`gamification:sources.${source}`);
  // what made them gain, by kind (the members' own « where my XP comes from »), in all and day by day
  const bySource = new Map<string, number>();
  const byDay = new Map<string, Record<string, number>>();
  for (const m of shown) {
    for (const s of m.sources) bySource.set(s.source, (bySource.get(s.source) ?? 0) + s.amount);
    for (const d of m.days) {
      const row = byDay.get(d.day) ?? {};
      for (const [source, amount] of Object.entries(d.amounts)) row[source] = (row[source] ?? 0) + amount;
      byDay.set(d.day, row);
    }
  }
  const sources = [...bySource.entries()]
    .filter(([, amount]) => amount > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([source, amount]) => ({ source, amount }));
  const keys = sources.map((s) => s.source);
  const total = sources.reduce((sum, s) => sum + s.amount, 0);
  const days_ = [...byDay.keys()].sort();
  const daily = days_.map((day) => ({ day: shortDay(day), ...byDay.get(day) }));
  // one row per day, one column per member shown (their running balance)
  const allDays = [...new Set(shown.flatMap((m) => m.points.map((p) => p.day)))].sort();
  const running = allDays.map((day) => {
    const row: Record<string, string | number> = { day: shortDay(day) };
    for (const m of shown) {
      const last = m.points.filter((p) => p.day <= day).at(-1);
      if (last) row[m.user_id] = last.total;
    }
    return row;
  });
  // every member side by side, their gains stacked by kind — ranked by what they gained over the period (the
  // list comes ranked by all-time balance, which would put a long-time member above a better month)
  const perMember = byGains(all).map((m) => ({
    name: nameOf(m),
    ...Object.fromEntries(m.sources.map((s) => [s.source, s.amount])),
  }));
  const memberKeys = [...new Set(all.flatMap((m) => m.sources.map((s) => s.source)))];
  const unit = t(`gamification:value.${value}`);
  return {
    everyone,
    all,
    shown,
    label,
    byDay,
    sources,
    keys,
    total,
    days_,
    daily,
    running,
    perMember,
    memberKeys,
    unit,
  };
}
export type EvolutionData = ReturnType<typeof useEvolutionData>;

/**
 * How the members progress (issue 104): what made them gain day by day, stacked by kind; each one's running
 * balance; every member side by side. Shared by the gamification overview and the administrators' dashboard
 * (issue 671), so that both always tell the same.
 */
export function Evolution({ choice, data }: { choice: EvolutionChoice; data: EvolutionData }) {
  const t = useT();
  const format = useFormat();
  const tableId = useId();
  const [table, setTable] = useState(false);
  const { value, setValue, days, setDays, member, setMember } = choice;
  const { everyone, all, shown, label, byDay, keys, days_, daily, running, perMember, memberKeys, unit } =
    data;
  return (
    <AdminSection
      span="full"
      icon="chart"
      title={t("gamification:admin.overview.title")}
      description={t("gamification:admin.overview.hint")}
      actions={
        <Button
          variant="ghost"
          onClick={() => setTable(!table)}
          aria-expanded={table}
          aria-controls={tableId}
        >
          <Icon name="list" size={16} />
          {table ? t("gamification:admin.overview.hideTable") : t("gamification:admin.overview.showTable")}
        </Button>
      }
    >
      <AdminToolbar>
        <AdminTabs
          label={t("gamification:admin.grant.value")}
          current={value}
          onChange={(next) => setValue(next as LedgerValue)}
          tabs={LEDGER_VALUES.map((v) => ({ key: v, label: t(`gamification:value.${v}`) }))}
        />
        <AdminTabs
          label={t("gamification:admin.overview.period")}
          current={String(days)}
          onChange={(next) => setDays(Number(next))}
          tabs={PERIODS.map((p) => ({
            key: String(p),
            label: t("gamification:admin.overview.days", { days: p }),
          }))}
        />
        <SelectField
          label={t("gamification:admin.overview.member")}
          value={member}
          onChange={(e) => setMember(e.target.value)}
        >
          <option value="">{t("gamification:admin.overview.everyone", { count: all.length })}</option>
          {all.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {nameOf(m)}
            </option>
          ))}
        </SelectField>
      </AdminToolbar>
      {everyone.isPending ? <FunctionalState state="loading" /> : null}
      {everyone.isError ? <FunctionalState state="unavailable" onRetry={() => everyone.refetch()} /> : null}
      {everyone.data && !daily.length ? (
        <p className="admin-muted">{t("gamification:admin.overview.empty")}</p>
      ) : null}
      {daily.length ? (
        <div className="gam-charts">
          <figure className="gam-chart">
            <figcaption>{t("gamification:admin.overview.daily", { unit })}</figcaption>
            <div>
              <BarsChart
                data={daily}
                x="day"
                stacked
                height={260}
                legend
                format={format.number}
                series={keys.map((key) => ({ key, label: label(key), color: SOURCES[key]?.color }))}
              />
            </div>
          </figure>
          <figure className="gam-chart">
            <figcaption>
              {member
                ? t("gamification:admin.overview.runningOne", {
                    unit,
                    name: nameOf(shown[0] ?? { user_id: member }),
                  })
                : t("gamification:admin.overview.runningAll", { unit })}
            </figcaption>
            <div>
              <LinesChart
                data={running}
                x="day"
                height={260}
                legend
                format={format.number}
                series={shown.map((m) => ({
                  key: m.user_id,
                  label: nameOf(m),
                  color: paletteColor(all.indexOf(m)), // issue 125: one hue (then shade) per member
                }))}
              />
            </div>
          </figure>
          {!member && perMember.length ? (
            <figure className="gam-chart gam-chart--wide">
              <figcaption>{t("gamification:admin.overview.perMember", { unit })}</figcaption>
              <div>
                <BarsChart
                  data={perMember}
                  x="name"
                  stacked
                  horizontal
                  legend
                  height={Math.max(160, perMember.length * 36 + 60)}
                  format={format.number}
                  series={memberKeys.map((key) => ({ key, label: label(key), color: SOURCES[key]?.color }))}
                />
              </div>
            </figure>
          ) : null}
        </div>
      ) : null}
      {everyone.data && table ? (
        <table id={tableId} className="admin-table" aria-label={t("gamification:admin.overview.title")}>
          <thead>
            <tr>
              <th scope="col">{t("gamification:admin.overview.day")}</th>
              {keys.map((key) => (
                <th key={key} scope="col" data-align="end">
                  {label(key)}
                </th>
              ))}
              <th scope="col" data-align="end">
                {unit}
              </th>
            </tr>
          </thead>
          <tbody>
            {days_.map((day) => {
              const row = byDay.get(day) ?? {};
              return (
                <tr key={day}>
                  <td>{format.date(`${day}T12:00:00Z`, "medium")}</td>
                  {keys.map((key) => (
                    <td key={key} data-align="end">
                      {format.number(row[key] ?? 0)}
                    </td>
                  ))}
                  <td data-align="end">{format.number(Object.values(row).reduce((sum, n) => sum + n, 0))}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
    </AdminSection>
  );
}
