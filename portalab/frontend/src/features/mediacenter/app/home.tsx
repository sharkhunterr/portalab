import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Avatar } from "../../../design-system/components/Avatar";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useSite } from "../../../shell/site/site";
import { useMe } from "../../auth/useAuth";
import { imageUrl, type MediaCard, useShelf } from "../../media/api";
import { Facts, usePrimary } from "../shared";
import { Bell } from "./inbox";
import { LevelRing, useCoins, useLevel, useLevelGained } from "./level";
import { StatusPulse } from "./StatusPulse";

// --- the phone's top: who is here, the way out -----------------------------------------------------------
function greetingKey(hour: number): string {
  if (hour < 5) return "night";
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

export function AppTop({
  scrolled,
  title,
  onBack,
  children,
}: {
  scrolled: boolean;
  title?: string | undefined;
  /** a page under a tab (my statistics): the way back to it */
  onBack?: (() => void) | undefined;
  children?: ReactNode;
}) {
  const t = useT();
  const navigate = useNavigate();
  const site = useSite();
  const me = useMe().data;
  const name = me ? (me.display_name ?? me.login) : null;
  const format = useFormat();
  const level = useLevel();
  const coins = useCoins(level ? level.coins : null);
  const gained = useLevelGained(level ? level.level : null);
  return (
    <header
      className="mc-top mc-apptop"
      data-scrolled={scrolled || undefined}
      data-titled={title ? true : undefined}
    >
      <div className="mc-apptop__bar">
        {title ? (
          <span className="mc-apptop__titled">
            {onBack ? (
              <button
                type="button"
                className="mc-icon-button"
                aria-label={t("media:center.back")}
                onClick={onBack}
              >
                <Icon name="chevron-left" size={22} />
              </button>
            ) : null}
            <h1 className="mc-apptop__title">{title}</h1>
          </span>
        ) : (
          <button
            type="button"
            className="mc-hello"
            aria-label={
              level
                ? `${t("media:center.me.open")} — ${t("media:center.me.level", { level: level.level })}, ${t("media:center.me.coins", { count: level.coins })}`
                : t("media:center.me.open")
            }
            onClick={() => navigate("/app/me", { viewTransition: true })}
          >
            {me && name ? (
              <span className="mc-hello__face" data-level={level ? true : undefined}>
                {level ? (
                  <LevelRing level={level.level} ratio={level.ratio} className="mc-hello__ring" />
                ) : null}
                <Avatar
                  name={name}
                  userId={me.id}
                  src={me.has_avatar ? `/api/v1/users/${me.id}/avatar` : null}
                  size="md"
                  decorative
                />
                {level ? (
                  <span className="mc-hello__level" data-gained={gained || undefined}>
                    {level.level}
                  </span>
                ) : null}
              </span>
            ) : site.logo ? (
              <img src={site.logo} alt="" />
            ) : (
              <Icon name="sparkles" size={22} />
            )}
            <span className="mc-hello__text">
              <small>
                <span className="mc-hello__site">{site.name}</span>
                {level ? (
                  <span className="mc-hello__coins" data-rising={coins.rising || undefined}>
                    <Icon name="coins" size={12} />
                    {format.number(coins.value)}
                  </span>
                ) : null}
              </small>
              <strong>
                {name
                  ? t(`media:center.greeting.${greetingKey(new Date().getHours())}`, { name })
                  : site.name}
              </strong>
            </span>
          </button>
        )}
        <span className="mc-top__end">
          <button
            type="button"
            className="mc-icon-button"
            aria-label={t("media:center.search.open")}
            onClick={() => navigate("/app/search", { viewTransition: true })}
          >
            <Icon name="search" size={20} />
          </button>
          <Bell />
          <StatusPulse />
        </span>
      </div>
      {children}
    </header>
  );
}

// --- the phone's banner: the newest titles as cards, the neighbours peeking -----------------------------
const AUTO_MS = 7000;

export function AppHero({
  kind,
  onOpen,
  lead,
}: {
  /** issue 659: the kinds ticked (``movie,series``), none for all of them */
  kind?: string | undefined;
  onOpen: (card: MediaCard, from: HTMLElement) => void;
  /** issue 659: what comes first, over the banner's glow (the portal's alert) — its glow reaches the top still */
  lead?: ReactNode;
}) {
  const t = useT();
  const primaryOf = usePrimary(true);
  const shelf = useShelf("new", kind);
  const slides = useMemo(
    () =>
      ((shelf.data?.items ?? []) as MediaCard[])
        .filter((c) => c.image_id && c.available !== false)
        .slice(0, 8),
    [shelf.data],
  );
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [tick, setTick] = useState(0);
  // a finger on the banner holds it: no slide moves under it, nor right after
  const heldUntil = useRef(0);
  const hold = () => {
    heldUntil.current = Date.now() + AUTO_MS;
  };

  const pitch = useCallback(() => {
    const el = track.current;
    const all = el?.querySelectorAll<HTMLElement>(".mc-slide");
    if (!el || !all?.length) return 1;
    return all.length > 1 && all[0] && all[1] ? all[1].offsetLeft - all[0].offsetLeft : el.clientWidth;
  }, []);
  const go = useCallback(
    (next: number) => track.current?.scrollTo({ left: next * pitch(), behavior: "smooth" }),
    [pitch],
  );
  const onScroll = () => {
    const el = track.current;
    if (!el) return;
    const next = Math.max(0, Math.min(slides.length - 1, Math.round(el.scrollLeft / pitch())));
    setIndex((current) => (current === next ? current : next));
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick re-arms the timer after a hold
  useEffect(() => {
    if (slides.length < 2) return;
    const timer = window.setTimeout(() => {
      if (Date.now() < heldUntil.current) setTick((n) => n + 1);
      else go((index + 1) % slides.length);
    }, AUTO_MS);
    return () => window.clearTimeout(timer);
  }, [index, slides.length, go, tick]);

  // a new section starts on its first title
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new section resets the banner
  useEffect(() => {
    setIndex(0);
    track.current?.scrollTo({ left: 0 });
  }, [kind]);

  const active = slides[Math.min(index, slides.length - 1)] ?? slides[0];
  if (!active) return lead ? <div className="mc-hero-lead">{lead}</div> : null;
  const ambient = imageUrl(active.image_id);
  const primary = primaryOf(active);
  return (
    <section className="mc-carousel" aria-roledescription="carousel" aria-label={t("media:center.row.new")}>
      <div className="mc-ambient" aria-hidden="true">
        {ambient ? <img key={ambient} src={ambient} alt="" /> : null}
      </div>
      {lead ? <div className="mc-hero-lead">{lead}</div> : null}
      <div
        ref={track}
        className="mc-carousel__track"
        onScroll={onScroll}
        onPointerDown={hold}
        onTouchStart={hold}
        onWheel={hold}
      >
        {slides.map((card, i) => (
          <button
            key={card.id}
            type="button"
            className="mc-slide"
            data-kind={card.kind}
            data-active={i === index || undefined}
            aria-label={card.title}
            aria-current={i === index || undefined}
            onClick={(event) => (i === index ? onOpen(card, event.currentTarget) : go(i))}
          >
            <img src={imageUrl(card.image_id) ?? ""} alt="" decoding="async" />
            <span className="mc-slide__badge">{t("media:center.newBadge")}</span>
          </button>
        ))}
      </div>
      <div className="mc-caption" key={active.id}>
        <h2>{active.title}</h2>
        <Facts card={active} />
        <div className="mc-caption__actions">
          {primary ? (
            <button type="button" className="mc-button mc-button--primary" onClick={primary.run}>
              <Icon name={primary.icon} size={18} />
              {primary.label}
            </button>
          ) : null}
          <button
            type="button"
            className="mc-button"
            onClick={(event) => onOpen(active, event.currentTarget)}
          >
            <Icon name="info" size={18} />
            {t("media:center.more")}
          </button>
        </div>
      </div>
      <div className="mc-carousel__dots">
        {slides.map((card, i) => (
          <button
            key={card.id}
            type="button"
            aria-label={card.title}
            aria-current={i === index || undefined}
            onClick={() => {
              hold();
              go(i);
            }}
          >
            {i === index ? <span key={`${index}-${tick}`} /> : null}
          </button>
        ))}
      </div>
    </section>
  );
}
