import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";

/**
 * issue 299: my own sources in « Mon fil » (RSS or Atom feeds, a YouTube channel, a podcast, a subreddit — a
 * site's address will do), read for me alone — shared by the portal's feed and the phone app's.
 */
export const MY_SOURCES = ["news", "sources", "mine"] as const;
const TIMELINE = ["news", "timeline"] as const;

export function problem(error: unknown): string | null {
  if (!error) return null;
  const detail = (error as { detail?: unknown }).detail;
  return typeof detail === "string" ? detail : String(error);
}

function useSettle() {
  const client = useQueryClient();
  return () => {
    void client.invalidateQueries({ queryKey: MY_SOURCES });
    void client.invalidateQueries({ queryKey: TIMELINE });
  };
}

export function useMySources() {
  return useQuery({
    queryKey: [...MY_SOURCES, "list"],
    queryFn: async () => (await api.GET("/api/v1/me/news/sources")).data?.items ?? [],
  });
}

export function useMySourceItems(limit = 20, enabled = true) {
  return useQuery({
    enabled,
    queryKey: [...MY_SOURCES, "items", limit],
    queryFn: async () =>
      (await api.GET("/api/v1/me/news/sources/items", { params: { query: { limit } } })).data?.items ?? [],
  });
}

export function useSourceSuggestions() {
  return useQuery({
    queryKey: [...MY_SOURCES, "suggestions"],
    queryFn: async () => (await api.GET("/api/v1/me/news/suggestions")).data ?? [],
  });
}

export function useFollowSource(onDone?: () => void) {
  const settle = useSettle();
  return useMutation({
    mutationFn: async (url: string) => {
      const { error } = await api.POST("/api/v1/me/news/sources", { body: { url } });
      if (error) throw error;
    },
    onSuccess: () => onDone?.(),
    onSettled: settle,
  });
}

export function useUnfollowSource() {
  const settle = useSettle();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.DELETE("/api/v1/me/news/sources/{source_id}", { params: { path: { source_id: id } } });
    },
    onSettled: settle,
  });
}

export function useImportOpml() {
  const settle = useSettle();
  return useMutation({
    mutationFn: async (opml: string) => {
      const { data, error } = await api.POST("/api/v1/me/news/sources/opml", { body: { opml } });
      if (error || !data) throw error;
      return data;
    },
    onSettled: settle,
  });
}
