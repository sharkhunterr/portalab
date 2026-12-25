import { type CSSProperties, useState } from "react";
import { useLocation } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSlots } from "../../../shell/slots/providers";
import { useEpisodeWords } from "../../media/detail/episodes";
import { ICONS, type Step, StepText, useJourney, useStepName } from "../../media/detail/Journey";
import { Progress } from "./ui";

/**
 * Where a title stands in the phone app (issue 620): the portal's « Où en est ce titre », drawn for a phone —
 * one step under the other along a line, the step it is at opened with what explains it, the transfers with
 * their progress; the assistant asked about it. Once the title is here, one line, opened on demand.
 */
const ACTIVE = ["current", "blocked", "failed", "waiting"];

function dotIcon(step: Step): string {
  if (step.status === "failed") return "close";
  if (step.status === "blocked") return "alert";
  if (step.status === "waiting") return "hourglass";
  return ICONS[step.key] ?? "check";
}

export function TitleJourney({ id, title }: { id: string; title: string }) {
  const t = useT();
  const format = useFormat();
  const ask = useAsk();
  const stepName = useStepName();
  const words = useEpisodeWords();
  const [open, setOpen] = useState(false);
  const data = useJourney(id).data;
  if (!data || !Array.isArray(data.steps) || !data.steps.length) return null;
  const active = data.steps.find((s) => ACTIVE.includes(s.status));
  const transfers = data.steps.flatMap((s) =>
    s.key === "downloading" || s.key === "imported" ? (s.items ?? []) : [],
  );
  const settled = data.available && !active && transfers.length === 0;
  const arrived = settled
    ? (data.steps.find((s) => s.key === "available")?.at ?? data.steps.find((s) => s.key === "imported")?.at)
    : null;
  // issue 666: a series here in part says so, with how many episodes are here and when the next one comes
  const partial = settled && Boolean(data.episodes?.partial);
  const line = settled ? words.line(data.episodes) : null;
  // one header row, folded or not: a settled title opens its steps under it, the others always show them
  const expanded = !settled || open;
  return (
    <section
      className="mc-journey mc-fold"
      id="mc-journey"
      data-open={expanded}
      aria-label={t("media:journey.title")}
    >
      <header className="mc-fold__head">
        <span
          className="mc-journey__dot"
          data-status={partial ? "partial" : settled ? "done" : undefined}
          aria-hidden="true"
        >
          <Icon name={partial ? "hourglass" : settled ? "check" : "activity"} size={14} />
        </span>
        <h2 id="mc-journey-title">
          {settled ? (
            <>
              <strong>{t(partial ? "media:journey.compact.partial" : "media:journey.compact.here")}</strong>
              {arrived && !partial ? (
                <span className="mc-journey__since"> · {format.date(arrived, "medium")}</span>
              ) : null}
              {line ? <small className="mc-journey__episodes">{line}</small> : null}
            </>
          ) : (
            <strong>{t("media:journey.title")}</strong>
          )}
        </h2>
        {settled ? (
          <button
            type="button"
            className="mc-fold__toggle"
            aria-expanded={open}
            aria-controls="mc-journey-body"
            onClick={() => setOpen((was) => !was)}
          >
            {/* a longer line beside it: the chevron alone, its word kept for screen readers */}
            <span className={partial ? "mc-sr" : undefined}>{t("media:journey.compact.more")}</span>
            <Icon name="chevron-down" size={14} />
          </button>
        ) : null}
      </header>
      <div className="mc-fold__body" id="mc-journey-body" inert={!expanded || undefined}>
        <div className="mc-fold__inner">
          <ol className="mc-journey__steps">
            {data.steps.map((step, index) => (
              <li
                key={step.key}
                className="mc-journey__step mc-fold__item"
                data-status={step.status}
                aria-current={step === active ? "step" : undefined}
                style={{ "--i": index } as CSSProperties}
              >
                <span className="mc-journey__dot" data-status={step.status} aria-hidden="true">
                  <Icon name={dotIcon(step)} size={14} />
                </span>
                <span className="mc-journey__text">
                  <strong>{stepName(step)}</strong>
                  <span className="mc-sr">{t(`media:journey.status.${step.status}`)}</span>
                  {step.status !== "upcoming" ? (
                    <small>
                      <StepText step={step} />
                    </small>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
          {transfers.length ? (
            <ul className="mc-journey__transfers" aria-label={t("media:journey.transfers")}>
              {transfers.map((item) => {
                const percent = Math.round((item.torrent?.progress ?? item.progress) * 100);
                const label =
                  item.season !== null && item.episode !== null
                    ? `S${String(item.season).padStart(2, "0")}E${String(item.episode).padStart(2, "0")}`
                    : item.title;
                return (
                  <li key={`${item.title}-${item.season ?? ""}-${item.episode ?? ""}-${item.release ?? ""}`}>
                    <span>
                      <strong>{label}</strong>
                      <small>{percent} %</small>
                    </span>
                    <Progress percent={percent} label={label} />
                  </li>
                );
              })}
            </ul>
          ) : null}
          {!settled && ask ? (
            <button
              type="button"
              className="mc-journey__ask"
              onClick={() => ask(t("media:journey.ask", { title }))}
            >
              <Icon name="sparkles" size={18} />
              {t("media:journey.askButton")}
            </button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** The assistant opened from the app — a question already asked, or none; ``null`` when there is none. */
export function useAsk(): ((question?: string) => void) | null {
  const { ai } = useSlots();
  const location = useLocation();
  if (!ai?.available) return null;
  return (question) => ai.open({ route: location.pathname, ...(question ? { question } : {}) });
}

/** The assistant from every screen of the app (issue 620): a round button at the end of the tabs — the shell's
 * own floating button stays under the app, which covers the whole screen. */
export function DockAssistant() {
  const t = useT();
  const ask = useAsk();
  if (!ask) return null;
  return (
    <button
      type="button"
      className="mc-dock__ai"
      aria-label={t("ai:panel.open")}
      title={t("ai:panel.open")}
      onClick={() => ask()}
    >
      <Icon name="sparkles" size={17} />
    </button>
  );
}
