import { useState } from "react";
import { Link } from "react-router";
import { AdminGrid, AdminStats } from "../../../design-system/admin/AdminKit";
import { SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useWatch, useWatchedMembers, type WatchItem } from "../../media/connections/api";
import { Block, Face } from "./parts";
import { MapBlock, useWatchWords, WatchLine } from "./Watch";
import "../../media/connections/connections.css";

const TRUSTED = 80;
const levelOf = (score: number) => (score >= TRUSTED ? "high" : score >= 50 ? "medium" : "low");
const ANY = "";
const whoOf = (item: WatchItem) => item.user_id ?? item.account ?? "";

/**
 * Issue 682 — « Surveillance », a tab of the dashboard while Tracearr is connected: the members by how much it
 * trusts them (each leads to their card), every line to look at with its filters and each alert behind it, and
 * where everyone watches from.
 */
export function Surveillance() {
  const t = useT();
  const format = useFormat();
  const watch = useWatch();
  const members = useWatchedMembers();
  const { headline } = useWatchWords();
  const [who, setWho] = useState(ANY);
  const [rule, setRule] = useState(ANY);
  const [severity, setSeverity] = useState(ANY);
  const items = watch.data?.items ?? [];
  const names = new Map(items.map((i) => [whoOf(i), i.member ?? i.account ?? t("admin:board.unlinked")]));
  const rules = [...new Set(items.map(headline))].sort();
  const shown = items.filter(
    (i) =>
      (who === ANY || whoOf(i) === who) &&
      (rule === ANY || headline(i) === rule) &&
      (severity === ANY || i.severity === severity),
  );
  const silent = (watch.data?.tools ?? []).filter((tool) => !tool.answers);
  const doubted = members.data?.filter((m) => m.score < TRUSTED).length;
  const choice = (
    name: string,
    value: string,
    onChange: (next: string) => void,
    options: Array<[string, string]>,
  ) => (
    <SelectField
      label={t(`admin:board.watch.filter.${name}`)}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      <option value={ANY}>{t("admin:board.watch.filter.any")}</option>
      {options.map(([key, label]) => (
        <option key={key} value={key}>
          {label}
        </option>
      ))}
    </SelectField>
  );
  return (
    <>
      <div className="board-figures">
        <AdminStats
          label={t("admin:board.tab.watch")}
          stats={[
            {
              key: "lines",
              icon: "shield",
              label: t("admin:board.figure.watch"),
              value: watch.data ? format.number(items.length) : "—",
              tone: items.length ? "warn" : "ok",
            },
            {
              key: "alerts",
              icon: "alert",
              label: t("admin:board.watch.figure.alerts"),
              value: watch.data
                ? format.number(items.reduce((sum, i) => sum + (i.kind === "rule" ? (i.count ?? 1) : 0), 0))
                : "—",
              tone: "neutral",
            },
            {
              key: "doubted",
              icon: "users",
              label: t("admin:board.watch.figure.doubted", { score: TRUSTED }),
              value: doubted === undefined ? "—" : format.number(doubted),
              tone: doubted ? "warn" : "ok",
            },
          ]}
        />
      </div>
      <AdminGrid>
        <Block
          id="watch-members"
          span="full"
          title={t("admin:board.watch.members")}
          icon="users"
          description={t("admin:board.watch.membersHint")}
          query={members}
          empty={{ text: t("admin:board.watch.membersNone"), when: (rows) => !rows.length }}
        >
          {(rows) => (
            <ul className="watched board__flush">
              {rows.map((row) => (
                <li key={row.user_id}>
                  <Link to={`/admin/members/${row.user_id}?tab=vigilance`}>
                    <Face id={row.user_id} name={row.member ?? "?"} />
                    <span className="watched__who">
                      <strong>{row.member ?? t("admin:board.unlinked")}</strong>
                      <small>{t("admin:board.watch.recent", { count: row.recent })}</small>
                    </span>
                    <span className="watched__score">
                      <strong>{row.score}</strong>
                      <small> / 100</small>
                      <span className="trust__bar" data-level={levelOf(row.score)} aria-hidden="true">
                        <span style={{ inlineSize: `${row.score}%` }} />
                      </span>
                    </span>
                    <Icon name="chevron-right" size={16} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Block>
        <Block
          id="watch-alerts"
          span="full"
          title={t("admin:board.watch.title")}
          icon="shield"
          description={t("admin:board.watch.hint")}
          query={watch}
          empty={{ text: t("admin:board.watch.none"), when: (d) => !d.items.length && !silent.length }}
        >
          {() => (
            <>
              {silent.map((tool) => (
                <p key={tool.name} className="watch__down">
                  <Icon name="warning" size={16} />
                  {t("admin:board.watch.silent", { name: tool.name })}
                </p>
              ))}
              {items.length > 1 ? (
                <div className="watch__filters">
                  {choice("member", who, setWho, [...names])}
                  {choice(
                    "rule",
                    rule,
                    setRule,
                    rules.map((name) => [name, name]),
                  )}
                  {choice(
                    "severity",
                    severity,
                    setSeverity,
                    (["high", "warning", "low"] as const).map((key) => [
                      key,
                      t(`admin:board.watch.severity.${key}`),
                    ]),
                  )}
                </div>
              ) : null}
              {shown.length ? (
                <ul className="watch board__flush">
                  {shown.map((item) => (
                    <WatchLine key={item.key} item={item} />
                  ))}
                </ul>
              ) : (
                <p className="board-calm">{t("admin:board.watch.noneLeft")}</p>
              )}
            </>
          )}
        </Block>
        <MapBlock />
      </AdminGrid>
    </>
  );
}
