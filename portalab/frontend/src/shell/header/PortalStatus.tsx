import * as PopoverPrimitive from "@radix-ui/react-popover";
import { useState } from "react";
import { Link } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { AnnouncementDialog } from "../status/AnnouncementDialog";
import { type AnnouncementBanner, announcementTone, isRunning } from "../status/portalStatus";
import { usePortalSignals, useTurn } from "../status/signals";

/**
 * 027: the control center — the portal's state at a glance in the header: a heart beating while all is
 * well, the danger sign during an incident, a wrench during (or the day before) a maintenance, a warning
 * when services are in trouble, a megaphone in the announcement's colour while one is shown, with how many.
 * When several are going on at once, the icon goes round them, the most serious first and longest (just
 * the most serious when motion is reduced). Pressed, a small window under it tells the details: the open
 * incidents (severity, step, since when), the maintenances of the week (running or when), the
 * announcements shown (even those a member closed), the services in trouble, and the way to the status and
 * incidents pages.
 */
export function ControlCenterButton() {
  const t = useT();
  const format = useFormat();
  const {
    now,
    canRead,
    incidents,
    week,
    announcements,
    services: items,
    troubled,
    signals,
    ok,
    empty,
  } = usePortalSignals();
  const turn = useTurn(signals.length);
  // issue 638: an announcement pressed here opens whole (the popover closes, the dialog stays)
  const [reading, setReading] = useState<AnnouncementBanner | null>(null);
  if (empty) return null;
  const top = signals[0] ?? ok;
  const shown = signals[turn] ?? ok;
  const label = signals.length ? signals.map((s) => s.label).join(" · ") : ok.label;
  return (
    <>
      <PopoverPrimitive.Root>
        <PopoverPrimitive.Trigger asChild>
          <button
            type="button"
            className="ds-button ds-button--ghost ds-button--icon shell-health"
            data-state={shown.state}
            data-tone={shown.tone}
            data-turns={signals.length > 1 ? "true" : undefined}
            aria-label={label}
            title={label}
          >
            {/* a new key on each turn: the icon comes in again */}
            <span className="shell-health__glyph" key={`${shown.state}-${turn}`}>
              <Icon name={shown.icon} />
            </span>
            {shown.count ? (
              <span className="shell-health__count" aria-hidden="true">
                {shown.count > 99 ? "99+" : shown.count}
              </span>
            ) : null}
          </button>
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Content
            className="ds-popover shell-status"
            data-state-tone={top.state}
            data-tone={top.tone}
            aria-label={t("shell:status.title")}
            sideOffset={6}
            align="end"
            collisionPadding={12}
          >
            <p className="shell-status__head">
              <span className="shell-status__badge" aria-hidden="true">
                <Icon name={top.icon} size={18} />
              </span>
              <span>
                <small>{t("shell:status.title")}</small>
                <strong>{top.label}</strong>
                {signals.length > 1 ? (
                  <span className="shell-status__also">
                    {signals
                      .slice(1)
                      .map((s) => s.label)
                      .join(" · ")}
                  </span>
                ) : null}
              </span>
            </p>

            {incidents.length ? (
              <section className="shell-status__group">
                <h3>{t("shell:status.incidents")}</h3>
                <ul>
                  {incidents.map((incident) => (
                    <li key={incident.id}>
                      <PopoverPrimitive.Close asChild>
                        <Link
                          to={`/incidents/${incident.id}`}
                          className="shell-status__item"
                          data-severity={incident.severity}
                        >
                          <span className="shell-status__dot" aria-hidden="true" />
                          <span className="shell-status__text">
                            <strong>{incident.title}</strong>
                            <small>
                              {[
                                t(`support:severity.${incident.severity}`),
                                t(`support:state.${incident.state}`),
                                format.relative((Date.parse(incident.created_at) - now) / 1000),
                              ].join(" · ")}
                            </small>
                          </span>
                          <Icon name="chevron-right" size={14} />
                        </Link>
                      </PopoverPrimitive.Close>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {week.length ? (
              <section className="shell-status__group">
                <h3>{t("shell:status.maintenance")}</h3>
                <ul>
                  {week.map((m) => {
                    const on = isRunning(m, now);
                    return (
                      <li key={m.id}>
                        <PopoverPrimitive.Close asChild>
                          <Link
                            to="/incidents"
                            className="shell-status__item"
                            data-maintenance={on ? "running" : "planned"}
                          >
                            <span className="shell-status__dot" aria-hidden="true" />
                            <span className="shell-status__text">
                              <strong>{m.title}</strong>
                              <small>
                                {on
                                  ? `${t("support:maintenance.running")} · ${t("support:banner.endsIn", {
                                      when: format.relative((Date.parse(m.ends_at) - now) / 1000),
                                    })}`
                                  : `${format.dateTime(m.starts_at)} → ${format.time(m.ends_at)}`}
                              </small>
                            </span>
                            <Icon name="chevron-right" size={14} />
                          </Link>
                        </PopoverPrimitive.Close>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {announcements.length ? (
              <section className="shell-status__group">
                <h3>{t("shell:status.announcements")}</h3>
                <ul>
                  {announcements.map((a) => {
                    const tone = announcementTone(a.tone);
                    const content = (
                      <>
                        <span className="shell-status__dot" aria-hidden="true" />
                        <span className="shell-status__text">
                          <strong>{a.title}</strong>
                          <small>
                            {[
                              a.body ? a.body.split("\n")[0] : null,
                              a.banner_until
                                ? t("shell:status.until", { when: format.dateTime(a.banner_until) })
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </small>
                        </span>
                      </>
                    );
                    return (
                      <li key={a.id}>
                        <PopoverPrimitive.Close asChild>
                          <button
                            type="button"
                            className="shell-status__item"
                            data-tone={tone}
                            aria-haspopup="dialog"
                            onClick={() => setReading(a)}
                          >
                            {content}
                            {a.link ? (
                              <span className="shell-status__link" title={t("notifications:banner.hasLink")}>
                                <Icon name="link" size={14} />
                                <span className="visually-hidden">{t("notifications:banner.hasLink")}</span>
                              </span>
                            ) : null}
                            <Icon name="chevron-right" size={14} />
                          </button>
                        </PopoverPrimitive.Close>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}

            {canRead && items.length ? (
              <section className="shell-status__group">
                <h3>{t("shell:status.services")}</h3>
                <PopoverPrimitive.Close asChild>
                  <Link
                    to="/services"
                    className="shell-status__item"
                    data-services={troubled ? "trouble" : "ok"}
                  >
                    <span className="shell-status__dot" aria-hidden="true" />
                    <span className="shell-status__text">
                      <strong>
                        {troubled ? t("shell:health.degraded", { count: troubled }) : t("shell:health.ok")}
                      </strong>
                    </span>
                    <Icon name="chevron-right" size={14} />
                  </Link>
                </PopoverPrimitive.Close>
              </section>
            ) : null}

            <footer className="shell-status__foot">
              {canRead ? (
                <PopoverPrimitive.Close asChild>
                  <Link to="/services">{t("shell:status.allServices")}</Link>
                </PopoverPrimitive.Close>
              ) : null}
              <PopoverPrimitive.Close asChild>
                <Link to="/incidents">{t("shell:status.allIncidents")}</Link>
              </PopoverPrimitive.Close>
            </footer>
          </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      <AnnouncementDialog announcement={reading} onClose={() => setReading(null)} />
    </>
  );
}
