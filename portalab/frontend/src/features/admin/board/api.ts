import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import type { MediaCard } from "../../media/api";

/** Issue 671 — what the administrators' dashboard reads, each block on its own. */
export type NowPlaying = components["schemas"]["NowPlayingOut"];
export type Stream = components["schemas"]["PlayStreamOut"];
export type Play = components["schemas"]["PlayOut"];
export type PlayPage = components["schemas"]["PlayHistoryOut"];
export type PlayDetail = components["schemas"]["PlayDetailOut"];
export type UnderWay = components["schemas"]["UnderWayOut"];
export type Presence = components["schemas"]["PresenceOut"];
export type Feedback = components["schemas"]["FeedbackOut"];

export const BOARD = ["admin", "board"] as const;
export const PLAYING_KEY = [...BOARD, "playing"] as const;
export const PRESENCE_KEY = [...BOARD, "presence"] as const;
const LIVE = 15_000;
export const EVERY_MINUTE = 60_000;

export function usePlaying(enabled = true) {
  return useQuery({
    queryKey: PLAYING_KEY,
    enabled,
    retry: false,
    refetchInterval: LIVE,
    queryFn: async () => (await api.GET("/api/v1/admin/media/playing")).data ?? [],
  });
}

export function usePresence(enabled = true) {
  return useQuery({
    queryKey: PRESENCE_KEY,
    enabled,
    retry: false,
    refetchInterval: EVERY_MINUTE,
    queryFn: async () => (await api.GET("/api/v1/admin/presence")).data ?? [],
  });
}

/** What each member played last (one play per member). */
export function useLastPlays(enabled = true) {
  return useQuery({
    queryKey: [...BOARD, "last-plays"],
    enabled,
    retry: false,
    refetchInterval: EVERY_MINUTE,
    queryFn: async () => (await api.GET("/api/v1/admin/media/last-plays")).data ?? [],
  });
}

export function useUnderWay() {
  return useQuery({
    queryKey: [...BOARD, "under-way"],
    retry: false,
    staleTime: EVERY_MINUTE,
    queryFn: async () => (await api.GET("/api/v1/admin/media/under-way")).data ?? [],
  });
}

export function useAdditions() {
  return useQuery({
    queryKey: [...BOARD, "additions"],
    retry: false,
    staleTime: EVERY_MINUTE,
    queryFn: async () =>
      ((await api.GET("/api/v1/media/discovery/{shelf}", { params: { path: { shelf: "new" } } })).data
        ?.items ?? []) as MediaCard[],
  });
}

export function useFeedback(enabled = true) {
  return useQuery({
    queryKey: ["support", "feedback", null],
    enabled,
    retry: false,
    refetchInterval: EVERY_MINUTE,
    queryFn: async () =>
      ((await api.GET("/api/v1/support/feedback", { params: { query: {} } })).data ?? []) as Feedback[],
  });
}

export interface PlayFilters {
  period: string;
  category: string;
  /** a member's id, « unknown » for the plays no member is linked to, « » for everyone */
  member: string;
  q: string;
}

export function usePlays(filters: PlayFilters) {
  return useInfiniteQuery({
    queryKey: [...BOARD, "plays", filters],
    retry: false,
    initialPageParam: null as string | null,
    getNextPageParam: (page: PlayPage) => page.next_cursor,
    queryFn: async ({ pageParam }): Promise<PlayPage> => {
      const { data } = await api.GET("/api/v1/admin/media/plays", {
        params: {
          query: {
            period: filters.period,
            category: filters.category,
            ...(filters.member === "unknown"
              ? { unknown: true }
              : filters.member
                ? { user_id: filters.member }
                : {}),
            ...(filters.q ? { q: filters.q } : {}),
            ...(pageParam ? { cursor: pageParam } : {}),
          },
        },
      });
      return data ?? { items: [], totals: null, next_cursor: null };
    },
  });
}

/** Issue 679 — how the listed plays were streamed, page by page, once the list is there: asked of the source
 * that kept it, which may take a moment. */
export function usePlayStreams(pages: PlayPage[]): Map<string, Stream> {
  return useQueries({
    queries: pages.map((page) => {
      const id = page.items.map((play) => play.id);
      return {
        queryKey: [...BOARD, "streams", id],
        enabled: id.length > 0,
        retry: false,
        staleTime: 10 * EVERY_MINUTE,
        queryFn: async () =>
          (await api.GET("/api/v1/admin/media/plays/streams", { params: { query: { id } } })).data ?? [],
      };
    }),
    combine: (answers) =>
      new Map<string, Stream>(answers.flatMap((a) => (a.data ?? []).map((s) => [s.play_id, s] as const))),
  });
}

export function usePlay(id: string) {
  return useQuery({
    queryKey: [...BOARD, "play", id],
    retry: false,
    staleTime: EVERY_MINUTE,
    queryFn: async () =>
      (await api.GET("/api/v1/admin/media/plays/{play_id}", { params: { path: { play_id: id } } }))
        .data as PlayDetail,
  });
}

/** The history's address, filtered on a member or a title. */
export function historyOf({ member, title }: { member?: string | null; title?: string | null }): string {
  const params = new URLSearchParams({ tab: "history", period: "all" });
  if (member) params.set("member", member);
  if (title) params.set("q", title);
  return `/admin/board?${params}`;
}
