import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { components } from "../../api/generated/schema";

/** Issue 684 — what the administrators decided about me: the restrictions in force, the warnings not read. */
export type OwnMeasure = components["schemas"]["OwnMeasureOut"];

const MINE = ["me", "measures"] as const;

export function useMyMeasures() {
  return useQuery({
    queryKey: MINE,
    retry: false,
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/me/measures");
      return Array.isArray(data) ? data : [];
    },
  });
}

export function useReadMeasure() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await api.POST("/api/v1/me/measures/{measure_id}/read", {
        params: { path: { measure_id: id } },
      });
      if (error) throw error;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: MINE }),
  });
}
