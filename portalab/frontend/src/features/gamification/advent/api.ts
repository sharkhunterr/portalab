import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import type { WidgetPayload } from "../../dashboard/api";

export type AdventState = components["schemas"]["AdventOut"];
export type AdventDoor = components["schemas"]["AdventDoorOut"];

export const ADVENT_KEY = ["gamification", "advent"] as const;

/** Issue 524: this year's Advent calendar as I see it (none when switched off or out of season). */
export function useAdvent(enabled = true) {
  return useQuery({
    queryKey: ADVENT_KEY,
    enabled,
    retry: false,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/me/advent");
      if (error || !data) throw error ?? new Error("advent");
      return data as AdventState;
    },
  });
}

/** Open a door: the server says what it held; every view of the calendar (pages, widgets) follows. */
export function useOpenDoor() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (day: number) => {
      const { data, error } = await api.POST("/api/v1/me/advent/{day}/open", {
        params: { path: { day } },
      });
      if (error || !data) throw error ?? new Error("advent");
      return data as AdventState;
    },
    onSuccess: (next) => {
      client.setQueryData(ADVENT_KEY, next);
      client.setQueriesData<WidgetPayload>({ queryKey: ["widget", "gamification.advent"] }, (old) =>
        old ? { ...old, data: next as unknown as Record<string, unknown> } : old,
      );
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["gamification"], refetchType: "active" });
      void client.invalidateQueries({ queryKey: ["marketplace"] });
      void client.invalidateQueries({ queryKey: ["shell", "attention"] }); // a booster in my reserve
    },
  });
}
