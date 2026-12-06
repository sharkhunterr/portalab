import { useQuery } from "@tanstack/react-query";
import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl, type MediaCard, useCatalogFacets, useShelf } from "../../media/api";
import {
  type TasteCard,
  useDiscoveries,
  useJudge,
  useRecommendations,
  useTasteList,
  type Verdict,
} from "../../media/taste/api";
import { reasonOf } from "../../media/taste/reason";
import { CardView, Track } from "../shared";
import { AppTop } from "./home";
import { MediaTabs } from "./mediaTabs";
import { hueOf, useApp } from "./ui";

/**
 * « Discover » in the phone app (issue 548): a deck of titles to judge with a thumb (right: I like it, left: not for
 * me, up: later) that teaches the recommendations; then what is for me and why, off my beaten track, what
 * everybody watches, my « later » list, and the genres as tiles.
 */
export function DiscoverView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { open, peek } = useApp();
  const recs = useRecommendations(undefined, 20).data ?? [];
  const detours = useDiscoveries(14).data ?? [];
  const later = useTasteList("later").data ?? [];
  const trending = useShelf("trending");
  const choose = (card: MediaCard, el: HTMLElement) => open(card, el);
  const row = (title: string, cards: MediaCard[], reasons = false) =>
    cards.length ? (
      <Track title={title}>
        {cards.map((card) => (
          <div key={card.id} className="mc-reasoned">
            <CardView card={card} variant="app" onFocus={() => {}} onOpen={choose} onPeek={(c) => peek(c)} />
            {reasons ? <Reason card={card as unknown as TasteCard} /> : null}
          </div>
        ))}
      </Track>
    ) : null;
  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.media")}>
        <MediaTabs />
      </AppTop>
      <main className="mc-rows mc-discover">
        <Deck />
        {row(t("media:center.row.recommended"), recs as unknown as MediaCard[], true)}
        {row(t("media:center.discover.detours"), detours as unknown as MediaCard[], true)}
        {row(t("media:center.discover.trending"), (trending.data?.items ?? []) as MediaCard[])}
        {row(t("media:center.discover.later"), later as unknown as MediaCard[])}
        <Genres />
      </main>
    </>
  );
}

function Reason({ card }: { card: TasteCard }) {
  const t = useT();
  const format = useFormat();
  const why = reasonOf(card.reason, t, format.list);
  if (!why) return null;
  return (
    <span className="mc-reason" title={why.like ?? undefined}>
      <Icon name="sparkles" size={11} />
      {why.short}
    </span>
  );
}

function Genres() {
  const t = useT();
  const navigate = useNavigate();
  const genres = (useCatalogFacets(undefined).data?.genres ?? []).slice(0, 12).map(String);
  if (!genres.length) return null;
  return (
    <section className="mc-row" aria-label={t("media:center.discover.genres")}>
      <h2 className="mc-row__title">{t("media:center.discover.genres")}</h2>
      <div className="mc-genres">
        {genres.map((genre) => (
          <button
            key={genre}
            type="button"
            className="mc-genre"
            style={{ "--mc-hue": hueOf(genre) } as React.CSSProperties}
            onClick={() =>
              navigate(`/app/library?genre=${encodeURIComponent(genre)}`, { viewTransition: true })
            }
          >
            {genre}
          </button>
        ))}
      </div>
    </section>
  );
}

// --- the deck ----------------------------------------------------------------------------------------------
const THRESHOLD = 110;

function Deck() {
  const t = useT();
  const format = useFormat();
  const { open } = useApp();
  const judge = useJudge();
  const deck = useQuery({
    queryKey: ["media", "taste", "app-deck"],
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async () =>
      ((await api.GET("/api/v1/me/media/taste/deck", { params: { query: { limit: 15 } } })).data?.items ??
        []) as TasteCard[],
  });
  const [gone, setGone] = useState<string[]>([]);
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [leaving, setLeaving] = useState<{ id: string; to: Verdict } | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const cards = (deck.data ?? []).filter((c) => !gone.includes(c.id));
  const top = cards[0];

  const decide = (verdict: Verdict) => {
    if (!top || leaving) return;
    navigator.vibrate?.(8);
    setLeaving({ id: top.id, to: verdict });
    judge.mutate({ objectId: top.id, verdict });
    window.setTimeout(() => {
      setGone((g) => [...g, top.id]);
      setLeaving(null);
      setDrag({ x: 0, y: 0, active: false });
    }, 260);
  };
  const onDown = (event: ReactPointerEvent<HTMLElement>) => {
    start.current = { x: event.clientX, y: event.clientY };
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ x: 0, y: 0, active: true });
  };
  const onMove = (event: ReactPointerEvent<HTMLElement>) => {
    const s = start.current;
    if (!s) return;
    setDrag({ x: event.clientX - s.x, y: event.clientY - s.y, active: true });
  };
  const onUp = () => {
    start.current = null;
    if (drag.x > THRESHOLD) decide("like");
    else if (drag.x < -THRESHOLD) decide("dislike");
    else if (drag.y < -THRESHOLD) decide("later");
    else setDrag({ x: 0, y: 0, active: false });
  };

  if (deck.isPending) return <section className="mc-deck mc-deck--loading" aria-busy="true" />;
  if (!top)
    return (
      <section className="mc-deck mc-deck--done">
        <Icon name="sparkles" size={30} />
        <p>{t("media:center.deck.done")}</p>
        <button
          type="button"
          className="mc-button"
          onClick={() => {
            setGone([]);
            void deck.refetch();
          }}
        >
          <Icon name="retry" size={18} />
          {t("media:center.deck.more")}
        </button>
      </section>
    );

  const why = reasonOf(top.reason, t, format.list);
  const out =
    leaving?.to === "like"
      ? "translate(130%, 0) rotate(18deg)"
      : leaving?.to === "dislike"
        ? "translate(-130%, 0) rotate(-18deg)"
        : leaving?.to === "later"
          ? "translate(0, -130%)"
          : null;
  const transform = out ?? `translate(${drag.x}px, ${Math.min(drag.y, 40)}px) rotate(${drag.x / 18}deg)`;
  const hint = drag.x > 40 ? "like" : drag.x < -40 ? "dislike" : drag.y < -40 ? "later" : null;
  return (
    <section className="mc-deck" aria-label={t("media:center.deck.title")}>
      <header className="mc-deck__head">
        <h2 className="mc-row__title">{t("media:center.deck.title")}</h2>
        <p className="mc-muted">{t("media:center.deck.lead")}</p>
      </header>
      <div className="mc-deck__stack">
        {cards
          .slice(1, 3)
          .reverse()
          .map((card, i, list) => (
            <div
              key={card.id}
              className="mc-deck__card mc-deck__card--behind"
              data-depth={list.length - i}
              aria-hidden="true"
            >
              {card.image_id ? <img src={imageUrl(card.image_id) ?? ""} alt="" /> : null}
            </div>
          ))}
        <div
          key={top.id}
          className="mc-deck__card"
          data-dragging={drag.active || undefined}
          data-leaving={leaving ? true : undefined}
          style={{ transform }}
          onPointerDown={onDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          {top.image_id ? <img src={imageUrl(top.image_id) ?? ""} alt="" draggable={false} /> : null}
          <span className="mc-deck__stamp" data-kind="like" data-on={hint === "like" || undefined}>
            {t("media:center.act.like")}
          </span>
          <span className="mc-deck__stamp" data-kind="dislike" data-on={hint === "dislike" || undefined}>
            {t("media:center.act.dislike")}
          </span>
          <span className="mc-deck__stamp" data-kind="later" data-on={hint === "later" || undefined}>
            {t("media:center.act.later")}
          </span>
          <div className="mc-deck__text">
            <h3>{top.title}</h3>
            <p className="mc-facts">
              {[
                top.year ? String(top.year) : null,
                t(`media:kind.${top.kind}`),
                ...(top.genres ?? []).slice(0, 2),
              ]
                .filter(Boolean)
                .map((fact) => (
                  <span key={fact}>{fact}</span>
                ))}
            </p>
            {why ? (
              <span className="mc-reason">
                <Icon name="sparkles" size={11} />
                {why.short}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <div className="mc-deck__buttons">
        <button
          type="button"
          className="mc-round"
          data-kind="dislike"
          aria-label={t("media:center.act.dislike")}
          onClick={() => decide("dislike")}
        >
          <Icon name="close" size={26} />
        </button>
        <button
          type="button"
          className="mc-round mc-round--small"
          aria-label={t("media:center.more")}
          onClick={() => open(top)}
        >
          <Icon name="info" size={20} />
        </button>
        <button
          type="button"
          className="mc-round mc-round--small"
          data-kind="later"
          aria-label={t("media:center.act.later")}
          onClick={() => decide("later")}
        >
          <Icon name="bookmark" size={20} />
        </button>
        <button
          type="button"
          className="mc-round"
          data-kind="like"
          aria-label={t("media:center.act.like")}
          onClick={() => decide("like")}
        >
          <Icon name="heart" size={26} />
        </button>
      </div>
    </section>
  );
}
