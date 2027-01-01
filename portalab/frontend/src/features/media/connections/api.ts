import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { useAttention } from "../../../shell/nav/attention";

/** Issue 682 — from where and with what members watch, the disk their requests take, a member among the others. */
export type Place = components["schemas"]["PlayPlaceOut"];
export type PlayMap = components["schemas"]["PlayMapOut"];
export type Device = components["schemas"]["DeviceOut"];
export type WatchItem = components["schemas"]["WatchItemOut"];
export type StorageStats = components["schemas"]["StorageOut"];
export type Figure = components["schemas"]["FigureOut"];
export type Standing = components["schemas"]["StandingOut"];

/** An answer without what it should hold is no answer: the page goes on without that part. */
const whole = <T extends object>(data: T | undefined, key: keyof T): T | null => (data?.[key] ? data : null);

const DEVICES = ["media", "devices"] as const;
const MINUTE = 60_000;

/** The new devices to recognise: the badge of « Media accounts » and of the ways to it. */
export const useDevicesWaiting = () => useAttention().counts["media.accounts"] ?? 0;

export function useMyDevices() {
  return useQuery({
    queryKey: DEVICES,
    retry: false,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/me/media/devices");
      return Array.isArray(data) ? data : [];
    },
  });
}

export function useDeviceAnswer() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ device, verdict }: { device: string; verdict: "mine" | "not_mine" }) => {
      const { error } = await api.PUT("/api/v1/me/media/devices/{device}", {
        params: { path: { device } },
        body: { verdict },
      });
      if (error) throw error;
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: DEVICES }),
        client.invalidateQueries({ queryKey: ["shell", "attention"] }), // its badge
      ]),
  });
}

export function usePlayMap(scope: "me" | "household", period: string) {
  return useQuery({
    queryKey: ["media", "insights", "map", scope, period],
    staleTime: MINUTE,
    queryFn: async () =>
      whole(
        (await api.GET("/api/v1/media/insights/map", { params: { query: { scope, period } } })).data,
        "places",
      ),
  });
}

export function useStorage(scope: "me" | "household" | "all", period: string, enabled = true) {
  return useQuery({
    queryKey: ["media", "insights", "storage", scope, period],
    enabled,
    staleTime: MINUTE,
    queryFn: async () =>
      whole(
        (await api.GET("/api/v1/media/insights/storage", { params: { query: { scope, period } } })).data,
        "requests",
      ),
  });
}

export function useVersus(period: string, category: string, enabled = true) {
  return useQuery({
    queryKey: ["media", "insights", "versus", period, category],
    enabled,
    staleTime: MINUTE,
    queryFn: async () =>
      whole(
        (await api.GET("/api/v1/media/insights/versus", { params: { query: { period, category } } })).data,
        "figures",
      ),
  });
}

export const WATCH_KEY = ["admin", "board", "watch"] as const;

export function useWatch(enabled = true) {
  return useQuery({
    queryKey: WATCH_KEY,
    enabled,
    retry: false,
    refetchInterval: MINUTE,
    queryFn: async () =>
      whole((await api.GET("/api/v1/admin/media/watch")).data, "tools") ?? { items: [], tools: [] },
  });
}

export type WatchedMember = components["schemas"]["WatchedMemberOut"];

export function useWatchedMembers() {
  return useQuery({
    queryKey: [...WATCH_KEY, "members"],
    retry: false,
    queryFn: async () => (await api.GET("/api/v1/admin/media/watch/members")).data ?? [],
  });
}

/** Every alert behind a line, asked once it is unfolded. */
export function useAlertsOf(key: string) {
  return useQuery({
    queryKey: [...WATCH_KEY, "alerts", key],
    retry: false,
    queryFn: async () =>
      (await api.GET("/api/v1/admin/media/watch/{key}/alerts", { params: { path: { key } } })).data ?? [],
  });
}

export function useSettle() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (key: string) => {
      const { error } = await api.POST("/api/v1/admin/media/watch/settle", { body: { key } });
      if (error) throw error;
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: WATCH_KEY }),
        client.invalidateQueries({ queryKey: ["admin", "member-connections"] }),
      ]),
  });
}

export function useEveryoneMap(period: string) {
  return useQuery({
    queryKey: ["admin", "board", "map", period],
    retry: false,
    staleTime: MINUTE,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/media/map", { params: { query: { period } } });
      return whole(data, "places") ?? { places: [], home: 0, portal: 0, unknown: 0, countries: 0 };
    },
  });
}

export function useMemberConnections(userId: string, enabled = true) {
  return useQuery({
    enabled,
    queryKey: ["admin", "member-connections", userId],
    retry: false,
    queryFn: async () =>
      whole(
        (
          await api.GET("/api/v1/admin/media/members/{user_id}/connections", {
            params: { path: { user_id: userId } },
          })
        ).data,
        "devices",
      ),
  });
}
