import { type CSSProperties, useEffect, useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { holdGains } from "../../../shell/header/useHeaderData";
import { registerWidgetComponent, type WidgetProps } from "../../dashboard/widgets/registry";
import { type AdventDoor, type AdventState, useOpenDoor } from "./api";
import "./advent.css";

const FLIP_MS = 900;
const DAY_MS = 86_400_000;

/** The time now, again each minute — so the countdowns move. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" && Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)
  );
}

/** What a door gave, in words (« 20 Coins », « Booster de Noël — in your reserve »). */
function useGiftWords() {
  const t = useT();
  const format = useFormat();
  return (door: AdventDoor): string => {
    const gift = door.gift;
    if (!gift) return "";
    if (gift.kind === "cards") {
      return gift.given
        ? t("gamification:advent.gift.cards", { count: gift.amount })
        : t("gamification:advent.gift.cardsFallback", { amount: format.number(gift.delta) });
    }
    if (gift.kind === "product") {
      const name = gift.label ?? gift.product ?? "";
      return gift.given
        ? t("gamification:advent.gift.product", { name })
        : t("gamification:advent.gift.fallback", { name, amount: format.number(gift.delta) });
    }
    return t("gamification:advent.gift.amount", {
      amount: format.number(gift.delta),
      value: t(`gamification:value.${gift.kind}`),
    });
  };
}

function giftIcon(door: AdventDoor): string {
  if (door.gift?.kind === "cards") return door.gift.given ? "layers" : "coins";
  if (door.gift?.kind === "product") return door.gift.given ? "gift" : "coins";
  return door.gift?.kind === "xp" ? "sparkles" : "coins";
}

/** The days left to Christmas Eve (« J-21 »), none once it is here. */
function daysToChristmas(state: AdventState, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(state.christmas_at) - DAY_MS - now) / DAY_MS));
}

function openable(door: AdventDoor): boolean {
  return door.status === "today" || door.status === "ready";
}

interface DoorProps {
  door: AdventDoor;
  onOpen: (day: number) => void;
  onShow: (day: number) => void;
  opening: number | null;
  selected: boolean;
  big?: boolean;
  mini?: boolean;
}

/** A door: a button while it can be opened (today's glows), its gift once open, shut until its day. */
function Door({ door, onOpen, onShow, opening, selected, big, mini }: DoorProps) {
  const t = useT();
  const format = useFormat();
  const words = useGiftWords();
  const flipping = opening === door.day;
  const label =
    door.status === "opened"
      ? t("gamification:advent.door.opened", { day: door.day, gift: words(door) })
      : door.status === "today"
        ? t("gamification:advent.door.today", { day: door.day })
        : door.status === "ready"
          ? t("gamification:advent.door.ready", { day: door.day })
          : door.status === "missed"
            ? t("gamification:advent.door.missed", { day: door.day })
            : t("gamification:advent.door.locked", { day: door.day });
  const act = () =>
    openable(door) ? onOpen(door.day) : door.status === "opened" ? onShow(door.day) : undefined;
  return (
    <button
      type="button"
      className="advent-door"
      data-status={door.status}
      data-flipping={flipping || undefined}
      data-selected={selected || undefined}
      data-big={big || undefined}
      data-mini={mini || undefined}
      disabled={door.status === "locked" || door.status === "missed" || (opening !== null && !flipping)}
      aria-label={label}
      aria-pressed={door.status === "opened" ? selected : undefined}
      title={label}
      onClick={act}
    >
      <span className="advent-door__inside" aria-hidden="true">
        {door.status === "opened" ? (
          <>
            {mini ? null : <span className="advent-door__day">{door.day}</span>}
            <Icon name={giftIcon(door)} size={mini ? 12 : big ? 26 : 16} />
            {mini || (door.gift?.kind === "product" && door.gift.given) ? null : (
              <span className="advent-door__amount">
                {door.gift?.kind === "cards" && door.gift.given
                  ? `×${format.number(door.gift.amount)}`
                  : `+${format.number(door.gift?.delta ?? 0)}`}
              </span>
            )}
          </>
        ) : (
          <Icon name="sparkles" size={mini ? 12 : 18} />
        )}
      </span>
      <span className="advent-door__leaf" aria-hidden="true">
        <span className="advent-door__number">{door.day}</span>
        {door.status === "locked" && !mini ? <Icon name="snowflake" size={12} /> : null}
        {door.status === "missed" && !mini ? <Icon name="lock" size={12} /> : null}
        {door.status === "today" && !mini ? (
          <span className="advent-door__hint">{t("gamification:advent.open")}</span>
        ) : null}
      </span>
    </button>
  );
}

/** What the door just opened (or the one chosen) holds: its gift and its Christmas word. */
function Reveal({ door }: { door: AdventDoor | undefined }) {
  const t = useT();
  const words = useGiftWords();
  if (!door?.gift) return null;
  return (
    <div className="advent-reveal" data-kind={door.gift.kind}>
      <span className="advent-reveal__icon" aria-hidden="true">
        <Icon name={giftIcon(door)} size={22} />
      </span>
      <div className="advent-reveal__body">
        <p className="advent-reveal__gift">
          <strong>{t("gamification:advent.revealDay", { day: door.day })}</strong> {words(door)}
          {door.gift.kind === "product" && door.gift.given ? (
            <>
              {" "}
              <Link to="/marketplace/reserve">{t("gamification:wheel.reserve")}</Link>
            </>
          ) : null}
          {door.gift.kind === "cards" && door.gift.given ? (
            <>
              {" "}
              <Link to="/cards">{t("gamification:advent.toCards")}</Link>
            </>
          ) : null}
        </p>
        {door.message ? <p className="advent-reveal__word">« {door.message} »</p> : null}
      </div>
    </div>
  );
}

/** The ``n`` doors around today, today's in the middle when it can (a strip for wide, short shapes). */
function around(doors: AdventDoor[], today: number, n: number): AdventDoor[] {
  const start = Math.max(0, Math.min(doors.length - n, today - 1 - Math.floor(n / 2)));
  return doors.slice(start, start + n);
}

function Snow() {
  return (
    <span className="advent__snow" aria-hidden="true">
      {Array.from({ length: 14 }, (_, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: fixed decorative flakes
          key={i}
          style={{ "--flake-x": `${(i * 37) % 100}%`, "--flake-d": `${(i % 5) * 1.3}s` } as CSSProperties}
        />
      ))}
    </span>
  );
}

/**
 * Issue 524: the Advent calendar. ``variant="page"``: the whole calendar (Games, the campaign's page);
 * ``variant="widget"``: fits the dashboard block's shape — one line (today's door and Christmas's count),
 * a small block (today's door, big), a wide and short one (the week's strip), a large one (every door) —
 * chosen by container queries, ``compact`` forcing the one-line form. The server says what a door held
 * only once it is opened; the leaf turns, then the gift and the day's word are said (and spoken).
 */
export function AdventCalendar({
  state,
  variant = "page",
  compact,
}: {
  state: AdventState;
  variant?: "page" | "widget";
  compact?: boolean | undefined;
}) {
  const t = useT();
  const format = useFormat();
  const now = useNow();
  const open = useOpenDoor();
  const [opening, setOpening] = useState<number | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  const doors = state.doors;
  const byDay = new Map(doors.map((d) => [d.day, d]));
  const today = state.today ? byDay.get(state.today) : undefined;
  const left = daysToChristmas(state, now);
  const go = (day: number) => {
    if (open.isPending) return;
    const ms = reducedMotion() ? 150 : FLIP_MS;
    const release = holdGains(ms + 6000); // the header's Coins wait until the leaf turned
    setOpening(day);
    open.mutate(day, {
      onSuccess: () => {
        window.setTimeout(() => {
          setOpening(null);
          setChosen(day);
          release();
        }, ms);
      },
      onError: () => {
        setOpening(null);
        release();
      },
    });
  };
  const shown = chosen ? byDay.get(chosen) : undefined;
  const status =
    state.season === "before"
      ? t("gamification:advent.before", {
          when: format.relative((Date.parse(state.opens_at) - now) / 1000),
        })
      : state.season === "after"
        ? t("gamification:advent.after", { opened: state.opened, days: state.days })
        : left > 0
          ? t("gamification:advent.countdown", { count: left })
          : t("gamification:advent.christmasEve");
  const progress = t("gamification:advent.progress", { opened: state.opened, days: state.days });
  const doorProps = { onOpen: go, onShow: setChosen, opening };
  const head = (
    <header className="advent__head">
      <span className="advent__mark" aria-hidden="true">
        <Icon name="tree-pine" size={20} />
      </span>
      <div className="advent__titles">
        <h3 className="advent__title">{t("gamification:advent.title")}</h3>
        <p className="advent__status">{status}</p>
      </div>
      <p className="advent__progress">
        <Icon name="gift" size={14} />
        {progress}
      </p>
    </header>
  );
  const grid = (
    <ol className="advent__grid" aria-label={t("gamification:advent.title")}>
      {state.order.map((day) => {
        const door = byDay.get(day);
        if (!door) return null;
        return (
          <li key={day} data-day={day}>
            <Door door={door} {...doorProps} selected={chosen === day} big={day === state.days} />
          </li>
        );
      })}
    </ol>
  );
  if (variant === "page") {
    return (
      <section className="advent" data-variant="page" data-season={state.season}>
        <Snow />
        {head}
        {grid}
        <div aria-live="polite" className="advent__live">
          {shown ? <Reveal door={shown} /> : <p className="advent__help">{t("gamification:advent.help")}</p>}
        </div>
        {open.isError ? <p role="alert">{t("gamification:advent.failed")}</p> : null}
      </section>
    );
  }
  const hero = today ? <Door door={today} {...doorProps} selected={chosen === today.day} big /> : null;
  return (
    <div className="advent-host">
      <section
        className="advent"
        data-variant="widget"
        data-compact={compact || undefined}
        data-season={state.season}
      >
        <Snow />
        {/* one line: today's door, what it gave or « open », Christmas's count */}
        <div className="advent__line">
          <Icon name="tree-pine" size={16} />
          <span className="advent__line-text">
            {today
              ? today.status === "opened"
                ? t("gamification:advent.lineOpened", { day: today.day })
                : t("gamification:advent.lineToday", { day: today.day })
              : status}
          </span>
          {today && openable(today) ? (
            <button type="button" className="ds-button advent__line-go" onClick={() => go(today.day)}>
              <Icon name="gift" size={14} />
              {t("gamification:advent.open")}
            </button>
          ) : null}
          {state.season === "open" && left > 0 ? (
            <span className="advent__chip">{t("gamification:advent.short", { left })}</span>
          ) : null}
        </div>
        <div className="advent__block">
          {head}
          <div className="advent__body">
            {hero ? <div className="advent__hero">{hero}</div> : null}
            <ol className="advent__strip" aria-label={t("gamification:advent.week")}>
              {around(doors, state.today ?? 1, 7).map((door) => (
                <li key={door.day}>
                  <Door door={door} {...doorProps} selected={chosen === door.day} mini />
                </li>
              ))}
            </ol>
            {grid}
          </div>
          <div aria-live="polite" className="advent__live">
            {shown ? <Reveal door={shown} /> : today?.status === "opened" ? <Reveal door={today} /> : null}
          </div>
        </div>
        {open.isError ? <p role="alert">{t("gamification:advent.failed")}</p> : null}
      </section>
    </div>
  );
}

function AdventWidget({ payload, compact }: WidgetProps) {
  const state = payload.data as unknown as AdventState | undefined;
  if (!state?.doors || !state.playing) return null;
  return <AdventCalendar state={state} variant="widget" compact={compact} />;
}

registerWidgetComponent("gamification.advent", AdventWidget);
