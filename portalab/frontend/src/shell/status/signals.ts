import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../api/client";
import { systemPrefersReducedMotion } from "../../design-system/a11y/motion";
import { useT } from "../../i18n/hooks/useT";
import { useNavigationView } from "../nav/NavigationProvider";
import {
  ANNOUNCEMENT_ICONS,
  type AnnouncementBanner,
  type AnnouncementTone,
  announcementTone,
  DAY,
  isRunning,
  type Maintenance,
  type OpenIncident,
  upcoming,
  useAnnouncementBanners,
  useMaintenances,
  useOpenIncidents,
} from "./portalStatus";
import { useNow } from "./StatusBanner";

/**
 * 027: the portal's state as signals — what the header's status button and the phone app's heart (issue 548)
 * both show: the open incidents, the maintenances running (or the day before), the services in trouble, the
 * announcements shown, the most serious first. Read once, shared by both.
 */
const WEEK = 7 * DAY;
export const SIGNAL_ICONS = {
  ok: "heart",
  incident: "alert",
  maintenance: "wrench",
  degraded: "warning",
  announcement: "megaphone",
  planned: "wrench",
} as const;
export type SignalState = keyof typeof SIGNAL_ICONS;
// the strongest tone among the announcements gives the icon and its colour
const TONE_RANK: AnnouncementTone[] = ["critical", "warning", "success", "info"];
// how long each signal stays when the icon goes round them: the first (the most serious) twice as long
const STEP = 2400;

export interface Signal {
  state: SignalState;
  count: number;
  label: string;
  icon: string;
  tone?: AnnouncementTone;
}

export interface ServiceHealth {
  id: string;
  name: string;
  state: string;
  since?: string | null;
  availability?: number | null;
  importance?: string | null;
  link?: string | null;
  degrades_portal?: boolean;
}

export interface PortalSignals {
  now: number;
  /** the member may read the services' health (``health.services`` in their menu) */
  canRead: boolean;
  incidents: OpenIncident[];
  /** the maintenances of the coming week (running or not) */
  week: Maintenance[];
  announcements: AnnouncementBanner[];
  services: ServiceHealth[];
  troubled: number;
  signals: Signal[];
  /** all is well: the heart */
  ok: Signal;
  /** nothing at all to tell (no incident, maintenance, announcement nor service watched) */
  empty: boolean;
}

export function motionReduced(): boolean {
  return document.documentElement.dataset.motion === "none" || systemPrefersReducedMotion();
}

/** Which signal shows now: the first, then each in turn when there are several. */
export function useTurn(length: number): number {
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (length < 2 || motionReduced()) {
      setTurn(0);
      return;
    }
    const at = turn % length;
    const timer = window.setTimeout(() => setTurn((at + 1) % length), at === 0 ? STEP * 2 : STEP);
    return () => window.clearTimeout(timer);
  }, [turn, length]);
  return length ? turn % length : 0;
}

/** Services whose alerting rule leaves them out of the portal's health (internal ones) do not count. */
export function isTroubled(service: ServiceHealth): boolean {
  return (
    service.degrades_portal !== false && (service.state === "unavailable" || service.state === "degraded")
  );
}

export function usePortalSignals(): PortalSignals {
  const t = useT();
  const now = useNow();
  const { view } = useNavigationView();
  const canRead = view.groups.some((g) => g.entries.some((e) => e.key === "health.services"));
  const open = useOpenIncidents();
  const windows = useMaintenances();
  const banners = useAnnouncementBanners();
  const health = useQuery({
    queryKey: ["shell", "health-summary"],
    enabled: canRead,
    retry: false,
    refetchInterval: 60_000,
    queryFn: async () =>
      ((await api.GET("/api/v1/services/health")).data as unknown as { items: ServiceHealth[] }).items,
  });
  const incidents = Array.isArray(open.data) ? open.data : [];
  const week = upcoming(windows.data, WEEK, now);
  const running = week.filter((m) => isRunning(m, now));
  const soon = week.filter((m) => !isRunning(m, now) && Date.parse(m.starts_at) - now < DAY);
  const announcements = Array.isArray(banners.data) ? banners.data : [];
  const services = Array.isArray(health.data) ? health.data : [];
  const troubled = services.filter(isTroubled).length;
  const strongest =
    TONE_RANK.find((tone) => announcements.some((a) => announcementTone(a.tone) === tone)) ?? "info";
  const signals: Signal[] = [
    incidents.length
      ? {
          state: "incident" as const,
          count: incidents.length,
          label: t("shell:incidents", { count: incidents.length }),
        }
      : null,
    running.length
      ? {
          state: "maintenance" as const,
          count: running.length,
          label: t("shell:status.maintenanceRunning", { count: running.length }),
        }
      : null,
    troubled
      ? {
          state: "degraded" as const,
          count: troubled,
          label: t("shell:health.degraded", { count: troubled }),
        }
      : null,
    announcements.length
      ? {
          state: "announcement" as const,
          count: announcements.length,
          label: t("shell:status.announcementsShown", { count: announcements.length }),
          tone: strongest,
        }
      : null,
    soon.length
      ? {
          state: "planned" as const,
          count: soon.length,
          label: t("shell:status.maintenancePlanned", { count: soon.length }),
        }
      : null,
  ]
    .filter((s): s is NonNullable<typeof s> => s !== null)
    .map((s) => ({ ...s, icon: "tone" in s && s.tone ? ANNOUNCEMENT_ICONS[s.tone] : SIGNAL_ICONS[s.state] }));
  return {
    now,
    canRead,
    incidents,
    week,
    announcements,
    services,
    troubled,
    signals,
    ok: { state: "ok", count: 0, label: t("shell:health.ok"), icon: SIGNAL_ICONS.ok },
    empty: !incidents.length && !week.length && !announcements.length && !services.length,
  };
}
