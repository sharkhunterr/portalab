import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { ReferenceLine } from "recharts";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { AdminSection, AdminTabs, AdminToolbar } from "../../../design-system/admin/AdminKit";
import { type ChartSeries, type Datum, LinesChart, paletteColor } from "../../../design-system/charts/Charts";
import { SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { nameOf } from "./Evolution";
import { FALLBACK_RATE, levelAt } from "./levelMath";

type ClimbData = components["schemas"]["ClimbOut"];
type Member = components["schemas"]["MemberClimbOut"];
type Unit = "level" | "xp";

const AHEAD = 1.15; // the computed progression goes on a little past today: where it leads
const LABELS = 14; // the levels reached named on the chart at most (every one of them is in the tooltip)

export function useClimb() {
  return useQuery({
    queryKey: ["gamification", "admin", "climb"],
    retry: false,
    staleTime: 60_000,
    queryFn: async () => (await api.GET("/api/v1/admin/gamification/climb")).data as ClimbData,
  });
}

/** The computed pace, in XP a day: a typical active member's, and the most active ones'. */
export function paces(data: Pick<ClimbData, "rate_median" | "rate_high">) {
  const typical = data.rate_median > 0 ? data.rate_median : FALLBACK_RATE;
  return { typical, high: data.rate_high > 0 ? data.rate_high : typical * 2 };
}

/** How many whole levels a member is ahead of (or behind) the computed progression, as long after their
 * first XP. */
export function gapOf(member: Pick<Member, "level" | "days">, data: ClimbData): number {
  return member.level - Math.floor(levelAt(paces(data).typical * member.days, data.base, data.exponent));
}

/** One row per day since the first XP: what each member held, and what the computation gives. */
export function climbRows(members: Member[], data: ClimbData, unit: Unit): Datum[] {
  const { typical, high } = paces(data);
  const say = (xp: number) =>
    unit === "xp" ? Math.round(xp) : Math.round(levelAt(xp, data.base, data.exponent) * 100) / 100;
  const last = Math.max(7, ...members.map((m) => m.days));
  const held = members.map(() => 0);
  const next = members.map(() => 0);
  return Array.from({ length: Math.ceil(last * AHEAD) + 1 }, (_, day) => {
    const row: Datum = { day: String(day), typical: say(typical * day), high: say(high * day) };
    members.forEach((member, index) => {
      let at = next[index] ?? 0;
      for (let p = member.points[at]; p && p.day <= day; p = member.points[at]) {
        held[index] = p.xp;
        at += 1;
      }
      next[index] = at;
      if (day <= member.days) row[member.user_id] = say(held[index] ?? 0);
    });
    return row;
  });
}

/** The day each level was reached — the last one of a day that gave several. */
export function levelDays(member: Member, data: Pick<ClimbData, "base" | "exponent">) {
  const out: { day: number; level: number }[] = [];
  let level = 1;
  for (const point of member.points) {
    const now = Math.floor(levelAt(point.xp, data.base, data.exponent) + 1e-9);
    if (now > level) out.push({ day: point.day, level: now });
    level = Math.max(level, now);
  }
  return out;
}

/**
 * Issue 671 — « My progression »'s chart since the start, for the administrators: each member's level (or XP) since
 * their first XP, the levels one reached marked on the way, over the progression computed in « Gains » — so
 * one sees who runs ahead of it, who behind, and whether the setting fits what members really do.
 */
export function Climb() {
  const t = useT();
  const query = useClimb();
  return (
    <AdminSection
      id="board-climb"
      span="full"
      icon="trending"
      title={t("gamification:admin.climb.title")}
      description={t("gamification:admin.climb.hint")}
      actions={
        <Link to="/admin/gamification?tab=gains" className="ds-button ds-button--ghost board-more">
          {t("gamification:admin.climb.tune")}
          <Icon name="chevron-right" size={16} />
        </Link>
      }
    >
      {query.isPending ? <FunctionalState state="loading" /> : null}
      {query.isError ? <FunctionalState state="unavailable" onRetry={() => query.refetch()} /> : null}
      {query.data && !query.data.members.length ? (
        <p className="admin-muted">{t("gamification:admin.climb.none")}</p>
      ) : null}
      {query.data?.members.length ? <ClimbChart data={query.data} /> : null}
    </AdminSection>
  );
}

function ClimbChart({ data }: { data: ClimbData }) {
  const t = useT();
  const format = useFormat();
  const [unit, setUnit] = useState<Unit>("level");
  const [picked, setPicked] = useState("");
  const all = data.members;
  const one = all.find((m) => m.user_id === picked);
  const rows = useMemo(() => climbRows(one ? [one] : all, data, unit), [one, all, data, unit]);
  const series: ChartSeries[] = [
    ...(one ? [one] : all).map((m) => ({
      key: m.user_id,
      label: nameOf(m),
      color: paletteColor(all.indexOf(m)), // the same hue as in the other charts, alone or not
    })),
    {
      key: "typical",
      label: t("gamification:admin.climb.computed"),
      color: "var(--color-text)",
      dashed: true,
    },
    {
      key: "high",
      label: t("gamification:admin.climb.computedHigh"),
      color: "var(--color-text-muted)",
      dashed: true,
    },
  ];
  const ups = one ? levelDays(one, data) : [];
  const every = Math.ceil(ups.length / LABELS);
  // a member's chart tells the date, everyone's the day (they did not begin together)
  const say = (day: string) => {
    if (!one) return t("gamification:admin.climb.day", { day });
    return format.near(new Date(Date.parse(`${one.since}T12:00:00Z`) + Number(day) * 86_400_000));
  };
  const gap = (member: Member) => {
    const levels = gapOf(member, data);
    return levels > 0
      ? { tone: "ahead", text: t("gamification:admin.climb.ahead", { count: levels }) }
      : levels < 0
        ? { tone: "behind", text: t("gamification:admin.climb.behind", { count: -levels }) }
        : { tone: "even", text: t("gamification:admin.climb.even") };
  };
  return (
    <>
      <AdminToolbar>
        <AdminTabs
          label={t("gamification:admin.climb.unit")}
          current={unit}
          onChange={(next) => setUnit(next as Unit)}
          tabs={[
            { key: "level", label: t("gamification:admin.climb.level") },
            { key: "xp", label: "XP" },
          ]}
        />
        <SelectField
          label={t("gamification:admin.overview.member")}
          value={picked}
          onChange={(event) => setPicked(event.target.value)}
        >
          <option value="">{t("gamification:admin.overview.everyone", { count: all.length })}</option>
          {all.map((m) => (
            <option key={m.user_id} value={m.user_id}>
              {nameOf(m)}
            </option>
          ))}
        </SelectField>
      </AdminToolbar>
      <figure className="gam-chart">
        <figcaption>
          {t(unit === "xp" ? "gamification:admin.climb.chartXp" : "gamification:admin.climb.chartLevel")}
        </figcaption>
        <LinesChart
          data={rows}
          x="day"
          height={300}
          legend
          format={(value) => format.number(unit === "xp" ? value : Math.floor(value * 10) / 10)}
          xFormat={say}
          series={series}
        >
          {ups.map((up, index) => (
            <ReferenceLine
              key={up.level}
              x={String(up.day)}
              stroke="var(--rarity-epic)"
              strokeDasharray="4 3"
              strokeOpacity={(ups.length - 1 - index) % every ? 0.25 : 0.8}
              {...((ups.length - 1 - index) % every
                ? {}
                : {
                    label: {
                      value: String(up.level),
                      position: "insideTopRight" as const,
                      fill: "var(--rarity-epic)",
                      fontSize: 11,
                    },
                  })}
            />
          ))}
        </LinesChart>
      </figure>
      <ul className="gam-climb__gaps" aria-label={t("gamification:admin.climb.gaps")}>
        {all.map((m) => {
          const { tone, text } = gap(m);
          return (
            <li key={m.user_id}>
              <button
                type="button"
                className="gam-climb__gap"
                aria-pressed={picked === m.user_id}
                onClick={() => setPicked(picked === m.user_id ? "" : m.user_id)}
              >
                <strong>{nameOf(m)}</strong>
                <span>
                  {t("gamification:level", { level: m.level })} ·{" "}
                  {t("gamification:admin.climb.after", { days: m.days })}
                </span>
                <span data-gap={tone}>{text}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
