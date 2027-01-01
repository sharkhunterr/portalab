import { useState } from "react";
import { Link } from "react-router";
import { AdminTabs } from "../../../design-system/admin/AdminKit";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useEveryoneMap, useSettle, useWatch, type WatchItem } from "../../media/connections/api";
import { PlacesMap } from "../../media/connections/PlacesMap";
import { useMeasures } from "../../media/insights/api";
import { usePlaying } from "./api";
import { StopPlay } from "./Playing";
import { Actions, Block, MessageMember, Quick, useAgo, useNotice } from "./parts";
import "../../media/connections/connections.css";

const SIGNS: Record<WatchItem["kind"], string> = {
  rule: "shield",
  device: "smartphone",
  far: "map-pin",
  crowd: "tv",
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
  const measures = useMeasures();
  const say = (key: string, values?: Record<string, string | number>) =>
    t(`admin:board.watch.${key}`, values);
  const headline = (item: WatchItem) => {
    if (item.kind === "rule") return item.rule ?? "Tracearr";
    if (item.kind === "device") return say("device", { device: item.device ?? "?" });
    if (item.kind === "crowd") return say("crowd", { count: item.count ?? 0 });
    return say("far", { from: item.places?.[0] ?? "?", to: item.places?.[1] ?? "?" });
  };
  const evidence = (item: WatchItem): string[] => {
    const facts = (item.facts ?? []).map((fact) => {
      const actual = fact.actual ?? "?";
      const words = FIELDS.has(fact.field)
        ? say(`fact.${fact.field}`, { actual })
        : `${fact.field.replaceAll("_", " ")} : ${actual}`;
      return fact.threshold && fact.field !== "country" && fact.field !== "is_transcoding"
        ? `${words} (${say("limit", { value: fact.threshold })})`
        : words;
    });
    return [
      item.kind === "rule" && (item.count ?? 1) > 1 ? say("times", { count: item.count ?? 0 }) : "",
      ...facts,
      item.kind === "far" && item.km != null
        ? say("distance", { km: item.km, time: measures.duration((item.minutes ?? 0) * 60) })
        : "",
      item.kind === "device" && item.places?.[0] ? item.places[0] : "",
      item.title ?? "",
      item.server ?? "",
    ].filter(Boolean);
  };
  return { headline, evidence };
}

/** One thing to look at: what, who, when, and what to do about it. */
export function WatchLine({ item, named = true }: { item: WatchItem; named?: boolean }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const settle = useSettle();
  const { headline, evidence } = useWatchWords();
  const playing = usePlaying().data?.find(
    (row) => item.user_id && row.user_id === item.user_id && row.stoppable,
  );
  const who = item.member ?? item.account ?? t("admin:board.unlinked");
  const what = headline(item);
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
      </Actions>
    </li>
  );
}

/** Issue 682 — what deserves a look: Tracearr's alerts, the devices members do not know; without Tracearr,
 * what the plays themselves show. */
export function WatchBlock() {
  const t = useT();
  const query = useWatch();
  const silent = (query.data?.tools ?? []).filter((tool) => !tool.answers);
  return (
    <>
      <Block
        id="watch"
        span="full"
        title={t("admin:board.watch.title")}
        icon="shield"
        description={t(
          query.data && !query.data.tools.length ? "admin:board.watch.hintAlone" : "admin:board.watch.hint",
        )}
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
              {data.items.slice(0, 12).map((item) => (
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
