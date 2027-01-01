import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { MEMBERS_KEY } from "../members/keys";

/** Issue 684 — what an administrator decides about a member: warn, restrict, ban, delete. */
export type MemberMeasures = components["schemas"]["MemberMeasuresOut"];
export type Measure = components["schemas"]["MeasureOut"];
export type Draft = components["schemas"]["MeasureIn"];
export type Kind = Draft["kind"];
export type Feature = NonNullable<Draft["features"]>[number];
export const FEATURES: Feature[] = ["requests", "player", "games", "shop", "community", "ai"];

const keyOf = (user: string) => ["admin", "measures", user];
const at = (user: string) => ({ params: { path: { user_id: user } } });

export function useMemberMeasures(user: string, enabled = true) {
  return useQuery({
    queryKey: keyOf(user),
    enabled,
    queryFn: async () => {
      const { data } = await api.GET("/api/v1/admin/members/{user_id}/measures", at(user));
      return data?.measures ? data : null; // an answer without them is no answer
    },
  });
}

export function usePreview(user: string) {
  return useMutation({
    mutationFn: async (draft: Draft) => {
      const { data, error } = await api.POST("/api/v1/admin/members/{user_id}/measures/preview", {
        ...at(user),
        body: draft,
      });
      if (!data) throw error;
      return data;
    },
  });
}

/** Every change answers with the member's whole state. */
function useChange<T>(user: string, run: (asked: T) => Promise<MemberMeasures | undefined>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (asked: T) => {
      const data = await run(asked);
      if (!data) throw new Error("no answer");
      return data;
    },
    onSuccess: (data) => {
      client.setQueryData(keyOf(user), data);
      void client.invalidateQueries({ queryKey: MEMBERS_KEY });
    },
  });
}

export const useTake = (user: string) =>
  useChange(user, async (draft: Draft) => {
    const { data } = await api.POST("/api/v1/admin/members/{user_id}/measures", { ...at(user), body: draft });
    return data;
  });

export const useLift = (user: string) =>
  useChange(user, async (measure: string) => {
    const { data } = await api.POST("/api/v1/admin/members/{user_id}/measures/{measure_id}/lift", {
      params: { path: { user_id: user, measure_id: measure } },
    });
    return data;
  });

export const useRetry = (user: string) =>
  useChange(user, async (_: undefined) => {
    const { data } = await api.POST("/api/v1/admin/members/{user_id}/measures/retry", at(user));
    return data;
  });

export function useDeleteBanned(user: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (name: string) => {
      const { data, error } = await api.POST("/api/v1/admin/members/{user_id}/measures/deletion", {
        ...at(user),
        body: { name },
      });
      if (!data) throw error;
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: keyOf(user) }),
        client.invalidateQueries({ queryKey: MEMBERS_KEY }),
      ]),
  });
}

export function useNewPassword(user: string) {
  const client = useQueryClient();
  return useMutation({
    gcTime: 0, // shown once, kept nowhere
    mutationFn: async (service: string) => {
      const { data, error } = await api.POST(
        "/api/v1/admin/members/{user_id}/services/{service_id}/password",
        { params: { path: { user_id: user, service_id: service } } },
      );
      if (!data) throw error;
      return data.password;
    },
    onSuccess: () => client.invalidateQueries({ queryKey: keyOf(user) }),
  });
}
