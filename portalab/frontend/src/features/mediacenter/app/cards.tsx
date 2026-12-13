import { type CSSProperties, useEffect, useId, useState } from "react";
import { useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import {
  type CardPack,
  type CardSetItem,
  type CardsSummary,
  cardImage,
  type MediaCard,
  useCardPool,
  useCardSet,
  useCardSets,
  useMyCards,
  usePacks,
  VARIANTS,
  type Variant,
  variantParts,
} from "../../cards/api";
import { PackOpening, piles, useBoosterLook } from "../../cards/CardBoosters";
import { useCollectsCards } from "../../cards/collects";
import { MediaCardView } from "../../cards/MediaCardView";
import { packBooster, packName } from "../../cards/packBooster";
import { best, signed, useFrameName } from "../../cards/SetPage";
import { BoosterPack } from "../../marketplace/boosters/Boosters";
import { TitleBackdrop } from "./backdrop";
import { Empty, Ghosts, Screen, Section, useBack, useGo } from "./kit";
import { BottomSheet, Chips, Progress } from "./ui";
import "./play.css";
import "./cards.css";

/** Issue 620: the phone app's Mediacards — where my collection stands, my sealed boosters opened on the shop's
 * very stage, my sets as posters, each set's binder in the app. */

const RING = 2 * Math.PI * 44;

function copiesOf(card: MediaCard): number {
  return Object.values(card.owned).reduce<number>((sum, n) => sum + (n ?? 0), 0);
}

function Hero({ mine, packs }: { mine: CardsSummary; packs: number }) {
  const t = useT();
  const format = useFormat();
  const share = mine.cards ? mine.unique / mine.cards : 0;
  return (
    <section className="mc-mcards-hero" aria-label={t("gamification:cards.summary")}>
      <span className="mc-mcards-hero__ring" style={{ "--deck-share": share } as CSSProperties}>
        <svg viewBox="0 0 100 100" aria-hidden="true">
          <circle cx="50" cy="50" r="44" className="mc-mcards-hero__track" />
          <circle
            cx="50"
            cy="50"
            r="44"
            className="mc-mcards-hero__arc"
            strokeDasharray={`${RING * share} ${RING}`}
          />
        </svg>
        <span className="mc-mcards-hero__share">
          <strong>
            {format.number(share < 0.1 ? Math.round(share * 1000) / 10 : Math.round(share * 100))}
            <small> %</small>
          </strong>
          <small>{t("media:center.cards.collected")}</small>
        </span>
      </span>
      <dl className="mc-mcards-hero__figures">
        <div>
          <dt>{t("gamification:cards.stats.cards")}</dt>
          <dd>
            {format.number(mine.unique)}
            <small>/{format.number(mine.cards)}</small>
          </dd>
        </div>
        <div>
          <dt>{t("gamification:cards.stats.sets")}</dt>
          <dd>
            {format.number(mine.sets_started)}
            <small>/{format.number(mine.sets)}</small>
          </dd>
        </div>
        <div>
          <dt>{t("gamification:cards.stats.copies")}</dt>
          <dd>{format.number(mine.copies)}</dd>
        </div>
        <div>
          <dt>{t("media:center.cards.sealed")}</dt>
          <dd>{format.number(packs)}</dd>
        </div>
      </dl>
    </section>
  );
}

/** My sealed boosters as the shop shows them, the same ones in a pile — a tap opens the first on the stage. */
function Boosters({ packs, onOpen }: { packs: CardPack[]; onOpen: (pack: CardPack) => void }) {
  const t = useT();
  const { locale } = useLocaleContext();
  const lookOf = useBoosterLook();
  return (
    <Section title={t("gamification:cards.packs", { count: packs.length })} className="mc-mcards-packs">
      <p className="mc-mcards-packs__hint">
        <Icon name="sparkles" size={14} /> {t("media:center.cards.tapToOpen")}
      </p>
      <ul className="mc-mcards-packs__rail">
        {piles(packs).map((pile, i) => {
          const pack = pile[0] as CardPack;
          return (
            <li key={pack.id} style={{ "--i": Math.min(i, 8) } as CSSProperties}>
              <button
                type="button"
                className="cards-boosters__pack"
                data-booster-look={lookOf(pack)}
                data-pile={pile.length > 1 || undefined}
                onClick={() => onOpen(pack)}
                aria-label={`${t("gamification:cards.pack.open")} — ${packName(t, pack)}${
                  pile.length > 1 ? ` (${t("gamification:cards.pack.pile", { count: pile.length })})` : ""
                }`}
              >
                <BoosterPack booster={packBooster(t, pack, locale)} />
                {pile.length > 1 ? (
                  <span className="cards-boosters__pile" aria-hidden="true">
                    <Icon name="layers" size={14} />
                    {pile.length}
                  </span>
                ) : null}
              </button>
              <span className="mc-mcards-packs__name" aria-hidden="true">
                <strong>{packName(t, pack)}</strong>
                <small>{t("gamification:cards.pack.cards", { count: pack.count })}</small>
              </span>
            </li>
          );
        })}
      </ul>
    </Section>
  );
}

function SetTile({ set }: { set: CardSetItem }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const poster = cardImage(set.poster, "w342");
  const done = set.size > 0 && set.owned >= set.size;
  return (
    <li data-started={set.owned > 0 || undefined}>
      <button
        type="button"
        className="mc-mcards-set"
        aria-label={`${set.name} — ${t("gamification:cards.setLine", { code: set.code, owned: set.owned, size: set.size })}`}
        onClick={() => go(`/app/play/cards/sets/${encodeURIComponent(set.key)}`)}
      >
        <span className="mc-mcards-set__poster">
          {poster ? <img src={poster} alt="" loading="lazy" /> : <Icon name="film" size={26} />}
          <span className="mc-mcards-set__code">{set.code}</span>
          {done ? (
            <span className="mc-mcards-set__done" role="img" aria-label={t("media:center.cards.complete")}>
              <Icon name="check" size={14} />
            </span>
          ) : null}
        </span>
        <strong>{set.name}</strong>
        <span className="mc-mcards-set__meter">
          <Progress percent={(set.owned / Math.max(1, set.size)) * 100} label={set.name} />
          <small>
            {format.number(set.owned)}/{format.number(set.size)}
          </small>
        </span>
      </button>
    </li>
  );
}

/** One page of sets (48): the pages shown one under the other, « more » adds the next. */
function SetsPage({ started, page }: { started: boolean; page: number }) {
  const sets = useCardSets("", started, page);
  return (
    <>
      {(sets.data?.items ?? []).map((set) => (
        <SetTile key={set.key} set={set} />
      ))}
    </>
  );
}

function Sets({ mine }: { mine: CardsSummary | undefined }) {
  const t = useT();
  const [only, setOnly] = useState<"mine" | "all" | null>(null);
  const [pages, setPages] = useState(1);
  const which = only ?? (mine?.sets_started ? "mine" : "all");
  const started = which === "mine";
  const first = useCardSets("", started, 0);
  const total = first.data?.total ?? 0;
  return (
    <Section title={t("media:center.cards.sets")} className="mc-mcards-sets">
      <Chips
        label={t("gamification:cards.view")}
        value={which}
        onChange={(value) => {
          setOnly(value);
          setPages(1);
        }}
        options={[
          { value: "mine", label: t("gamification:cards.mySets") },
          { value: "all", label: t("gamification:cards.allSets") },
        ]}
      />
      {first.isPending ? (
        <Ghosts count={2} />
      ) : !first.data?.items.length ? (
        <Empty
          icon="layers"
          title={t(started ? "gamification:cards.noMySets" : "gamification:cards.noSets")}
        />
      ) : (
        <>
          <ul className="mc-mcards-sets__grid">
            {Array.from({ length: pages }, (_, page) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: a page is its number
              <SetsPage key={page} started={started} page={page} />
            ))}
          </ul>
          {pages * 48 < total ? (
            <button
              type="button"
              className="mc-button mc-mcards-sets__more"
              onClick={() => setPages(pages + 1)}
            >
              {t("media:center.cards.more")}
            </button>
          ) : null}
        </>
      )}
    </Section>
  );
}

/** ``/app/play/cards`` */
export function CardsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const collects = useCollectsCards();
  const summary = useMyCards();
  const packs = (usePacks(collects).data ?? []).filter((p) => !p.opened_at);
  // kept while it is opened: the list loses it as soon as it is
  const [opening, setOpening] = useState<CardPack | null>(null);
  const [typed, setTyped] = useState("");
  const query = useSettled(typed.trim());
  const id = useId();
  return (
    <Screen title={t("nav:nav.cards")} scrolled={scrolled} back="/app/play" className="mc-mcards">
      {summary.data ? (
        <Hero mine={summary.data} packs={packs.length} />
      ) : summary.isPending ? (
        <Ghosts count={1} />
      ) : null}
      <label className="mc-shop__search mc-field mc-mcards-search" htmlFor={`${id}-q`}>
        <span className="mc-sr">{t("gamification:cards.find.label")}</span>
        <Icon name="search" size={18} />
        <input
          id={`${id}-q`}
          type="search"
          value={typed}
          maxLength={64}
          placeholder={t("media:center.cards.find")}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {query ? (
        <Found query={query} />
      ) : (
        <>
          {packs.length ? <Boosters packs={packs} onOpen={setOpening} /> : null}
          {/* which sets first (mine, else all) waits for how many I started */}
          {summary.isPending ? null : <Sets mine={summary.data} />}
        </>
      )}
      {opening ? (
        <PackOpening
          pack={opening}
          onClose={() => setOpening(null)}
          link={{ to: "/app/play/cards", label: t("gamification:cards.toCollection") }}
        />
      ) : null}
    </Screen>
  );
}

// --- a set -------------------------------------------------------------------------------------------------

type Shown = "all" | "owned" | "missing";

/** The versions a card can be had in (as the portal's sheet): owned ones first. */
function versionsOf(card: MediaCard): Variant[] {
  const all = [
    ...VARIANTS.filter((v) =>
      v.startsWith("borderless")
        ? card.kind === "title" && card.rarity !== "common"
        : v.startsWith("showcase")
          ? Boolean(card.set_edition)
          : v === "hd"
            ? card.rarity === "legendary" && Boolean(card.set_edition)
            : true,
    ),
    ...signed(card),
  ];
  const owned = (v: Variant) => (card.owned[v] ?? 0) > 0;
  return [...all.filter(owned), ...all.filter((v) => !owned(v))];
}

function CardSheet({ card, onClose }: { card: MediaCard; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  const frameName = useFrameName();
  const shown = best(card);
  const [variant, setVariant] = useState<Variant>(shown ?? "normal");
  const copies = copiesOf(card);
  const label = (v: Variant) =>
    t(`gamification:cards.variant.${variantParts(v).base}`, {
      edition: card.set_edition ? t(`gamification:cards.edition.${card.set_edition}`) : "",
      genre: t(`gamification:cards.genre.${card.set_genre ?? "drama"}`),
      frame: frameName(variantParts(v).signature ?? ""),
    });
  return (
    <BottomSheet label={card.name} title={card.name} onClose={onClose}>
      <div className="mc-mcards-sheet">
        <div className="mc-mcards-sheet__card">
          <MediaCardView card={card} variant={variant} missing={!(card.owned[variant] ?? 0)} size="lg" />
        </div>
        <p className="mc-mcards-sheet__line">
          <span className="mc-mcards-rarity" data-rarity={card.rarity}>
            {t(`gamification:cards.rarity.${card.rarity}`)}
          </span>
          <span>
            {card.set_name} · #{card.number}
          </span>
          <span>
            {copies ? t("media:center.cards.copies", { count: copies }) : t("media:center.cards.notOwned")}
          </span>
        </p>
        <h3 className="mc-mcards-sheet__title">{t("media:center.cards.versions")}</h3>
        <ul className="mc-mcards-sheet__versions">
          {versionsOf(card).map((v) => {
            const count = card.owned[v] ?? 0;
            return (
              <li key={v}>
                <button
                  type="button"
                  aria-pressed={variant === v}
                  data-owned={count > 0 || undefined}
                  onClick={() => setVariant(v)}
                >
                  <span className="mc-mcards-sheet__thumb" aria-hidden="true">
                    <MediaCardView card={card} variant={v} missing={!count} size="sm" />
                  </span>
                  <span>{label(v)}</span>
                  <small>×{format.number(count)}</small>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </BottomSheet>
  );
}

/** Cards as a binder: the owned ones in colour (their best version), the others as their silhouette. */
function CardGrid({ cards, onPick }: { cards: MediaCard[]; onPick: (card: MediaCard) => void }) {
  return (
    <ul className="mc-mcards-binder__grid">
      {cards.map((card, i) => {
        const variant = best(card);
        const copies = copiesOf(card);
        return (
          <li key={card.id} style={{ "--i": Math.min(i, 24) } as CSSProperties}>
            <button type="button" aria-label={card.name} onClick={() => onPick(card)}>
              <MediaCardView card={card} variant={variant ?? "normal"} missing={!variant} size="sm" />
              {copies > 1 ? <span className="mc-mcards-binder__count">×{copies}</span> : null}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** What is typed, once the typing stops (a search per pause, not per key). */
function useSettled(value: string, ms = 250): string {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/** One search for the cards (as the portal's): the sets of a film or series, the cards by a name, a character,
 * a work — the sets open in the app, a card in its sheet. */
function Found({ query }: { query: string }) {
  const t = useT();
  const format = useFormat();
  const sets = useCardSets(query, false, 0);
  const pool = useCardPool({ q: query, rarity: "", kind: "", country: "", owned: false, page: 0 });
  const [picked, setPicked] = useState<MediaCard | null>(null);
  const items = pool.data?.items ?? [];
  if (sets.isPending || pool.isPending) return <Ghosts count={3} />;
  if (!sets.data?.items.length && !items.length) {
    return <Empty icon="search" title={t("gamification:cards.find.nothing", { query })} />;
  }
  return (
    <>
      {sets.data?.items.length ? (
        <Section
          title={t("gamification:cards.find.sets", { count: format.number(sets.data.total) })}
          className="mc-mcards-sets"
        >
          <ul className="mc-mcards-sets__rail">
            {sets.data.items.slice(0, 12).map((set) => (
              <SetTile key={set.key} set={set} />
            ))}
          </ul>
        </Section>
      ) : null}
      {items.length ? (
        <Section
          title={t("gamification:cards.find.cards", { count: format.number(pool.data?.total ?? 0) })}
          className="mc-mcards-found"
        >
          <CardGrid cards={items.slice(0, 30)} onPick={setPicked} />
        </Section>
      ) : null}
      {picked ? <CardSheet card={picked} onClose={() => setPicked(null)} /> : null}
    </>
  );
}

/** ``/app/play/cards/sets/:key`` — a set's binder: the owned cards in colour, the others as their silhouette. */
export function CardSetView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const { key = "" } = useParams();
  const set = useCardSet(key);
  const back = useBack("/app/play/cards");
  const [shown, setShown] = useState<Shown>("all");
  const [picked, setPicked] = useState<MediaCard | null>(null);
  if (set.isError || (!set.isPending && !set.data)) {
    return (
      <div className="mc-empty mc-empty--page">
        <Icon name="alert" size={32} />
        <p>{t("media:center.cards.failed")}</p>
        <button type="button" className="mc-button" onClick={back}>
          {t("media:center.back")}
        </button>
      </div>
    );
  }
  if (!set.data) return <div className="mc-title mc-title--loading" aria-busy="true" />;
  const data = set.data;
  const poster = cardImage(data.poster, "w342");
  const backdrop = cardImage(data.cards.find((c) => c.set_backdrop)?.set_backdrop ?? data.poster, "w780");
  const cards = data.cards.filter((card) =>
    shown === "all" ? true : shown === "owned" ? best(card) !== null : best(card) === null,
  );
  const share = data.owned / Math.max(1, data.size);
  return (
    <article className="mc-title mc-mcards-set-page" aria-labelledby="mc-mcards-set-name">
      <TitleBackdrop key={data.key} images={backdrop ? [backdrop] : []} blur />
      <div className="mc-title__bar" data-scrolled={scrolled || undefined}>
        <button type="button" className="mc-icon-button" aria-label={t("media:center.back")} onClick={back}>
          <Icon name="chevron-left" size={22} />
        </button>
        <span className="mc-title__bar-name" aria-hidden="true">
          {data.name}
        </span>
        <span className="mc-title__bar-end" />
      </div>
      <header className="mc-mcards-head">
        <span className="mc-mcards-head__poster">
          {poster ? <img src={poster} alt="" /> : <Icon name="film" size={30} />}
        </span>
        <div className="mc-mcards-head__text">
          <span className="mc-mcards-head__code">
            {data.code}
            {data.year ? ` · ${data.year}` : ""}
          </span>
          <h1 id="mc-mcards-set-name">{data.name}</h1>
          <span className="mc-mcards-head__meter">
            <Progress percent={share * 100} label={data.name} />
            <small>
              {t("media:center.cards.owned", {
                owned: format.number(data.owned),
                size: format.number(data.size),
              })}
            </small>
          </span>
        </div>
      </header>
      <div className="mc-mcards-binder">
        <Chips
          label={t("gamification:cards.view")}
          value={shown}
          onChange={setShown}
          options={(["all", "owned", "missing"] as const).map((value) => ({
            value,
            label: t(`media:center.cards.shown.${value}`),
          }))}
        />
        {cards.length ? (
          <CardGrid cards={cards} onPick={setPicked} />
        ) : (
          <Empty icon="layers" title={t("media:center.cards.none")} />
        )}
      </div>
      {picked ? <CardSheet card={picked} onClose={() => setPicked(null)} /> : null}
    </article>
  );
}
