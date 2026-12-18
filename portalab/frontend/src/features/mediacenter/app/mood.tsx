import { type FormEvent, useId, useRef, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { ThinkingOrb, ThinkingSteps } from "../../../design-system/components/Thinking";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../../media/api";
import { type MoodOut, type MoodPickCard, useMood, useMoodStatus } from "../../media/taste/api";
import { iconOf } from "../shared";
import { useApp } from "./ui";

const EXAMPLES = ["kids", "space", "listen", "retro"] as const;
const KNOWN_ERRORS = new Set(["ai.rate_limited", "ai.budget_exceeded", "ai.forbidden"]);

/**
 * Issue 647: « Une envie ? » on the media tab — the member says in a sentence what they feel like, the
 * assistant (the model set in Settings › AI) picks up to five titles of the library, each with why. Shown
 * only while the assistant can answer and the Admin keeps it on (Settings › AI › Features); while it works,
 * each step is told as it begins (the model loading, the wish read, the library searched, the choice).
 */
export function MoodFinder() {
  const t = useT();
  const status = useMoodStatus();
  const mood = useMood();
  const [wish, setWish] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const label = useId();
  if (!status.data) return null;
  const ask = (text: string) => {
    const said = text.trim();
    if (said.length < 3 || mood.isPending) return;
    mood.mutate(said);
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
    <section className="mc-mood" aria-labelledby={label} aria-busy={mood.isPending || undefined}>
      <h2 className="mc-mood__title" id={label}>
        <Icon name="sparkles" size={18} />
        {t("media:center.mood.title")}
      </h2>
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
      {mood.isPending ? (
        <ThinkingSteps
          className="mc-mood__steps"
          steps={mood.steps.map(({ step, count }) => ({
            id: step,
            label: t(`media:center.mood.step.${step}`, { count: count ?? 0 }),
          }))}
        />
      ) : null}
      {failed ? (
        <p className="mc-mood__note" role="alert">
          {t(`media:center.mood.error.${KNOWN_ERRORS.has(failed) ? failed.replace("ai.", "") : "other"}`)}
        </p>
      ) : null}
      {mood.status === "done" ? <MoodResult answer={mood.data} onAgain={reset} /> : null}
    </section>
  );
}

function MoodResult({ answer, onAgain }: { answer: MoodOut; onAgain: () => void }) {
  const t = useT();
  const understood = answer.understood;
  const told = [
    understood.kind ? t(`media:kind.${understood.kind}`) : null,
    understood.platform,
    ...(understood.genres ?? []),
    understood.for_kids ? t("media:center.mood.forKids") : null,
    understood.rating ? t(`media:center.mood.rating.${understood.rating}`) : null,
    understood.max_minutes ? t("media:center.mood.minutes", { minutes: understood.max_minutes }) : null,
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
