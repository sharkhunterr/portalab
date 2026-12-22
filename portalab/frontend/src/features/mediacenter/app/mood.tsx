import { type FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { ThinkingOrb, ThinkingSteps } from "../../../design-system/components/Thinking";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../../media/api";
import {
  type GuideAnswer,
  type GuideChoice,
  type GuideQuestion,
  type MoodOut,
  type MoodPickCard,
  type MoodProgress,
  useGuideAnswer,
  useGuideStep,
  useMood,
  useMoodStatus,
} from "../../media/taste/api";
import { iconOf } from "../shared";
import { useTicked } from "./kindFilters";
import { useApp } from "./ui";

const EXAMPLES = ["kids", "space", "listen", "retro"] as const;
const KNOWN_ERRORS = new Set(["ai.rate_limited", "rate_limited", "ai.budget_exceeded", "ai.forbidden"]);

/**
 * Issue 647: « Une envie ? » on the media tab — the member says in a sentence what they feel like, the
 * assistant (the model set in Settings › AI) picks up to five titles of the library, each with why. Shown
 * only while the assistant can answer and the Admin keeps it on (Settings › AI › Features); while it works,
 * each step is told as it begins (the model loading, the wish read, the library searched, the choice).
 *
 * Issue 650: or, for a member who does not know what to look for, « Me guider »: a few questions, one at a
 * time, the assistant choosing each next one from the answers (see ``MoodGuideForm``).
 */
export function MoodFinder() {
  const t = useT();
  const status = useMoodStatus();
  // issue 659: the kinds ticked on the tab — shown in the block, and the assistant keeps to them
  const ticked = useTicked();
  const scope = ticked.whole ? "" : ticked.kinds.join(",");
  const within = useMemo(() => (scope ? scope.split(",") : []), [scope]);
  const [mode, setMode] = useState<"say" | "guide">("say");
  const [guided, setGuided] = useState(false); // the questions, once opened, stay as they were left
  const [busy, setBusy] = useState({ say: false, guide: false });
  const label = useId();
  const sayBusy = useCallback(
    (on: boolean) => setBusy((was) => (was.say === on ? was : { ...was, say: on })),
    [],
  );
  const guideBusy = useCallback(
    (on: boolean) => setBusy((was) => (was.guide === on ? was : { ...was, guide: on })),
    [],
  );
  if (!status.data) return null;
  const tab = (key: "say" | "guide") => (
    <button
      key={key}
      type="button"
      role="tab"
      id={`${label}-${key}`}
      aria-selected={mode === key}
      aria-controls={`${label}-${key}-panel`}
      className="mc-segment"
      onClick={() => {
        setMode(key);
        if (key === "guide") setGuided(true);
      }}
    >
      <Icon name={key === "say" ? "message" : "wand"} size={14} />
      {t(`media:center.mood.mode.${key}`)}
    </button>
  );
  return (
    <section className="mc-mood" aria-labelledby={label} aria-busy={busy.say || busy.guide || undefined}>
      <div className="mc-mood__head">
        <h2 className="mc-mood__title" id={label}>
          <Icon name="sparkles" size={18} />
          {t("media:center.mood.title")}
        </h2>
        <div className="mc-segments mc-mood__modes" role="tablist" aria-label={t("media:center.mood.modes")}>
          {tab("say")}
          {tab("guide")}
        </div>
      </div>
      {within.length ? (
        <p className="mc-mood__within">
          <span>{t("media:center.mood.within")}</span>
          {within.map((kind) => (
            <span key={kind} className="mc-mood__tag">
              <Icon name={iconOf(kind)} size={13} />
              {t(`media:kind.${kind}`)}
            </span>
          ))}
        </p>
      ) : null}
      <div role="tabpanel" id={`${label}-say-panel`} aria-labelledby={`${label}-say`} hidden={mode !== "say"}>
        <MoodSay key={scope} within={within} onBusy={sayBusy} />
      </div>
      <div
        role="tabpanel"
        id={`${label}-guide-panel`}
        aria-labelledby={`${label}-guide`}
        hidden={mode !== "guide"}
      >
        {guided ? <MoodGuideForm key={scope} within={within} onBusy={guideBusy} /> : null}
      </div>
    </section>
  );
}

interface PanelProps {
  within: string[];
  onBusy: (on: boolean) => void;
}

function MoodSay({ within, onBusy }: PanelProps) {
  const t = useT();
  const mood = useMood();
  const [wish, setWish] = useState("");
  const input = useRef<HTMLInputElement>(null);
  useBusy(mood.isPending, onBusy);
  const ask = (text: string) => {
    const said = text.trim();
    if (said.length < 3 || mood.isPending) return;
    mood.mutate(said, within);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    ask(wish);
  };
  const example = (key: (typeof EXAMPLES)[number]) => {
    const text = t(`media:center.mood.example.${key}`);
    setWish(text);
    ask(text);
  };
  const reset = () => {
    mood.reset();
    setWish("");
    input.current?.focus();
  };
  const failed = mood.status === "error" ? mood.code : null;
  return (
    <div className="mc-mood__panel">
      <form className="mc-mood__ask" onSubmit={submit}>
        <input
          ref={input}
          className="mc-mood__input"
          type="text"
          enterKeyHint="search"
          maxLength={300}
          value={wish}
          onChange={(event) => setWish(event.target.value)}
          placeholder={t("media:center.mood.placeholder")}
          aria-label={t("media:center.mood.label")}
          disabled={mood.isPending}
        />
        <button
          type="submit"
          className="mc-mood__go"
          disabled={mood.isPending || wish.trim().length < 3}
          aria-label={t("media:center.mood.go")}
          title={t("media:center.mood.go")}
        >
          {mood.isPending ? <ThinkingOrb size={20} /> : <Icon name="send" size={18} />}
        </button>
      </form>
      {mood.isIdle ? (
        <div className="mc-mood__examples">
          {EXAMPLES.map((key) => (
            <button key={key} type="button" className="mc-chip" onClick={() => example(key)}>
              {t(`media:center.mood.example.${key}`)}
            </button>
          ))}
        </div>
      ) : null}
      {mood.isPending ? <MoodSteps steps={mood.steps} /> : null}
      {failed ? <MoodFailed code={failed} /> : null}
      {mood.status === "done" ? <MoodResult answer={mood.data} onAgain={reset} /> : null}
    </div>
  );
}

/** Tells the block whether this panel is waiting for the assistant (the ring turns around it). */
function useBusy(on: boolean, onBusy: (on: boolean) => void) {
  useEffect(() => onBusy(on), [on, onBusy]);
}

function MoodSteps({ steps }: { steps: MoodProgress[] }) {
  const t = useT();
  return (
    <ThinkingSteps
      className="mc-mood__steps"
      steps={steps.map(({ step, count }) => ({
        id: step,
        label: t(`media:center.mood.step.${step}`, { count: count ?? 0 }),
      }))}
    />
  );
}

function MoodFailed({ code }: { code: string }) {
  const t = useT();
  return (
    <p className="mc-mood__note" role="alert">
      {t(`media:center.mood.error.${KNOWN_ERRORS.has(code) ? code.replace("ai.", "") : "other"}`)}
    </p>
  );
}

// issue 650: the words the page gives a choice the code offers (a length, a reputation, who watches)
const WORDED = new Set(["length", "reputation", "audience"]);

interface Asked {
  question: GuideQuestion;
  picked: string[]; // none: « no preference »
}

function answersOf(trail: Asked[]): GuideAnswer[] {
  return trail.map(({ question, picked }) => ({
    topic: question.topic,
    choices: question.choices
      .filter((choice) => picked.includes(choice.id))
      .map(({ id, label, themes, genres }) => ({ id, label, themes, genres })),
  }));
}

/**
 * Issue 650: « Une envie ? » as questions. The kind first, then the assistant's questions one at a time,
 * each with the choices the library holds (and how many titles each leaves); the answers stay above, each
 * one may be changed (the questions after it are asked again). Once enough is known — or when the member
 * asks — the titles are proposed as for a wish said in a sentence.
 */
function MoodGuideForm({ within, onBusy }: PanelProps) {
  const t = useT();
  const next = useGuideStep();
  const titles = useGuideAnswer();
  const [trail, setTrail] = useState<Asked[]>([]);
  const [current, setCurrent] = useState<GuideQuestion | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [matching, setMatching] = useState<number | null>(null);
  const started = useRef(false);
  const sent = useRef<Asked[]>([]); // the answers the question under way was asked for
  const asking = useRef<HTMLFieldSetElement>(null);
  useBusy(next.isPending || titles.isPending, onBusy);

  const ask = (answered: Asked[]) => {
    titles.reset();
    setCurrent(null);
    setTicked([]);
    sent.current = answered;
    next.mutate(answersOf(answered), within);
  };
  const { mutate: proposeFor } = titles;
  const step = next.status === "done" ? next.data : null;
  useEffect(() => {
    if (!step) return;
    setMatching(step.matching);
    if (step.question) {
      setCurrent(step.question);
      requestAnimationFrame(() => asking.current?.focus());
    } else {
      proposeFor(answersOf(sent.current), within); // enough is known: the titles
    }
  }, [step, proposeFor, within]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    ask([]);
  });
  const answer = (picked: string[]) => {
    if (!current) return;
    const answered = [...trail, { question: current, picked }];
    setTrail(answered);
    ask(answered);
  };
  const change = (at: number) => {
    const asked = trail[at];
    if (!asked || next.isPending || titles.isPending) return;
    titles.reset();
    next.reset();
    setTrail(trail.slice(0, at));
    setCurrent(asked.question);
    setTicked(asked.picked);
    requestAnimationFrame(() => asking.current?.focus());
  };
  const propose = () => titles.mutate(answersOf(trail), within);
  const again = () => {
    setTrail([]);
    setMatching(null);
    ask([]);
  };
  const failed = next.status === "error" ? next.code : titles.status === "error" ? titles.code : null;
  const word = (topic: string, choice: GuideChoice) => choiceWord(t, topic, choice);
  return (
    <div className="mc-mood__panel mc-guide">
      {trail.length ? (
        <ol className="mc-guide__trail" aria-label={t("media:center.guide.answers")}>
          {trail.map(({ question, picked }, at) => (
            <li key={question.topic}>
              <button
                type="button"
                className="mc-guide__said"
                onClick={() => change(at)}
                disabled={next.isPending || titles.isPending}
                aria-label={t("media:center.guide.change", {
                  topic: t(`media:center.guide.topic.${question.topic}`),
                })}
              >
                <span className="mc-guide__topic">{t(`media:center.guide.topic.${question.topic}`)}</span>
                <span className="mc-guide__picked">
                  {picked.length
                    ? question.choices
                        .filter((choice) => picked.includes(choice.id))
                        .map((choice) => word(question.topic, choice))
                        .join(", ")
                    : t("media:center.guide.any")}
                </span>
                <Icon name="edit" size={13} />
              </button>
            </li>
          ))}
        </ol>
      ) : null}

      {current && !titles.isPending && titles.status !== "done" ? (
        <fieldset
          className="mc-guide__question"
          key={`${current.topic}-${trail.length}`}
          ref={asking}
          tabIndex={-1}
        >
          <legend className="mc-guide__ask">
            {current.text ?? t(`media:center.guide.question.${current.topic}`)}
          </legend>
          <div className="mc-chips" data-wrap="">
            {current.choices.map((choice) => {
              const on = ticked.includes(choice.id);
              return (
                <button
                  key={choice.id}
                  type="button"
                  className="mc-chip"
                  aria-pressed={current.multiple ? on : undefined}
                  onClick={() =>
                    current.multiple
                      ? setTicked(on ? ticked.filter((id) => id !== choice.id) : [...ticked, choice.id])
                      : answer([choice.id])
                  }
                >
                  {current.topic === "kind" ? <Icon name={iconOf(choice.id)} size={15} /> : null}
                  {word(current.topic, choice)}
                  {choice.count != null ? (
                    <small>
                      <span aria-hidden="true">{choice.count}</span>
                      <span className="visually-hidden">
                        {t("media:center.guide.count", { count: choice.count })}
                      </span>
                    </small>
                  ) : null}
                </button>
              );
            })}
          </div>
          <div className="mc-guide__actions">
            {current.multiple && ticked.length ? (
              <button type="button" className="mc-guide__next" onClick={() => answer(ticked)}>
                {t("media:center.guide.next")}
                <Icon name="chevron-right" size={16} />
              </button>
            ) : current.topic !== "kind" ? (
              <button type="button" className="mc-guide__skip" onClick={() => answer([])}>
                {t("media:center.guide.any")}
              </button>
            ) : null}
            {trail.length ? (
              <button type="button" className="mc-guide__propose" onClick={propose}>
                <Icon name="sparkles" size={14} />
                {t("media:center.guide.propose")}
              </button>
            ) : null}
          </div>
        </fieldset>
      ) : null}

      {next.isPending ? (
        trail.length ? (
          <MoodSteps steps={next.steps} />
        ) : (
          <p className="mc-mood__note" role="status">
            <ThinkingOrb size={18} />
            {t("media:center.guide.starting")}
          </p>
        )
      ) : null}
      {matching != null && trail.length && !titles.isPending && titles.status !== "done" ? (
        <p className="mc-guide__matching" aria-live="polite">
          {t("media:center.guide.matching", { count: matching })}
        </p>
      ) : null}
      {titles.isPending ? <MoodSteps steps={titles.steps} /> : null}
      {failed ? <MoodFailed code={failed} /> : null}
      {failed && next.status === "error" ? (
        <button type="button" className="mc-mood__again" onClick={() => ask(trail)}>
          <Icon name="sync" size={14} />
          {t("media:center.guide.retry")}
        </button>
      ) : null}
      {titles.status === "done" ? <MoodResult answer={titles.data} onAgain={again} /> : null}
    </div>
  );
}

function choiceWord(t: ReturnType<typeof useT>, topic: string, choice: GuideChoice): string {
  if (topic === "kind") return t(`media:kind.${choice.id}`);
  if (WORDED.has(topic)) return t(`media:center.guide.choice.${topic}.${choice.id}`);
  if (topic === "era") {
    if (choice.id === "recent") return t("media:center.guide.choice.era.recent");
    return t("media:center.guide.decade", { decade: Number(choice.id) });
  }
  return choice.label || choice.id;
}

function MoodResult({ answer, onAgain }: { answer: MoodOut; onAgain: () => void }) {
  const t = useT();
  const understood = answer.understood;
  const told = [
    understood.kind ? t(`media:kind.${understood.kind}`) : null,
    understood.platform,
    ...(understood.genres ?? []),
    understood.for_kids ? t("media:center.mood.forKids") : null,
    understood.max_age ? t("media:center.mood.maxAge", { age: understood.max_age }) : null,
    understood.rating ? t(`media:center.mood.rating.${understood.rating}`) : null,
    understood.popularity ? t(`media:center.mood.popularity.${understood.popularity}`) : null,
    understood.min_minutes && understood.max_minutes
      ? t("media:center.mood.between", { from: understood.min_minutes, to: understood.max_minutes })
      : understood.min_minutes
        ? t("media:center.mood.atLeast", { minutes: understood.min_minutes })
        : understood.max_minutes
          ? t("media:center.mood.minutes", { minutes: understood.max_minutes })
          : null,
    understood.year_from || understood.year_to
      ? [understood.year_from ?? "…", understood.year_to ?? "…"].join("–")
      : null,
    ...(understood.like ?? []).map((title) => t("media:center.mood.like", { title })),
  ].filter((value): value is string => Boolean(value));
  return (
    <div className="mc-mood__result">
      {told.length ? (
        <p className="mc-mood__understood">
          <span className="visually-hidden">{t("media:center.mood.understood")}</span>
          {told.map((value) => (
            <span key={value} className="mc-mood__tag">
              {value}
            </span>
          ))}
        </p>
      ) : null}
      {answer.items.length ? (
        <ol className="mc-mood__picks">
          {answer.items.map((card) => (
            <MoodPick key={card.id} card={card} />
          ))}
        </ol>
      ) : (
        <p className="mc-mood__note">{t("media:center.mood.none")}</p>
      )}
      <button type="button" className="mc-mood__again" onClick={onAgain}>
        <Icon name="sync" size={14} />
        {t("media:center.mood.again")}
      </button>
    </div>
  );
}

function MoodPick({ card }: { card: MoodPickCard }) {
  const t = useT();
  const { open } = useApp();
  const src = imageUrl(card.image_id);
  const facts = [t(`media:kind.${card.kind}`), card.year ? String(card.year) : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <li>
      <button type="button" className="mc-mood__pick" onClick={(event) => open(card, event.currentTarget)}>
        <span className="mc-mood__art">
          {src ? (
            <img src={src} alt="" loading="lazy" decoding="async" />
          ) : (
            <Icon name={iconOf(card.kind)} size={22} />
          )}
        </span>
        <span className="mc-mood__text">
          <span className="mc-mood__name">{card.title}</span>
          <span className="mc-mood__facts">{facts}</span>
          {card.why ? <span className="mc-mood__why">{card.why}</span> : null}
        </span>
      </button>
    </li>
  );
}
