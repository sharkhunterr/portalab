import { type MouseEvent, type ReactNode, useCallback } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useNavigationView } from "../../../shell/nav/NavigationProvider";
import { SafeHtml } from "../../content/SafeHtml";
import { AppTop } from "./home";
import { appPath } from "./links";

/**
 * The phone app's kit (issue 548): what every screen beyond the media is made of, so that they all read and
 * move the same — a screen with its large title and its way back, grouped rows, sections with « see all »,
 * tiles, an empty state, placeholders while loading, pills — and the two ways around: a portal address opened in
 * the app when the app has a screen for it, and what the member may see (their menu, as the server made it).
 */

/** What the member's menu holds (the server leaves out what they may not see or what is switched off). */
export function useAllowed(): (key: string) => boolean {
  const { view } = useNavigationView();
  const keys = new Set<string>();
  for (const group of view.groups ?? []) for (const entry of group.entries) keys.add(entry.key);
  for (const section of view.sections ?? []) {
    for (const entry of section.entries) keys.add(entry.key);
    for (const topic of section.topics) for (const entry of topic.entries) keys.add(entry.key);
  }
  for (const entry of view.personal ?? []) keys.add(entry.key);
  return (key: string) => keys.has(key);
}

/** Go to an address: the app's own screen when it has one, the portal's page otherwise, a site of its own
 * outside (a new tab). */
export function useGo() {
  const navigate = useNavigate();
  return useCallback(
    (url: string | null | undefined) => {
      if (!url) return;
      if (/^https?:\/\//i.test(url)) {
        window.open(url, "_blank", "noopener,noreferrer");
        return;
      }
      const inside = appPath(url);
      if (inside) navigate(inside, { viewTransition: true });
      else if (url.startsWith("/") && !url.startsWith("//")) navigate(url);
    },
    [navigate],
  );
}

/** Back where one came from, or to the screen above when the page was opened straight from a link. */
export function useBack(fallback: string) {
  const navigate = useNavigate();
  return useCallback(() => {
    const index = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (index > 0) navigate(-1);
    else navigate(fallback, { replace: true });
  }, [navigate, fallback]);
}

/** A screen under a tab: its large title, the way back (unless it is the tab itself), what goes under the title. */
export function Screen({
  title,
  scrolled,
  back,
  children,
  top,
  className,
}: {
  title: string;
  scrolled: boolean;
  /** where « back » leads when there is no history (omit on a tab's own screen) */
  back?: string | undefined;
  children: ReactNode;
  /** under the title, in the sticky top (chips, a segmented choice) */
  top?: ReactNode;
  className?: string | undefined;
}) {
  const goBack = useBack(back ?? "/app");
  return (
    <>
      <AppTop scrolled={scrolled} title={title} onBack={back ? goBack : undefined}>
        {top}
      </AppTop>
      <main className={className ? `mc-screen ${className}` : "mc-screen"}>{children}</main>
    </>
  );
}

/** A titled part of a screen, its « see all » on the right. */
export function Section({
  title,
  more,
  onMore,
  children,
  className,
}: {
  title: string;
  more?: string | undefined;
  onMore?: (() => void) | undefined;
  children: ReactNode;
  className?: string | undefined;
}) {
  return (
    <section className={className ? `mc-section ${className}` : "mc-section"} aria-label={title}>
      <header className="mc-section__head">
        <h2 className="mc-row__title">{title}</h2>
        {onMore ? (
          <button type="button" className="mc-link mc-section__more" onClick={onMore}>
            {more}
            <Icon name="chevron-right" size={16} />
          </button>
        ) : null}
      </header>
      {children}
    </section>
  );
}

/** Rows grouped in one rounded card (a list, the settings). */
export function Group({ title, children }: { title?: string | undefined; children: ReactNode }) {
  return (
    <section className="mc-settings" aria-label={title}>
      {title ? <h2 className="mc-row__title">{title}</h2> : null}
      <ul>{children}</ul>
    </section>
  );
}

/** One row: an icon (or a picture), a title, a line under it, something on the right; a tap does something. */
export function Item({
  icon,
  art,
  lead,
  title,
  subtitle,
  meta,
  tone,
  unread,
  external,
  trailing,
  onClick,
  label,
}: {
  icon?: string | undefined;
  /** a picture instead of the icon (a poster, a cover) */
  art?: string | null | undefined;
  /** anything instead of the icon (an avatar, a rank) */
  lead?: ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  meta?: ReactNode;
  tone?: string | undefined;
  unread?: boolean | undefined;
  external?: boolean | undefined;
  /** something of its own on the right, instead of the chevron (a button, a switch) */
  trailing?: ReactNode;
  onClick?: (() => void) | undefined;
  label?: string | undefined;
}) {
  const body = (
    <>
      {lead ? (
        <span className="mc-item__lead">{lead}</span>
      ) : art ? (
        <img className="mc-item__art" src={art} alt="" loading="lazy" />
      ) : icon ? (
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
      ) : null}
      <span className="mc-item__text">
        <span className="mc-item__title">{title}</span>
        {subtitle ? <span className="mc-item__sub">{subtitle}</span> : null}
      </span>
      {meta ? <span className="mc-item__meta">{meta}</span> : null}
      {unread ? <span className="mc-item__dot" aria-hidden="true" /> : null}
    </>
  );
  return (
    <li className="mc-item" data-tone={tone} data-unread={unread || undefined}>
      {onClick ? (
        <button type="button" className="mc-setting mc-item__main" onClick={onClick} aria-label={label}>
          {body}
          {trailing ? null : <Icon name={external ? "external" : "chevron-right"} size={16} />}
        </button>
      ) : (
        <div className="mc-setting mc-item__main">{body}</div>
      )}
      {trailing ? <span className="mc-item__trailing">{trailing}</span> : null}
    </li>
  );
}

/** Square shortcuts, a few in a row. */
export function Tiles({ children, label }: { children: ReactNode; label?: string | undefined }) {
  return (
    <nav className="mc-tiles" aria-label={label}>
      {children}
    </nav>
  );
}

export function Tile({
  icon,
  label,
  hint,
  badge,
  tone,
  onClick,
}: {
  icon: string;
  label: string;
  hint?: string | undefined;
  badge?: number | undefined;
  tone?: string | undefined;
  onClick: () => void;
}) {
  return (
    <button type="button" className="mc-tile" data-tone={tone} onClick={onClick}>
      <span className="mc-tile__icon" aria-hidden="true">
        <Icon name={icon} size={22} />
        {badge ? <span className="mc-tile__badge">{badge > 99 ? "99+" : badge}</span> : null}
      </span>
      <span className="mc-tile__label">{label}</span>
      {hint ? <span className="mc-tile__hint">{hint}</span> : null}
    </button>
  );
}

/** Nothing here (yet): a word, what to do. */
export function Empty({
  icon,
  title,
  hint,
  action,
  page = false,
}: {
  icon: string;
  title: string;
  hint?: string | undefined;
  action?: ReactNode;
  page?: boolean;
}) {
  return (
    <div className={page ? "mc-empty mc-empty--page" : "mc-empty"} role="status">
      <span className="mc-empty__icon" aria-hidden="true">
        <Icon name={icon} size={30} />
      </span>
      <strong>{title}</strong>
      {hint ? <p>{hint}</p> : null}
      {action}
    </div>
  );
}

/** Grey rows while the list comes. */
export function Ghosts({ count = 4, label }: { count?: number; label?: string | undefined }) {
  const t = useT();
  return (
    <ul className="mc-ghosts" aria-busy="true" aria-label={label ?? t("media:center.loading")}>
      {Array.from({ length: count }, (_, i) => `ghost-${i}`).map((key) => (
        <li key={key} className="mc-ghost" />
      ))}
    </ul>
  );
}

/** A small word in a coloured capsule (a state, a kind). */
export function Pill({ tone, children }: { tone?: string | undefined; children: ReactNode }) {
  return (
    <span className="mc-pill" data-tone={tone}>
      {children}
    </span>
  );
}

/** The button floating above the dock (« new ticket », « new proposal »). */
export function Fab({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className="mc-fab" onClick={onClick}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}

/** A text from the portal (a news, a wiki page, an event): its links to the portal open the app's screens. */
export function Prose({ html }: { html: string }) {
  const go = useGo();
  const onClick = (event: MouseEvent<HTMLDivElement>) => {
    const anchor = (event.target as HTMLElement).closest("a");
    const href = anchor?.getAttribute("href");
    if (!href || anchor?.target === "_blank") return;
    if (appPath(href)) {
      event.preventDefault();
      event.stopPropagation();
      go(href);
    }
  };
  return (
    <div className="mc-prose" onClickCapture={onClick}>
      <SafeHtml html={html} />
    </div>
  );
}

/** « 2 hours ago », « in 3 days ». */
export function useAgo() {
  const format = useFormat();
  return (value: string | null | undefined) =>
    value ? format.relative((Date.parse(value) - Date.now()) / 1000) : "";
}
