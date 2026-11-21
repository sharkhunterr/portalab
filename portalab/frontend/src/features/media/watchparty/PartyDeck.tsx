import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { ProgressBar } from "../../../design-system/components/Badges";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../api";
import { Poster } from "../MediaGrid";
import { type PartyCard, type PartyMatch, problemOf, useDeck, useUndo, useVote } from "./api";
import "../taste/taste.css";

const THROW = 110; // pixels a card is dragged to be answered on release (the Taste deck's)
const LEAVE_MS = 260;

function buzz() {
  try {
    globalThis.navigator?.vibrate?.(12);
  } catch {
    // no vibration here: nothing lost
  }
}

/**
 * Spec 033 (US2): the party's deck — one title at a time, swiped right « I'd watch it » or left « not
 * tonight », or answered with the buttons and the arrow keys; the last answer can be taken back (unless it
 * made a match). The cards come once; each answer goes as it is given.
 */
export function PartyDeck({ partyId, onMatch }: { partyId: string; onMatch: (match: PartyMatch) => void }) {
  const t = useT();
  const format = useFormat();
  const deck = useDeck(partyId, true);
  const vote = useVote(partyId);
  const undo = useUndo(partyId);
  const [queue, setQueue] = useState<PartyCard[] | null>(null);
  const [answered, setAnswered] = useState(0);
  const [total, setTotal] = useState(0);
  const [drag, setDrag] = useState<number | null>(null);
  const [leaving, setLeaving] = useState<"like" | "dislike" | null>(null);
  const [last, setLast] = useState<{ card: PartyCard; matched: boolean } | null>(null);
  const start = useRef(0);
  const stage = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (deck.data && queue === null) {
      setQueue(deck.data.cards);
      setAnswered(deck.data.answered);
      setTotal(deck.data.total);
    }
  }, [deck.data, queue]);

  const card = queue?.[0];
  const answer = (liked: boolean) => {
    if (!card || leaving) return;
    buzz();
    setLeaving(liked ? "like" : "dislike");
    vote.mutate(
      { object_id: card.id, liked },
      {
        onSuccess: (out) => {
          setAnswered(out.answered);
          setTotal(out.total);
          setLast({ card, matched: Boolean(out.match) });
          if (out.match) onMatch(out.match);
        },
      },
    );
    window.setTimeout(() => {
      setQueue((current) => (current ?? []).slice(1));
      setLeaving(null);
      setDrag(null);
    }, LEAVE_MS);
  };
  const takeBack = () => {
    if (!last || last.matched) return;
    const card = last.card;
    undo.mutate(undefined, {
      onSuccess: () => {
        setQueue((current) => [card, ...(current ?? []).filter((c) => c.id !== card.id)]);
        setAnswered((n) => Math.max(0, n - 1));
        setLast(null);
        stage.current?.focus();
      },
    });
  };

  if (deck.isPending || queue === null) {
    return <p className="widget-empty">{t("media:watchparty.deck.loading")}</p>;
  }
  const progress = (
    <div className="watchparty-progress">
      <ProgressBar
        value={total ? answered / total : 0}
        label={t("media:watchparty.deck.progress", { answered, total })}
        tone="xp"
        size="md"
      />
      <span aria-hidden="true">{t("media:watchparty.deck.progress", { answered, total })}</span>
    </div>
  );
  if (!card) {
    return (
      <div className="watchparty-done">
        {progress}
        <Icon name="check" size={28} />
        <p>{t("media:watchparty.deck.done")}</p>
      </div>
    );
  }
  const dx = leaving === "like" ? 600 : leaving === "dislike" ? -600 : (drag ?? 0);
  const facts = [
    card.year ? String(card.year) : null,
    card.runtime ? t("media:watchparty.deck.minutes", { minutes: card.runtime }) : null,
    card.seasons ? t("media:watchparty.deck.seasons", { count: card.seasons }) : null,
    card.rating ? `★ ${format.number(Math.round(card.rating * 10) / 10)}` : null,
    card.age !== null && card.age !== undefined
      ? card.age
        ? `${card.age}+`
        : t("media:watchparty.filters.allAges")
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const busy = Boolean(leaving);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the arrow keys answer as the buttons below do
    <div
      className="taste-deck watchparty-deck"
      ref={stage}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "ArrowRight") answer(true);
        else if (event.key === "ArrowLeft") answer(false);
        else if (event.key === "Backspace" && last && !last.matched) takeBack();
      }}
    >
      {progress}
      <div className="taste-deck__stage">
        {queue[1] ? <span className="taste-deck__next" aria-hidden="true" /> : null}
        <article
          className="taste-deck__card"
          aria-label={card.title}
          data-dragging={drag !== null && !leaving ? "" : undefined}
          data-leaving={leaving ? "" : undefined}
          style={{
            transform: `translateX(${dx}px) rotate(${dx / 24}deg)`,
            ["--hint" as string]: String(Math.min(1, Math.abs(drag ?? 0) / THROW)),
          }}
          onPointerDown={(event) => {
            if ((event.target as HTMLElement).closest("a")) return;
            start.current = event.clientX;
            setDrag(0);
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={(event) => {
            if (drag !== null && !leaving) setDrag(event.clientX - start.current);
          }}
          onPointerUp={() => {
            if (drag === null) return;
            if (drag > THROW) answer(true);
            else if (drag < -THROW) answer(false);
            else setDrag(null);
          }}
          onPointerCancel={() => setDrag(null)}
        >
          <span className="taste-deck__poster">
            <Poster src={imageUrl(card.image_id)} kind={card.kind} mediaId={card.id} />
          </span>
          <div className="taste-deck__text">
            <h3 className="taste-deck__title">
              <Link to={`/media/${card.id}`} target="_blank" rel="noopener">
                {card.title}
              </Link>
            </h3>
            <span className="taste-deck__facts">{facts}</span>
            {card.genres?.length ? (
              <span className="taste-deck__facts">{format.list(card.genres)}</span>
            ) : null}
            {card.overview ? <p className="taste-deck__overview">{card.overview}</p> : null}
          </div>
          <span
            className="taste-deck__hint"
            data-side="like"
            style={{ opacity: (drag ?? 0) > 0 ? undefined : 0 }}
          >
            {t("media:watchparty.deck.like")}
          </span>
          <span
            className="taste-deck__hint"
            data-side="dislike"
            style={{ opacity: (drag ?? 0) < 0 ? undefined : 0 }}
          >
            {t("media:watchparty.deck.dislike")}
          </span>
        </article>
      </div>
      <fieldset
        className="watchparty-answers"
        aria-label={t("media:watchparty.deck.about", { title: card.title })}
      >
        <button
          type="button"
          className="watchparty-answer"
          data-verdict="dislike"
          disabled={busy}
          onClick={() => answer(false)}
          aria-label={t("media:watchparty.deck.dislike")}
        >
          <Icon name="close" size={28} />
        </button>
        <button
          type="button"
          className="watchparty-answer"
          data-verdict="undo"
          disabled={!last || last.matched || undo.isPending}
          onClick={takeBack}
          aria-label={
            last
              ? t("media:watchparty.deck.undo", { title: last.card.title })
              : t("media:watchparty.deck.undoNone")
          }
        >
          <Icon name="undo" size={20} />
        </button>
        <button
          type="button"
          className="watchparty-answer"
          data-verdict="like"
          disabled={busy}
          onClick={() => answer(true)}
          aria-label={t("media:watchparty.deck.like")}
        >
          <Icon name="heart" size={28} />
        </button>
      </fieldset>
      {vote.isError && problemOf(vote.error).code === "watchparty.closed" ? (
        <p className="ds-field__error" role="alert">
          {t("media:watchparty.deck.closed")}
        </p>
      ) : null}
    </div>
  );
}
