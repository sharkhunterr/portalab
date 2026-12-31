import { useQuery } from "@tanstack/react-query";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import type { LeavingEntry } from "./Leaving";
import "./leavingWhy.css";

type Value = string | number | boolean | string[] | null;
export interface Condition {
  field: string;
  test: string;
  joined: string | null;
  /** the cleanup tool's own words, for what the portal has none for */
  label: string | null;
  value: Value;
  days: number | null;
  against: string | null;
  actual: Value;
  met: boolean | null;
}
export interface Reason {
  kind: string;
  title: string;
  rule: string;
  manual: boolean;
  unread: boolean;
  checked: boolean;
  matches: boolean | null;
  groups: { joined: string | null; conditions: Condition[] }[];
  ways: { kind: string; days: number | null }[];
  watching: "enough" | "maybe" | "no" | null;
}

/** Issue 677: why a title is on the deletion list — its rule's conditions — and what takes it off. */
export function useLeavingWhy(objectId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["media", "leaving", objectId, "why"],
    enabled: enabled && Boolean(objectId),
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/media/{object_id}/leaving/why", {
        params: { path: { object_id: objectId } },
      });
      const reasons = (data as { reasons?: Reason[] } | undefined)?.reasons;
      return Array.isArray(reasons) ? reasons : [];
    },
  });
}

const PEOPLE = ["watched_by", "finished_by", "requested_by", "watchlisted_by", "favorited_by"];
const DATED = { added: "since", released: "on", requested_at: "on", last_viewed: "on" } as const;
const BEFORE: Record<string, string> = {
  added: "added_before",
  last_viewed: "last_viewed_before",
  released: "released_before",
  requested_at: "requested_before",
};

/** « equals yes », « is not no »: whether the condition wants a yes — null when it is no yes/no question. */
function wantsYes({ test, value }: Condition): boolean | null {
  if (typeof value !== "boolean" || (test !== "equals" && test !== "not_equals")) return null;
  return value === (test === "equals");
}

/** « Never »: no view, nobody. */
function none({ test, value }: Condition): boolean {
  return (
    test === "not_exists" ||
    ((test === "equals" || test === "count_equals") && value === 0) ||
    ((test === "smaller" || test === "count_smaller") && value === 1)
  );
}

/** A condition as a sentence: the frequent ones in plain words, the others as « what: how much ». */
export function useConditionWords(): (condition: Condition) => { text: string; now: string | null } {
  const t = useT();
  const format = useFormat();
  const said = (key: string, values?: Record<string, string | number>) =>
    t(`media:leaving.said.${key}`, values);
  const plain = (value: Value): string => {
    if (typeof value === "number") return format.number(Math.round(value * 10) / 10);
    if (Array.isArray(value)) return value.join(", ");
    if (typeof value === "string") return /^\d{4}-\d\d-\d\dT/.test(value) ? format.date(value) : value;
    return "";
  };
  return (condition) => {
    const { field, test, value, days, against, actual, label } = condition;
    const yes = wantsYes(condition);
    const now =
      typeof actual === "string" && field in DATED
        ? said(DATED[field as keyof typeof DATED], { date: plain(actual) })
        : actual !== null && typeof actual !== "boolean" && plain(actual) && actual !== value
          ? said("actual", { value: plain(actual) })
          : null;
    if (field === "requested" && yes !== null)
      return { text: said(yes ? "requested" : "not_requested"), now };
    if (field === "watched" && yes !== null) return { text: said(yes ? "watched" : "unwatched"), now };
    if (field === "watchlisted" && yes !== null)
      return { text: said(yes ? "watchlisted" : "not_watchlisted"), now };
    if (field === "watchlisted_by" && none(condition)) return { text: said("not_watchlisted"), now };
    if (["views", "watched_by", "last_viewed"].includes(field) && none(condition))
      return { text: said("unwatched"), now: null };
    if (field === "watched_by" && (test === "contains" || test === "not_contains")) {
      const who = against === "requested_by" ? "requester" : "some";
      return { text: said(`${test === "contains" ? "seen" : "unseen"}_by_${who}`), now };
    }
    if (field === "requested_by" && !test.startsWith("not_") && test !== "exists")
      return { text: said("requested_by_some"), now };
    if (days !== null && test === "before" && BEFORE[field])
      return { text: said(BEFORE[field], { days }), now };
    const name = label ?? t(`media:leaving.field.${field}`);
    if (PEOPLE.includes(field)) return { text: said("people", { field: name }), now: null };
    if (days !== null && ["before", "after", "in_last", "in_next"].includes(test))
      return { text: said("plain", { field: name, test: t(`media:leaving.days.${test}`, { days }) }), now };
    if (yes !== null) return { text: said("plain", { field: name, test: said(yes ? "yes" : "no") }), now };
    if (value === null && test !== "exists" && test !== "not_exists") return { text: name, now };
    return {
      text: said("plain", { field: name, test: t(`media:leaving.test.${test}`, { value: plain(value) }) }),
      now,
    };
  };
}

/** The rule and its conditions, then what takes the title off the list (watching it when that is enough, or
 * plainly that it is not): the buttons that do it are the notice's own. */
export function LeavingWhy({ objectId, entries }: { objectId: string; entries: LeavingEntry[] }) {
  const t = useT();
  const words = useConditionWords();
  const query = useLeavingWhy(objectId, true);
  const names = [...new Set(entries.map((entry) => entry.collection).filter(Boolean))];
  if (query.isPending)
    return (
      <div className="leaving-why" aria-busy="true">
        {names.map((name) => (
          <h3 key={name}>{t("media:leaving.why.rule", { name })}</h3>
        ))}
        <p className="leaving-why__quiet">{t("media:leaving.why.loading")}</p>
      </div>
    );
  const reasons = query.data ?? [];
  const same = reasons.length > 1 && new Set(reasons.map((r) => r.rule)).size === 1;
  return (
    <div className="leaving-why">
      {(same ? reasons.slice(0, 1) : reasons).map((reason) => (
        <section key={`${reason.rule}${reason.title}`}>
          <h3>
            {reasons.length > 1 && !same
              ? t("media:leaving.why.season", { title: reason.title, name: reason.rule })
              : t("media:leaving.why.rule", { name: reason.rule })}
          </h3>
          {reason.manual ? (
            <p>{t("media:leaving.why.manual")}</p>
          ) : !reason.groups.length ? (
            <p className="leaving-why__quiet">{t("media:leaving.why.unknown")}</p>
          ) : reason.matches === false ? (
            <p>{t("media:leaving.why.gone")}</p>
          ) : (
            reason.groups.map((group, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a rule's groups have no identity of their own
              <div key={index} className="leaving-why__group">
                <p>
                  {t(
                    index && group.joined === "or"
                      ? `media:leaving.why.${reason.checked ? "orTrue" : "or"}`
                      : `media:leaving.why.${reason.checked ? "all" : "criteria"}`,
                  )}
                </p>
                <ul>
                  {group.conditions.map((condition, at) => {
                    const { text, now } = words(condition);
                    return (
                      // biome-ignore lint/suspicious/noArrayIndexKey: nor have its conditions
                      <li key={at} data-met={condition.met ?? undefined}>
                        <Icon name={condition.met ? "check" : "chevron-right"} size={14} />
                        <span>
                          {at && condition.joined === "or" ? `${t("media:leaving.why.or")} ` : ""}
                          {text}
                          {now ? <small> · {now}</small> : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
          {reason.unread && !reason.checked && !reason.manual ? (
            <p className="leaving-why__quiet">{t("media:leaving.why.unread")}</p>
          ) : null}
        </section>
      ))}
      <section>
        <h3>{t("media:leaving.keep.title")}</h3>
        <ul>
          {(reasons[0]?.ways ?? []).map((way) => (
            <li key={way.kind} data-met="true">
              <Icon name={way.kind === "watchlist" ? "bookmark" : "play"} size={14} />
              <span>
                {way.kind === "watch" && way.days
                  ? t("media:leaving.keep.watch_days", { days: way.days })
                  : t(`media:leaving.keep.${way.kind}`)}
              </span>
            </li>
          ))}
          {reasons[0]?.watching === "no" || reasons[0]?.watching === "maybe" ? (
            <li>
              <Icon name="info" size={14} />
              <span>{t(`media:leaving.keep.${reasons[0].watching}`)}</span>
            </li>
          ) : null}
          <li>
            <Icon name="shield" size={14} />
            <span>{t("media:leaving.keep.rescue")}</span>
          </li>
        </ul>
      </section>
    </div>
  );
}
