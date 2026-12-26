import { lazy, Suspense, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { adminTexts } from "../../../i18n/bundled";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { announcementTone, isRunning } from "../../../shell/status/portalStatus";
import {
  isTroubled,
  type PortalSignals,
  type ServiceHealth,
  type Signal,
  usePortalSignals,
  useTurn,
} from "../../../shell/status/signals";
import { useHasPermission } from "../../authz/useMyPermissions";
import { UptimeBars } from "../../services/UptimeBars";
import { useMyTickets, useSharedTickets } from "../../support/tickets/api";
import { isActive } from "../../support/tickets/TicketBadges";
import { useGo } from "./kit";
import { ServerPulse } from "./serverPulse";
import { BottomSheet } from "./ui";

// a broadcaster's correction of an announcement: loaded when opened
const AnnouncementSheet = lazy(
  async () => (await Promise.all([import("./announcementSheet"), adminTexts()]))[0],
);

/**
 * The portal's heart in the phone app (issue 548): a small pulse in the top bar — a heart beating while all is
 * well, the danger sign during an incident, a wrench during a maintenance, a warning when services are in
 * trouble, a megaphone while an announcement is shown, with how many (going round them when there are
 * several, the most serious first). Tapped, a sheet tells it all: the heart and its trace, the incidents and
 * where each stands, the maintenances (how far along), the announcements (a broadcaster corrects one from
 * here), the servers (processor, memory, storage — when a server is watched) and the services one by one.
 */
const STEPS = ["investigating", "identified", "monitoring", "resolved"] as const;
const IMPORTANCE: Record<string, number> = { critical: 0, major: 1, minor: 2, internal: 3 };
const STATE_WORDS = ["operational", "degraded", "unavailable", "maintenance", "unknown"];

export function StatusPulse() {
  const t = useT();
  const signals = usePortalSignals();
  const turn = useTurn(signals.signals.length);
  const [open, setOpen] = useState(false);
  const shown = signals.signals[turn] ?? signals.ok;
  const label = signals.signals.length
    ? signals.signals.map((s) => s.label).join(" · ")
    : t("media:center.status.allGood");
  return (
    <>
      <button
        type="button"
        className="mc-pulse"
        data-state={shown.state}
        data-tone={shown.tone}
        aria-label={`${t("media:center.status.title")} — ${label}`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span className="mc-pulse__glyph" key={`${shown.state}-${turn}`}>
          <Icon name={shown.icon} size={18} />
        </span>
        {shown.count ? (
          <span className="mc-pulse__count" aria-hidden="true">
            {shown.count > 9 ? "9+" : shown.count}
          </span>
        ) : null}
      </button>
      {open ? <StatusSheet signals={signals} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

/** The heart's trace: a flat line and a beat, drawn again and again in the state's colour. */
function Trace() {
  const beat = "l6 0 l3 -5 l3 5 l4 0 l3 -18 l4 34 l3 -22 l3 6 l8 0 q5 -8 10 0";
  const path = `M0 24 h28 ${beat} h40 ${beat} h40`;
  return (
    <svg className="mc-status__trace" viewBox="0 0 220 48" preserveAspectRatio="none" aria-hidden="true">
      <path className="mc-status__trace-base" d={path} />
      <path className="mc-status__trace-beam" d={path} pathLength={100} />
    </svg>
  );
}

export function StatusSheet({ signals, onClose }: { signals: PortalSignals; onClose: () => void }) {
  const t = useT();
  const format = useFormat();
  const { now, incidents, week, announcements, services, canRead } = signals;
  const top: Signal = signals.signals[0] ?? signals.ok;
  const headline = signals.signals.length ? top.label : t("media:center.status.allGood");
  const others = signals.signals.slice(1).map((s) => s.label);
  const sorted = [...services].sort(
    (a, b) =>
      Number(isTroubled(b)) - Number(isTroubled(a)) ||
      (IMPORTANCE[a.importance ?? "minor"] ?? 2) - (IMPORTANCE[b.importance ?? "minor"] ?? 2) ||
      a.name.localeCompare(b.name),
  );
  const working = services.filter((s) => s.state === "operational").length;
  const open = useGo();
  const ticketing = useHasPermission("tickets.create");
  const broadcaster = useHasPermission("notifications.broadcast");
  const [editing, setEditing] = useState<(typeof announcements)[number] | null>(null);
  const mine = useMyTickets(ticketing).data ?? [];
  const shared = useSharedTickets(ticketing).data?.items ?? [];
  const buttons = [
    ...(canRead
      ? [
          {
            to: "/services",
            icon: "server",
            label: t("shell:status.services"),
            // issue 622: every service not working as it should — in trouble or in maintenance
            count: services.filter((s) => s.state !== "operational" && s.state !== "unknown").length,
            said: "shell:status.notOperational",
            tone: services.some((s) => s.state === "unavailable") ? "bad" : undefined,
          },
        ]
      : []),
    ...(ticketing
      ? [
          {
            to: "/support",
            icon: "ticket",
            label: t("shell:status.tickets"),
            count: mine.filter((ticket) => isActive(ticket.state)).length + shared.length,
            said: "shell:status.open",
          },
        ]
      : []),
    {
      to: "/incidents",
      icon: "list",
      label: t("shell:status.incidents"),
      count: incidents.length,
      said: "shell:incidents",
      tone: "bad",
    },
  ];
  // issue 620: what the app has a screen for opens in it (an incident, the incidents), the rest on the portal
  const go = (to: string) => {
    onClose();
    open(to);
  };
  return (
    <BottomSheet
      label={t("media:center.status.title")}
      onClose={onClose}
      footer={
        // issue 622: the services, the tickets, the incidents — each with how many need attention
        <div className="mc-bsheet__buttons" data-count={buttons.length}>
          {buttons.map((button) => (
            <button
              key={button.to}
              type="button"
              className="mc-button"
              aria-label={
                button.count ? `${button.label}, ${t(button.said, { count: button.count })}` : undefined
              }
              onClick={() => go(button.to)}
            >
              <Icon name={button.icon} size={17} />
              {button.label}
              {button.count ? (
                <span
                  className="mc-bsheet__count"
                  data-tone={"tone" in button ? button.tone : undefined}
                  aria-hidden="true"
                >
                  {button.count > 99 ? "99+" : button.count}
                </span>
              ) : null}
            </button>
          ))}
        </div>
      }
    >
      <div className="mc-status" data-state={top.state} data-tone={top.tone}>
        <div className="mc-status__hero" role="status">
          <span className="mc-status__heart" aria-hidden="true">
            <span className="mc-status__ring" />
            <span className="mc-status__ring" />
            <Icon name={top.icon} size={34} />
          </span>
          <Trace />
          <h2>{headline}</h2>
          {others.length ? <p className="mc-status__also">{others.join(" · ")}</p> : null}
          <p className="mc-status__when">
            {t("media:center.status.checked", { time: format.time(new Date(now)) })}
          </p>
        </div>

        {incidents.length ? (
          <section className="mc-status__group" aria-label={t("shell:status.incidents")}>
            <h3>{t("shell:status.incidents")}</h3>
            {incidents.map((incident) => {
              const step = STEPS.indexOf(incident.state);
              const last = [...(incident.updates ?? [])].sort((a, b) => b.seq - a.seq)[0];
              return (
                <button
                  key={incident.id}
                  type="button"
                  className="mc-status__card"
                  data-severity={incident.severity}
                  onClick={() => go(`/incidents/${incident.id}`)}
                >
                  <span className="mc-status__card-head">
                    <span className="mc-status__pill">{t(`support:severity.${incident.severity}`)}</span>
                    <small>{format.relative((Date.parse(incident.created_at) - now) / 1000)}</small>
                  </span>
                  <strong>{incident.title}</strong>
                  {last?.message || incident.summary ? (
                    <span className="mc-status__text">{last?.message || incident.summary}</span>
                  ) : null}
                  <ol className="mc-status__steps" aria-label={t(`support:state.${incident.state}`)}>
                    {STEPS.map((s, i) => (
                      <li key={s} data-done={i <= step || undefined} data-current={i === step || undefined}>
                        <span>{t(`support:state.${s}`)}</span>
                      </li>
                    ))}
                  </ol>
                  {incident.services?.length ? (
                    <span className="mc-status__tags">
                      {incident.services.map((service) => (
                        <span key={service.id}>{service.name}</span>
                      ))}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </section>
        ) : null}

        {week.length ? (
          <section className="mc-status__group" aria-label={t("shell:status.maintenance")}>
            <h3>{t("shell:status.maintenance")}</h3>
            {week.map((m) => {
              const on = isRunning(m, now);
              const start = Date.parse(m.starts_at);
              const end = Date.parse(m.ends_at);
              const done = on ? Math.round(((now - start) / Math.max(1, end - start)) * 100) : 0;
              return (
                <div key={m.id} className="mc-status__card" data-maintenance={on ? "running" : "planned"}>
                  <span className="mc-status__card-head">
                    <span className="mc-status__pill">
                      <Icon name="wrench" size={13} />
                      {on ? t("support:maintenance.running") : t("media:center.status.planned")}
                    </span>
                    <small>
                      {on
                        ? t("support:banner.endsIn", { when: format.relative((end - now) / 1000) })
                        : format.relative((start - now) / 1000)}
                    </small>
                  </span>
                  <strong>{m.title}</strong>
                  {m.description ? <span className="mc-status__text">{m.description}</span> : null}
                  {on ? (
                    <span
                      className="mc-status__bar"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={done}
                      aria-label={t("media:center.status.elapsed", { percent: done })}
                    >
                      <span style={{ inlineSize: `${done}%` }} />
                    </span>
                  ) : null}
                  <small className="mc-status__range">
                    {format.dateTime(m.starts_at)} → {format.time(m.ends_at)}
                  </small>
                </div>
              );
            })}
          </section>
        ) : null}

        {announcements.length ? (
          <section className="mc-status__group" aria-label={t("shell:status.announcements")}>
            <h3>{t("shell:status.announcements")}</h3>
            {announcements.map((a) => {
              const inner = (
                <>
                  <strong>{a.title}</strong>
                  {a.body ? <span className="mc-status__text">{a.body.split("\n")[0]}</span> : null}
                  {a.banner_until ? (
                    <small>{t("shell:status.until", { when: format.dateTime(a.banner_until) })}</small>
                  ) : null}
                </>
              );
              const link = a.link;
              const card = link ? (
                <button
                  key={a.id}
                  type="button"
                  className="mc-status__card"
                  data-tone={announcementTone(a.tone)}
                  onClick={() => go(link)}
                >
                  {inner}
                </button>
              ) : (
                <div key={a.id} className="mc-status__card" data-tone={announcementTone(a.tone)}>
                  {inner}
                </div>
              );
              return broadcaster ? (
                <div key={a.id} className="mc-status__editable">
                  {card}
                  <button
                    type="button"
                    className="mc-status__edit"
                    aria-label={`${t("media:center.status.editAnnouncement")} — ${a.title}`}
                    onClick={() => setEditing(a)}
                  >
                    <Icon name="edit" size={16} />
                  </button>
                </div>
              ) : (
                card
              );
            })}
          </section>
        ) : null}

        <ServerPulse enabled={canRead} />

        {canRead && services.length ? (
          <section className="mc-status__group" aria-label={t("shell:status.services")}>
            <h3>
              {t("shell:status.services")}
              <small>
                {t("media:center.status.working", {
                  count: working,
                  total: services.length,
                })}
              </small>
            </h3>
            <ul className="mc-status__services">
              {sorted.map((service) => (
                <ServiceRow key={service.id} service={service} />
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      {editing ? (
        <Suspense fallback={null}>
          <AnnouncementSheet announcement={editing} onClose={() => setEditing(null)} />
        </Suspense>
      ) : null}
    </BottomSheet>
  );
}

function ServiceRow({ service }: { service: ServiceHealth }) {
  const t = useT();
  const format = useFormat();
  // operational, degraded, unavailable, maintenance or unknown — an internal service in trouble stays muted
  const state =
    service.state === "operational"
      ? "ok"
      : isTroubled(service)
        ? service.state === "degraded"
          ? "slow"
          : "trouble"
        : service.state;
  return (
    <li className="mc-status__service" data-state={state}>
      <span className="mc-status__dot" aria-hidden="true" />
      <span className="mc-status__service-name">{service.name}</span>
      <small>
        {state === "ok" && typeof service.availability === "number"
          ? format.percent(service.availability)
          : t(`media:center.status.state.${STATE_WORDS.includes(service.state) ? service.state : "unknown"}`)}
      </small>
      {/* issue 620: its last day, hour by hour, as on the portal's services page */}
      <UptimeBars serviceId={service.id} hours={24} />
    </li>
  );
}
