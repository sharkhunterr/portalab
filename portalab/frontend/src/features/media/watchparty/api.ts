import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { ApiError } from "../../../state/regions";

/**
 * Spec 033: watch parties — « What are we watching? ». A member gathers people to choose together, by
 * swiping, a film or a series of the libraries to watch at the screening time, when the party closes.
 */
export type PartyKind = "movie" | "series";
type FiltersBody = components["schemas"]["WatchPartyFilters"];
/** What the creator sets: every filter optional (the server fills the defaults). */
export type PartyFilters = Partial<FiltersBody>;
export type PartyCard = components["schemas"]["WatchPartyCard"];
export type PartySummary = components["schemas"]["WatchPartySummary"];
export type PartyView = components["schemas"]["WatchPartyView"];
export type PartyMatch = components["schemas"]["WatchPartyMatch"];
export type PartyFacets = components["schemas"]["WatchPartyFacets"];
export type PartyPerson = components["schemas"]["WatchPartyPerson"];
export type VoteOut = components["schemas"]["WatchPartyVoteOut"];

export const KEY = ["media", "watch-parties"] as const;

/** A metadata image (a poster, a portrait) by its reference, at a TMDB size. */
export function metadataImage(ref: string | null | undefined, size = "w500"): string | null {
  return ref ? `/api/v1/media/metadata-images?ref=${encodeURIComponent(ref)}&size=${size}` : null;
}
export const LIVE_MS = 3000; // an open party's page: a match shows within seconds

/** The API's problem code (``watchparty.too_few``…) and its count, to tell it in words. */
export function problemOf(error: unknown): { code?: string | undefined; count?: number | undefined } {
  if (!(error instanceof ApiError)) return {};
  const count = error.extensions.count;
  return { code: error.code, count: typeof count === "number" ? count : undefined };
}

/** A problem document throws (the client's middleware): what comes back is the data. */
async function ok<T>(call: Promise<{ data?: T }>): Promise<T> {
  return (await call).data as T;
}

export function useParties(enabled = true) {
  return useQuery({
    queryKey: [...KEY, "mine"],
    enabled,
    refetchInterval: 30_000,
    queryFn: async () => (await ok(api.GET("/api/v1/me/watch-parties"))).items,
  });
}

export function useFacets(kind: PartyKind) {
  return useQuery({
    queryKey: [...KEY, "facets", kind],
    staleTime: 5 * 60_000,
    queryFn: () => ok(api.GET("/api/v1/me/watch-parties/facets", { params: { query: { kind } } })),
  });
}

export function useInvitable(query: string) {
  return useQuery({
    queryKey: [...KEY, "invitable", query],
    staleTime: 60_000,
    queryFn: () =>
      ok(api.GET("/api/v1/me/watch-parties/invitable", { params: { query: query ? { q: query } : {} } })),
  });
}

/** How many library titles the filters and the participants' restrictions keep — asked as they change. */
export function usePreview(kind: PartyKind, filters: PartyFilters, members: string[], profiles: string[]) {
  return useQuery({
    queryKey: [...KEY, "preview", kind, filters, members, profiles],
    placeholderData: (previous) => previous,
    queryFn: async () =>
      (
        await ok(
          api.POST("/api/v1/me/watch-parties/preview", {
            body: { kind, filters: filters as FiltersBody, members, profiles },
          }),
        )
      ).count,
  });
}

export interface NewParty {
  kind: PartyKind;
  filters: PartyFilters;
  deck_size: number;
  rule_min: number | null;
  screening_at: string;
  members: string[];
  profiles: string[];
}

export function useCreateParty() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (body: NewParty) =>
      (
        await ok(
          api.POST("/api/v1/me/watch-parties", { body: { ...body, filters: body.filters as FiltersBody } }),
        )
      ).id,
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useParty(id: string) {
  return useQuery({
    queryKey: [...KEY, "party", id],
    enabled: Boolean(id),
    refetchInterval: (query) => (query.state.data?.state === "open" ? LIVE_MS : false),
    queryFn: () => ok(api.GET("/api/v1/me/watch-parties/{party_id}", { params: { path: { party_id: id } } })),
  });
}

export function useDeck(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "deck", id],
    enabled: Boolean(id) && enabled,
    staleTime: Number.POSITIVE_INFINITY, // the deck is answered card by card, here: asked once
    queryFn: () =>
      ok(api.GET("/api/v1/me/watch-parties/{party_id}/deck", { params: { path: { party_id: id } } })),
  });
}

export function useVote(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: { object_id: string; liked: boolean }) =>
      ok(api.POST("/api/v1/me/watch-parties/{party_id}/votes", { params: { path: { party_id: id } }, body })),
    onSuccess: (out) => {
      if (out.match || out.finished) void client.invalidateQueries({ queryKey: [...KEY, "party", id] });
    },
  });
}

export function useUndo(id: string) {
  return useMutation({
    mutationFn: async () =>
      (
        await ok(
          api.DELETE("/api/v1/me/watch-parties/{party_id}/votes/last", {
            params: { path: { party_id: id } },
          }),
        )
      ).object_id,
  });
}

/** Every action on a party that answers nothing but « done »: the party is asked again after it. */
function usePartyAction<B>(act: (body: B) => Promise<unknown>) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: act,
    onSuccess: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

export function useAnswer(id: string) {
  return usePartyAction((body: { accept: boolean; profiles: string[] }) =>
    ok(api.POST("/api/v1/me/watch-parties/{party_id}/answer", { params: { path: { party_id: id } }, body })),
  );
}

export function useLeave(id: string) {
  return usePartyAction(() =>
    ok(api.POST("/api/v1/me/watch-parties/{party_id}/leave", { params: { path: { party_id: id } } })),
  );
}

export function useAddPeople(id: string) {
  return usePartyAction((body: { members: string[]; profiles: string[] }) =>
    ok(
      api.POST("/api/v1/me/watch-parties/{party_id}/participants", {
        params: { path: { party_id: id } },
        body,
      }),
    ),
  );
}

export function useChangeParty(id: string) {
  return usePartyAction((body: { screening_at?: string; chosen_id?: string }) =>
    ok(api.PATCH("/api/v1/me/watch-parties/{party_id}", { params: { path: { party_id: id } }, body })),
  );
}

export function useCloseParty(id: string) {
  return usePartyAction((chosen: string) =>
    ok(
      api.POST("/api/v1/me/watch-parties/{party_id}/close", {
        params: { path: { party_id: id } },
        body: { chosen_id: chosen },
      }),
    ),
  );
}

export function useCancelParty(id: string) {
  return usePartyAction(() =>
    ok(api.POST("/api/v1/me/watch-parties/{party_id}/cancel", { params: { path: { party_id: id } } })),
  );
}
