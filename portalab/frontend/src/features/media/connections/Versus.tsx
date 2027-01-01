import type { CSSProperties } from "react";
import { useBytes } from "../../../i18n/format/useBytes";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useMeasures } from "../insights/api";
import type { Figure, Standing } from "./api";
import "./connections.css";

/** « 3rd of 12 », and more than how many of them — or that there is nothing yet to rank. */
export function useRank() {
  const t = useT();
  const format = useFormat();
  return ({ rank, members }: Pick<Standing, "rank" | "members">) =>
    rank === null
      ? t("media:connections.versus.unranked")
      : rank === 1
        ? t("media:connections.versus.first", { members })
        : t("media:connections.versus.rank", {
            rank,
            members,
            share: format.percent((members - rank) / (members - 1)),
          });
}

/**
 * Issue 682 — me and the other members, one line per figure: mine on a scale that ends at the first one's, a
 * mark where the middle one is, and my rank in words. Nobody else is named.
 */
export function Versus({ figures }: { figures: Figure[] }) {
  const t = useT();
  const format = useFormat();
  const measures = useMeasures();
  const bytes = useBytes();
  const rank = useRank();
  const say = (key: Figure["key"], value: number) =>
    key === "seconds"
      ? measures.duration(value)
      : key === "bytes"
        ? bytes(value)
        : format.number(Math.round(value));
  return (
    <ul className="versus">
      {figures.map((figure) => {
        const at = (value: number) => `${(value / Math.max(figure.best, 1)) * 100}%`;
        return (
          <li key={figure.key}>
            <span className="versus__label">{t(`media:connections.versus.${figure.key}`)}</span>
            <strong className="versus__mine">{say(figure.key, figure.mine)}</strong>
            <span
              className="versus__scale"
              aria-hidden="true"
              style={{ "--mine": at(figure.mine), "--middle": at(figure.median) } as CSSProperties}
            />
            <span className="versus__rank">{rank(figure)}</span>
            <span className="versus__others">
              {t("media:connections.versus.middle", { value: say(figure.key, figure.median) })}
              {" · "}
              {t("media:connections.versus.best", { value: say(figure.key, figure.best) })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
