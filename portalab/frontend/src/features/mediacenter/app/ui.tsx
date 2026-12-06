import { useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import type { MediaCard } from "../../media/api";
import { type Resume, useDragDown } from "../shared";

/**
 * The phone app's building blocks (issue 548): what a page asks of the app (open a title, peek at one), a sheet
 * rising from the bottom, chips, an endless list's sentinel, how far I am in what I started.
 */
export interface AppActions {
  /** open a title's page, its poster flying from the card tapped */
  open: (card: Pick<MediaCard, "id">, from?: HTMLElement | null) => void;
  /** a quick look at a title (a finger held on its card) */
  peek: (card: MediaCard) => void;
}

export const AppContext = createContext<AppActions>({ open: () => {}, peek: () => {} });
export const useApp = () => useContext(AppContext);

/** Open a title's page: its poster becomes the page's (a view transition, where the browser has them). */
export function useOpenTitle() {
  const navigate = useNavigate();
  return (card: Pick<MediaCard, "id">, from?: HTMLElement | null) => {
    const art = from?.querySelector<HTMLElement>(".mc-card__art, img") ?? from ?? null;
    art?.style.setProperty("view-transition-name", "mc-poster");
    navigate(`/app/title/${card.id}`, { viewTransition: true });
  };
}

/** How far I am in what I started: object → percent (the « continue » list). */
export function useProgress() {
  return useQuery({
    queryKey: ["media", "me", "continue"],
    staleTime: 0, // asked again whenever « Continue » shows (back from a player, the app brought back)
    retry: false,
    queryFn: async () => {
      const items = (await api.GET("/api/v1/me/media/continue")).data ?? [];
      const out: Record<string, Resume> = {};
      for (const item of items as {
        object_id: string;
        percent?: number | null;
        resume_position_s?: number;
      }[]) {
        // the server tells a share (0–1); a percent once (0–100) is told as is
        const share = item.percent ?? 0;
        const fraction = share > 1 ? share / 100 : share;
        if (fraction <= 0) continue;
        const at = item.resume_position_s ?? 0;
        out[item.object_id] = {
          percent: fraction * 100,
          left: at > 0 && fraction < 1 ? at / fraction - at : null,
        };
      }
      return out;
    },
  });
}

/** A sheet rising from the bottom over the page; pulled down by its top, the scrim or Escape closes it. */
export function BottomSheet({
  label,
  title,
  onClose,
  children,
  footer,
}: {
  label: string;
  title?: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const t = useT();
  const panel = useRef<HTMLDivElement>(null);
  const drag = useDragDown(panel, onClose);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  // over the whole app whoever opens it (the sticky top bar would hold it in its own layer otherwise)
  const host = document.querySelector<HTMLElement>(".mc[data-variant='app']") ?? document.body;
  return createPortal(
    <div className="mc-sheet mc-bsheet" data-variant="app" role="dialog" aria-modal="true" aria-label={label}>
      <button
        type="button"
        className="mc-sheet__scrim"
        aria-label={t("media:center.close")}
        onClick={onClose}
      />
      <div ref={panel} className="mc-sheet__panel mc-bsheet__panel">
        <div className="mc-bsheet__head" {...drag}>
          <span className="mc-bsheet__grabber" aria-hidden="true" />
          {title ? <h2 className="mc-bsheet__title">{title}</h2> : null}
        </div>
        <div className="mc-bsheet__body">{children}</div>
        {footer ? <div className="mc-bsheet__footer">{footer}</div> : null}
      </div>
    </div>,
    host,
  );
}

/** One choice among a few, as pills. */
export function Chips<T extends string>({
  label,
  options,
  value,
  onChange,
  wrap = false,
}: {
  label: string;
  options: { value: T; label: string; icon?: string | undefined }[];
  value: T;
  onChange: (value: T) => void;
  wrap?: boolean;
}) {
  return (
    <fieldset className="mc-chips" data-wrap={wrap || undefined}>
      <legend className="mc-sr">{label}</legend>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === value}
          className="mc-chip"
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={16} /> : null}
          {option.label}
        </button>
      ))}
    </fieldset>
  );
}

/** The end of an endless list: once in sight, the next page is asked for. */
export function Sentinel({ onVisible, enabled }: { onVisible: () => void; enabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onVisible);
  latest.current = onVisible;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) latest.current();
      },
      { rootMargin: "600px 0px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled]);
  return <div ref={ref} className="mc-sentinel" aria-hidden="true" />;
}

/** A thin bar: how far I got. */
export function Progress({ percent, label }: { percent: number; label?: string | undefined }) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <span
      className="mc-progress"
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-label={label}
    >
      <span style={{ inlineSize: `${value}%` }} />
    </span>
  );
}

/** A colour for a word (a genre tile): the same word, the same hue. */
export function hueOf(word: string): number {
  let hash = 0;
  for (const char of word) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash % 360;
}
