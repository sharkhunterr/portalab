import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { useHasPermission } from "../../authz/useMyPermissions";
import type { StreamStarted } from "../player/api";

/** Issue 553 — live TV: the media server's channels, what they show, and a channel's stream. */
export type LiveGuide = components["schemas"]["LiveGuideOut"];
export type LiveChannel = components["schemas"]["LiveChannelOut"];
export type LiveAiring = components["schemas"]["LiveAiringOut"];

/** The channels and their airings — asked again every minute (what is on air moves on). */
export function useLiveGuide() {
  const may = useHasPermission("media.play");
  return useQuery({
    queryKey: ["media", "live"],
    enabled: may,
    staleTime: 30_000,
    refetchInterval: 60_000,
    queryFn: async () => (await api.GET("/api/v1/media/live")).data as LiveGuide,
  });
}

export async function startLive(channel: string, quality: string): Promise<StreamStarted> {
  const { data } = await api.POST("/api/v1/media/live/{channel}/start", {
    params: { path: { channel } },
    body: { quality },
  });
  if (!data) throw new Error("empty stream");
  return data;
}

/** A channel's logo or an airing's picture, served by the portal. */
export function liveImage(ref: string): string {
  return `/api/v1/media/live/image?ref=${encodeURIComponent(ref)}`;
}

/** What a channel shows at ``now``, and what comes after. */
export function onAir(
  channel: LiveChannel,
  now: number,
): { current: LiveAiring | undefined; next: LiveAiring | undefined } {
  const current = channel.airings.find((a) => Date.parse(a.begins_at) <= now && now < Date.parse(a.ends_at));
  const next = channel.airings.find(
    (a) => Date.parse(a.begins_at) >= (current ? Date.parse(current.ends_at) : now),
  );
  return { current, next };
}

/** How far ``airing`` is at ``now`` (0 to 1). */
export function shareOf(airing: LiveAiring, now: number): number {
  const start = Date.parse(airing.begins_at);
  const end = Date.parse(airing.ends_at);
  return end > start ? Math.min(1, Math.max(0, (now - start) / (end - start))) : 0;
}

/** An airing's name as a guide says it: « Tintin · S01E03 — Le Crabe aux pinces d'or », or the film's. */
export function airingName(airing: LiveAiring): { title: string; sub: string | null } {
  if (airing.kind === "episode" && airing.series) {
    return { title: airing.series, sub: [airing.label, airing.title].filter(Boolean).join(" — ") || null };
  }
  return { title: airing.title, sub: airing.year ? String(airing.year) : null };
}

/** The guide's clock: what is on air moves on (every ``every`` ms). */
export function useNow(every = 30_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), every);
    return () => window.clearInterval(timer);
  }, [every]);
  return now;
}
