import { useCallback, useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { Button } from "../../design-system/components/Button";
import { Icon } from "../../design-system/components/Icon";
import { PageHeader } from "../../design-system/components/PageHeader";
import { Skeleton } from "../../design-system/components/Placeholders";
import { useT } from "../../i18n/hooks/useT";
import { useLocaleContext } from "../../i18n/provider/I18nProvider";
import {
  type CinemotLevel,
  type CinemotView,
  metadataImage,
  useCinemot,
  useCinemotLevel,
  useGuess,
} from "./api";
import { Board } from "./Boards";
import "./games.css";

const AZERTY = ["AZERTYUIOP", "QSDFGHJKLM", "WXCVBN"];
const QWERTY = ["QWERTYUIOP", "ASDFGHJKL", "ZXCVBNM"];
const MARK = { c: "right", p: "elsewhere", a: "absent" } as const;

/** The letters of a guess laid over the title's words (its spaces kept); the letters given, greyed where
 * nothing is typed yet. */
function Row({
  pattern,
  letters,
  marks,
  revealed,
}: {
  pattern: number[];
  letters: string;
  marks?: string;
  revealed?: Record<string, string>;
}) {
  let at = 0;
  return (
    <div className="games-cinemot__row">
      {pattern.map((size, word) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the title's words in order
        <span key={word} className="games-cinemot__word">
          {Array.from({ length: size }, () => {
            const index = at++;
            const mark = marks?.[index] as keyof typeof MARK | undefined;
            const given = letters[index] === undefined ? revealed?.[String(index)] : undefined;
            return (
              <span
                key={index}
                className="games-cinemot__cell"
                data-mark={mark ? MARK[mark] : undefined}
                data-given={given ? "" : undefined}
              >
                {letters[index] ?? given ?? ""}
              </span>
            );
          })}
        </span>
      ))}
    </div>
  );
}

/** What each key was told: right somewhere, elsewhere, absent (the best told). */
function keyMarks(view: CinemotView): Record<string, string> {
  const rank = { right: 3, elsewhere: 2, absent: 1 } as Record<string, number>;
  const out: Record<string, string> = {};
  for (const guess of view.guesses) {
    [...guess.letters].forEach((letter, at) => {
      const mark = MARK[guess.marks[at] as keyof typeof MARK];
      if ((rank[mark] ?? 0) > (rank[out[letter] ?? ""] ?? 0)) out[letter] = mark;
    });
  }
  return out;
}

function share(view: CinemotView, level: string): string {
  const square = { c: "🟩", p: "🟨", a: "⬛" } as Record<string, string>;
  const rows = view.guesses.map((g) => [...g.marks].map((m) => square[m]).join(""));
  const found = view.won ? view.guesses.length : "X";
  return `Ciné-mot ${view.day} · ${level} ${found}/${view.tries}\n${rows.join("\n")}`;
}

/** Issue 518: the three levels, chosen before the first guess. */
function LevelPicker({
  view,
  onPick,
  pending,
}: {
  view: CinemotView;
  onPick: (level: CinemotLevel) => void;
  pending: boolean;
}) {
  const t = useT();
  return (
    <div className="games-cinemot__levels">
      <h2>{t("gamification:games.cinemot.level.title")}</h2>
      <div className="games-cinemot__level-list">
        {view.levels.map((level) => (
          <button
            key={level.key}
            type="button"
            className="games-cinemot__level"
            data-level={level.key}
            aria-pressed={view.level === level.key}
            disabled={pending || !level.open}
            onClick={() => onPick(level.key)}
          >
            <strong>{t(`gamification:games.cinemot.level.${level.key}`)}</strong>
            <span>{t(`gamification:games.cinemot.level.${level.key}Text`)}</span>
            <span className="games-cinemot__level-meta">
              {t("gamification:games.cinemot.level.tries", { count: level.tries })} ·{" "}
              {t("gamification:games.cinemot.level.factor", { factor: level.factor })}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Issue 518: the clues given or unlocked, and the clue points toward the next one. */
function Clues({ view }: { view: CinemotView }) {
  const t = useT();
  const named = (key: string) => view.clues.find((c) => c.key === key)?.value;
  const crew = named("director");
  const cast = view.clues
    .filter((c) => c.key.startsWith("actor"))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((c) => String(c.value));
  const tagline = named("tagline");
  const playing = view.status === "playing";
  const share = view.next_at ? Math.min(100, Math.round((view.points / view.next_at) * 100)) : 100;
  return (
    <div className="games-cinemot__clues" aria-live="polite">
      {crew ? (
        <p>
          <span className="games-cinemot__clue-label">
            {t(
              view.hints.kind === "series"
                ? "gamification:games.cinemot.clue.creator"
                : "gamification:games.cinemot.clue.director",
            )}
          </span>
          {Array.isArray(crew) ? crew.join(", ") : crew}
        </p>
      ) : null}
      {cast.length ? (
        <p>
          <span className="games-cinemot__clue-label">{t("gamification:games.cinemot.clue.cast")}</span>
          {cast.join(", ")}
        </p>
      ) : null}
      {tagline ? <blockquote className="games-cinemot__tagline">« {String(tagline)} »</blockquote> : null}
      {playing ? (
        <div className="games-cinemot__points">
          <div
            className="games-cinemot__meter"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={view.next_at ?? view.points}
            aria-valuenow={view.points}
            aria-label={t("gamification:games.cinemot.points", { count: view.points })}
          >
            <span style={{ inlineSize: `${share}%` }} />
          </div>
          <p>
            {t("gamification:games.cinemot.points", { count: view.points })}
            {" · "}
            {view.next_at
              ? t("gamification:games.cinemot.next", { at: view.next_at, left: view.left })
              : t("gamification:games.cinemot.allOpen")}
          </p>
          <p className="games-muted">{t("gamification:games.cinemot.pointsHelp")}</p>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Issue 265: the day's title to find — a film or a series of the library, the same for everyone today:
 * letters typed (on the page's keyboard or one's own), each told right, elsewhere or absent.
 */
export default function CinemotPage() {
  const t = useT();
  const { language } = useLocaleContext();
  const today = useCinemot();
  const guess = useGuess();
  const choose = useCinemotLevel();
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState("");
  const [copied, setCopied] = useState(false);
  const view = today.data;
  const size = view ? view.pattern.reduce((a, b) => a + b, 0) : 0;
  const playing = view?.status === "playing";
  const fresh = playing && view?.guesses.length === 0;
  const picking = fresh && (view?.level == null || changing);
  const press = useCallback(
    (key: string) => {
      if (!playing || picking || guess.isPending) return;
      if (key === "Enter") {
        if (typed.length === size) guess.mutate(typed, { onSuccess: () => setTyped("") });
      } else if (key === "Backspace") setTyped((s) => s.slice(0, -1));
      else if (/^[a-zA-Z]$/.test(key)) setTyped((s) => (s.length < size ? s + key.toUpperCase() : s));
    },
    [playing, picking, guess, typed, size],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if ((event.target as HTMLElement | null)?.closest("input, textarea")) return;
      press(event.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [press]);
  const rows = language.startsWith("fr") ? AZERTY : QWERTY;
  const marks = view ? keyMarks(view) : {};
  const levelName = view?.level ? t(`gamification:games.cinemot.level.${view.level}`) : "";
  return (
    <div className="games-page">
      <PageHeader
        title={t("gamification:games.game.cinemot.name")}
        context={t("gamification:games.game.cinemot.pitch")}
        icon="type"
      />
      {today.isPending ? (
        <Skeleton shape="card" label={t("gamification:games.loading")} />
      ) : !view ? (
        <p className="games-error">{today.error?.message ?? t("gamification:games.gone")}</p>
      ) : (
        <section className="games-cinemot">
          <p className="games-cinemot__hints">
            {view.hints.kind ? <span>{t(`media:kind.${view.hints.kind}`)}</span> : null}
            {view.hints.year ? <span>{view.hints.year}</span> : null}
            {(view.hints.genres ?? []).map((genre) => (
              <span key={genre}>{genre}</span>
            ))}
            {view.level && !picking ? (
              <span className="games-cinemot__level-chip" data-level={view.level}>
                {levelName} ×{view.levels.find((l) => l.key === view.level)?.factor ?? 1}
              </span>
            ) : null}
          </p>
          {picking ? (
            <LevelPicker
              view={view}
              pending={choose.isPending}
              onPick={(level) => choose.mutate(level, { onSuccess: () => setChanging(false) })}
            />
          ) : (
            <>
              {view.level ? <Clues view={view} /> : null}
              {fresh && view.level && view.levels.some((l) => l.open && l.key !== view.level) ? (
                <Button variant="ghost" onClick={() => setChanging(true)}>
                  {t("gamification:games.cinemot.level.change")}
                </Button>
              ) : null}
              <div className="games-cinemot__grid">
                {view.guesses.map((g, at) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: the guesses in order
                  <Row key={at} pattern={view.pattern} letters={g.letters} marks={g.marks} />
                ))}
                {playing ? <Row pattern={view.pattern} letters={typed} revealed={view.revealed} /> : null}
                {Array.from(
                  { length: Math.max(0, view.tries - view.guesses.length - (playing ? 1 : 0)) },
                  (_, at) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: the tries left
                    <Row key={`left${at}`} pattern={view.pattern} letters="" />
                  ),
                )}
              </div>
              {guess.error ? <p className="games-error">{guess.error.message}</p> : null}
              {choose.error ? <p className="games-error">{choose.error.message}</p> : null}
              {playing ? (
                <div className="games-keyboard">
                  {rows.map((row, at) => (
                    <div key={row}>
                      {at === rows.length - 1 ? (
                        <button type="button" className="games-key" data-wide onClick={() => press("Enter")}>
                          {t("gamification:games.cinemot.enter")}
                        </button>
                      ) : null}
                      {[...row].map((letter) => (
                        <button
                          key={letter}
                          type="button"
                          className="games-key"
                          data-mark={marks[letter]}
                          onClick={() => press(letter)}
                        >
                          {letter}
                        </button>
                      ))}
                      {at === rows.length - 1 ? (
                        <button
                          type="button"
                          className="games-key"
                          data-wide
                          aria-label={t("gamification:games.cinemot.erase")}
                          onClick={() => press("Backspace")}
                        >
                          <Icon name="back" size={16} />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="games-over">
                  <h2>
                    {view.won
                      ? t("gamification:games.cinemot.won", { tries: view.guesses.length })
                      : t("gamification:games.cinemot.lost")}
                  </h2>
                  {view.answer ? (
                    <div className="games-reveal__title">
                      {view.answer.poster ? (
                        <img src={metadataImage(view.answer.poster, "w185") ?? ""} alt="" />
                      ) : null}
                      <span>
                        {view.answer.title}
                        {view.answer.year ? ` (${view.answer.year})` : ""}
                      </span>
                    </div>
                  ) : null}
                  {view.won ? <p>{t("gamification:games.score", { score: view.score })}</p> : null}
                  <div className="games-actions">
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void navigator.clipboard
                          ?.writeText(share(view, levelName))
                          .then(() => setCopied(true));
                      }}
                    >
                      <Icon name="copy" size={16} />
                      {copied
                        ? t("gamification:games.cinemot.copied")
                        : t("gamification:games.cinemot.share")}
                    </Button>
                    <Button asChild>
                      <RouterLink to="/games">{t("gamification:games.back")}</RouterLink>
                    </Button>
                  </div>
                  <p className="games-muted">{t("gamification:games.cinemot.tomorrow")}</p>
                </div>
              )}
            </>
          )}
          <Board game="cinemot" />
        </section>
      )}
    </div>
  );
}
