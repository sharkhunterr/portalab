import { useId, useState } from "react";
import { Link } from "react-router";
import { AdminTabs } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import {
  useAlertsOf,
  useEveryoneMap,
  useSettle,
  useWatch,
  type WatchItem,
} from "../../media/connections/api";
import { PlacesMap } from "../../media/connections/PlacesMap";
import { ActOn } from "../measures/ActOn";
import { usePlaying } from "./api";
import { StopPlay } from "./Playing";
import { Actions, Block, MessageMember, More, Quick, useAgo, useNotice } from "./parts";
import "../../media/connections/connections.css";

const SIGNS: Record<WatchItem["kind"], string> = {
  rule: "shield",
  device: "smartphone",
};
// the conditions of Tracearr's rules that have their words here; another one is told by its own name
const FIELDS = new Set([
  "concurrent_streams",
  "active_session_distance_km",
  "travel_speed_kmh",
  "unique_ips_in_window",
  "unique_devices_in_window",
  "inactive_days",
  "trust_score",
  "country",
  "is_transcoding",
  "current_pause_minutes",
  "total_pause_minutes",
]);

/** What happened, in one sentence, and the evidence under it. */
export function useWatchWords() {
  const t = useT();
  const say = (key: string, values?: Record<string, string | number>) =>
    t(`admin:board.watch.${key}`, values);
  const headline = (item: WatchItem) => {
    if (item.kind === "rule") return item.rule ?? "Tracearr";
    return say("device", { device: item.device ?? "?" });
  };
  const told = (facts: NonNullable<WatchItem["facts"]>) =>
    facts.map((fact) => {
      const actual = fact.actual ?? "?";
      const words = FIELDS.has(fact.field)
        ? say(`fact.${fact.field}`, { actual })
        : `${fact.field.replaceAll("_", " ")} : ${actual}`;
      return fact.threshold && fact.field !== "country" && fact.field !== "is_transcoding"
        ? `${words} (${say("limit", { value: fact.threshold })})`
        : words;
    });
  const evidence = (item: WatchItem): string[] => {
    return [
      item.kind === "rule" && (item.count ?? 1) > 1 ? say("times", { count: item.count ?? 0 }) : "",
      ...told(item.facts ?? []),
      item.kind === "device" && item.places?.[0] ? item.places[0] : "",
      item.title ?? "",
      item.server ?? "",
    ].filter(Boolean);
  };
  return { headline, evidence, told };
}

/** One thing to look at: what, who, when, and what to do about it. */
export function WatchLine({ item, named = true }: { item: WatchItem; named?: boolean }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const settle = useSettle();
  const decides = useHasPermission("users.manage"); // issue 684: warn, restrict, ban
  const { headline, evidence } = useWatchWords();
  const playing = usePlaying().data?.find(
    (row) => item.user_id && row.user_id === item.user_id && row.stoppable,
  );
  const who = item.member ?? item.account ?? t("admin:board.unlinked");
  const what = headline(item);
  const [open, setOpen] = useState(false);
  const each = useId();
  return (
    <li data-severity={item.severity}>
      <span className="watch__sign" aria-hidden="true">
        <Icon name={SIGNS[item.kind]} size={18} />
      </span>
      <div className="watch__text">
        <strong>{what}</strong>
        <span>
          {named ? (
            <>
              {item.user_id ? <Link to={`/admin/members/${item.user_id}?tab=vigilance`}>{who}</Link> : who}
              {" · "}
            </>
          ) : null}
          {[ago(item.at), ...evidence(item)].join(" · ")}
        </span>
      </div>
      <Actions>
        {playing ? <StopPlay row={playing} /> : null}
        {item.user_id && item.member ? <MessageMember id={item.user_id} name={item.member} /> : null}
        {item.user_id && item.member && decides ? (
          <ActOn
            userId={item.user_id}
            name={item.member}
            rule={item.kind === "rule" ? (item.rule ?? "") : ""}
            onDone={tell}
          >
            {(open) => (
              <Quick icon="lock" label={t("admin:measures.act")} of={item.member ?? ""} onClick={open} />
            )}
          </ActOn>
        ) : null}
        <Quick
          icon="check"
          label={t("admin:board.watch.settle")}
          of={`${what}, ${who}`}
          disabled={settle.isPending}
          onClick={() =>
            settle.mutate(item.key, {
              onSuccess: () =>
                tell({ text: t(`admin:board.watch.settled${item.kind === "rule" ? "Week" : ""}`) }),
              onError: () => tell({ text: t("admin:board.watch.failed"), bad: true }),
            })
          }
        />
        {item.kind === "rule" ? (
          <Button
            variant="ghost"
            size="icon"
            aria-expanded={open}
            aria-controls={open ? each : undefined}
            onClick={() => setOpen(!open)}
          >
            <Icon name={open ? "chevron-up" : "chevron-down"} size={16} />
            <span className="visually-hidden">
              {t("admin:board.watch.each")}: {what}, {who}
            </span>
          </Button>
        ) : null}
      </Actions>
      {open ? <EachAlert id={each} group={item.key} /> : null}
    </li>
  );
}

const SHOWN = 20;

/** Every time the rule was broken: when, on what, by how much. */
function EachAlert({ id, group }: { id: string; group: string }) {
  const t = useT();
  const format = useFormat();
  const query = useAlertsOf(group);
  const { told } = useWatchWords();
  const [all, setAll] = useState(false);
  const alerts = query.data ?? [];
  return (
    <div className="watch__each" id={id}>
      {query.isPending ? <FunctionalState state="loading" /> : null}
      {query.isError ? <FunctionalState state="unavailable" onRetry={() => query.refetch()} /> : null}
      <ol>
        {(all ? alerts : alerts.slice(0, SHOWN)).map((alert, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two alerts may share their moment
          <li key={`${alert.at}-${index}`}>
            <time dateTime={alert.at}>{format.dateTime(alert.at)}</time>
            <span>{[...told(alert.facts), alert.title].filter(Boolean).join(" · ")}</span>
          </li>
        ))}
      </ol>
      {alerts.length > SHOWN && !all ? (
        <Button variant="ghost" onClick={() => setAll(true)}>
          {t("admin:board.watch.all", { count: alerts.length })}
        </Button>
      ) : null}
    </div>
  );
}

const SHORT = 4; // the rest on its own tab

/** Issue 682 — what deserves a look: Tracearr's alerts, the devices members do not know. Not there without
 * Tracearr: the portal watches over nobody by itself. */
export function WatchBlock() {
  const t = useT();
  const query = useWatch();
  if (!query.data?.tools.length) return null;
  const silent = (query.data?.tools ?? []).filter((tool) => !tool.answers);
  return (
    <>
      <Block
        id="watch"
        span="full"
        title={t("admin:board.watch.title")}
        icon="shield"
        description={t("admin:board.watch.hint")}
        actions={<More to="/admin/board?tab=watch" label={t("admin:board.watch.more")} />}
        query={query}
        empty={{
          text: t("admin:board.watch.none"),
          when: (data) => !data.items.length && !silent.length,
        }}
      >
        {(data) => (
          <>
            {silent.map((tool) => (
              <p key={tool.name} className="watch__down">
                <Icon name="warning" size={16} />
                {t("admin:board.watch.silent", { name: tool.name })}
              </p>
            ))}
            <ul className="watch board__flush">
              {data.items.slice(0, SHORT).map((item) => (
                <WatchLine key={item.key} item={item} />
              ))}
            </ul>
          </>
        )}
      </Block>
    </>
  );
}

const PERIODS = ["7d", "30d", "90d"] as const;

/** Where everyone watches from, and who. */
export function MapBlock() {
  const t = useT();
  const [period, setPeriod] = useState<string>("30d");
  const query = useEveryoneMap(period);
  return (
    <Block
      id="map"
      span="full"
      title={t("admin:board.map.title")}
      icon="globe"
      description={t("media:connections.map.hint")}
      query={query}
      empty={{
        text: t("media:connections.map.none"),
        when: (data) => !data.places.length && !data.home && !data.portal,
      }}
      actions={
        <AdminTabs
          label={t("media:insights.period")}
          current={period}
          onChange={setPeriod}
          tabs={PERIODS.map((key) => ({ key, label: t(`media:center.stats.period.${key}`) }))}
        />
      }
    >
      {(data) => (
        <div className="board-pad">
          <PlacesMap data={data} label={t("admin:board.map.title")} />
        </div>
      )}
    </Block>
  );
}
