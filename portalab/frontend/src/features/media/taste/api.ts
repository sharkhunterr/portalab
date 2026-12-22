import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { postEventStream } from "../../../api/postStream";
import { ApiError } from "../../../state/regions";

/**
 * Issue 190: my taste — the recommendations made for me (each with its reason), the cards to judge one by
 * one, what I said of a title (like, not for me, later) and the lists it makes, my taste as drawn.
 */
export type TasteCard = components["schemas"]["TasteCard"];
export type TasteReason = components["schemas"]["TasteReason"];
export type Verdict = "like" | "dislike" | "later";

export interface TasteTrait {
  name: string;
  role: string;
  weight: number;
  works: number;
  titles: string[];
}

export interface TasteProfile {
  genres: TasteTrait[];
  people: TasteTrait[];
  sagas: TasteTrait[];
  themes: TasteTrait[];
  against: { name: string; role: string }[];
  counts: Partial<Record<Verdict, number>>;
  works: number;
  families: string[];
  use_history: boolean;
}

const KEY = ["media", "taste"] as const;

export function useRecommendations(kind?: string, limit = 20) {
  return useQuery({
    queryKey: [...KEY, "recommendations", kind ?? "all", limit],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (
        await api.GET("/api/v1/me/media/recommendations", {
          params: { query: { ...(kind ? { kind } : {}), limit } },
        })
      ).data?.items ?? [],
  });
}

/** Issue 620: the library's titles nearest to one (its people, saga, genres, themes) — its page's « You will
 *  like too », each with what ties it to the title. */
export function useAlike(objectId: string, limit = 16) {
  return useQuery({
    queryKey: [...KEY, "alike", objectId, limit],
    enabled: Boolean(objectId),
    staleTime: 10 * 60_000,
    queryFn: async () =>
      (
        await api.GET("/api/v1/media/{object_id}/alike", {
          params: { path: { object_id: objectId }, query: { limit } },
        })
      ).data?.items ?? [],
  });
}

/** Off my beaten track, yet maybe for me: genres I seldom go to, a medium I do not use yet. */
export function useDiscoveries(limit = 12) {
  return useQuery({
    queryKey: [...KEY, "discover", limit],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      (await api.GET("/api/v1/me/media/taste/discover", { params: { query: { limit } } })).data?.items ?? [],
  });
}

export function useTasteProfile() {
  return useQuery({
    queryKey: [...KEY, "profile"],
    queryFn: async () => (await api.GET("/api/v1/me/media/taste")).data as unknown as TasteProfile,
  });
}

export function useTasteList(verdict: Verdict) {
  return useQuery({
    queryKey: [...KEY, "list", verdict],
    queryFn: async () =>
      (await api.GET("/api/v1/me/media/taste/lists/{verdict}", { params: { path: { verdict } } })).data
        ?.items ?? [],
  });
}

export function useVerdict(objectId: string) {
  return useQuery({
    queryKey: [...KEY, "title", objectId],
    enabled: Boolean(objectId),
    queryFn: async () =>
      ((
        await api.GET("/api/v1/me/media/taste/titles/{object_id}", {
          params: { path: { object_id: objectId } },
        })
      ).data?.verdict ?? null) as Verdict | null,
  });
}

/** Say (or take back, with ``null``) what I think of a title; the lists and recommendations follow. */
export function useJudge() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ objectId, verdict }: { objectId: string; verdict: Verdict | null }) => {
      const path = { object_id: objectId };
      if (verdict === null)
        await api.DELETE("/api/v1/me/media/taste/titles/{object_id}", { params: { path } });
      else
        await api.PUT("/api/v1/me/media/taste/titles/{object_id}", { params: { path }, body: { verdict } });
      return verdict;
    },
    onSuccess: (verdict, { objectId }) => client.setQueryData([...KEY, "title", objectId], verdict),
    onSettled: () =>
      Promise.all(
        ["recommendations", "profile", "list"].map((part) =>
          client.invalidateQueries({ queryKey: [...KEY, part] }),
        ),
      ),
  });
}

export function useForgetTaste() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/v1/me/media/taste");
    },
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

/** Issue 647: « Une envie ? » — up to five titles the assistant picks for a wish said in a sentence. */
export type MoodOut = components["schemas"]["MoodOut"];
export type MoodPickCard = components["schemas"]["MoodCard"];

export function useMoodStatus() {
  return useQuery({
    queryKey: [...KEY, "mood"],
    staleTime: 5 * 60_000,
    queryFn: async () => (await api.GET("/api/v1/me/media/mood")).data?.available ?? false,
  });
}

/** Issue 647: where the answer is — the model loading, the wish read, the library searched, the choice. */
export type MoodStep = "model" | "understand" | "search" | "choose" | "write" | "question";
export interface MoodProgress {
  step: MoodStep;
  count?: number;
}
type ToldState<T> =
  | { status: "idle"; steps: MoodProgress[] }
  | { status: "pending"; steps: MoodProgress[] }
  | { status: "done"; steps: MoodProgress[]; data: T }
  | { status: "error"; steps: MoodProgress[]; code: string };

const MOOD_WAIT_MS = 150_000; // longer than the provider's own timeout: a stream cut short never hangs

/**
 * « Une envie ? » told as it is made: each step as it begins, then the titles. A refusal (before or while
 * streaming) ends as ``error`` with its ``code`` (« ai.rate_limited »…).
 */
export function useMood() {
  const told = useTold<MoodOut>("/api/v1/me/media/mood/stream", "model");
  const { mutate: tell } = told;
  // issue 659: ``kinds`` — those ticked on the media tab (none: every kind)
  const mutate = useCallback((wish: string, kinds: string[] = []) => tell({ wish, kinds }), [tell]);
  return { ...told, mutate };
}

/** Issue 650: the titles for the answers to the questions, told as they are found. */
export function useGuideAnswer() {
  const told = useTold<MoodOut>("/api/v1/me/media/mood/guide/stream", "search");
  const { mutate: tell } = told;
  const mutate = useCallback(
    (answers: GuideAnswer[], kinds: string[] = []) => tell({ answers, kinds }),
    [tell],
  );
  return { ...told, mutate };
}

/** Issue 650: « Une envie ? » as questions — the next one for the answers so far (none: enough is known). */
type GuideOut = components["schemas"]["GuideOut"];
export type GuideQuestion = components["schemas"]["GuideQuestion"];
export type GuideChoice = components["schemas"]["GuideChoice"];
export type GuideAnswer = components["schemas"]["GuideAnswer"];

export function useGuideStep() {
  const told = useTold<GuideOut>("/api/v1/me/media/mood/guide/ask", "model");
  const { mutate: tell } = told;
  const mutate = useCallback(
    (answers: GuideAnswer[], kinds: string[] = []) => tell({ answers, kinds }),
    [tell],
  );
  return { ...told, mutate };
}

function useTold<T>(path: string, first: MoodStep) {
  const [state, setState] = useState<ToldState<T>>({ status: "idle", steps: [] });
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const mutate = useCallback(
    async (body: Record<string, unknown>) => {
      abort.current?.abort();
      const controller = new AbortController();
      abort.current = controller;
      let stalled = false;
      const watchdog = window.setTimeout(() => {
        stalled = true;
        controller.abort();
      }, MOOD_WAIT_MS);
      let steps: MoodProgress[] = [{ step: first }];
      let ended = false;
      setState({ status: "pending", steps });
      try {
        await postEventStream(
          path,
          body,
          (event) => {
            if (event.event === "step") {
              const next = event.data as MoodProgress;
              steps = [...steps.filter((s) => s.step !== next.step), next];
              setState({ status: "pending", steps });
            } else if (event.event === "done") {
              ended = true;
              setState({ status: "done", steps, data: event.data as T });
            } else if (event.event === "error") {
              ended = true;
              setState({
                status: "error",
                steps,
                code: String((event.data as { code?: string }).code ?? ""),
              });
            }
          },
          controller.signal,
        );
        if (!ended) setState({ status: "error", steps, code: "ai.unavailable" });
      } catch (caught) {
        if ((caught as Error).name === "AbortError" && !stalled) return; // replaced or left
        const code = caught instanceof ApiError ? (caught.code ?? "") : "ai.unavailable";
        setState({ status: "error", steps, code });
      } finally {
        window.clearTimeout(watchdog);
      }
    },
    [path, first],
  );

  const reset = useCallback(() => {
    abort.current?.abort();
    setState({ status: "idle", steps: [] });
  }, []);

  return { ...state, isPending: state.status === "pending", isIdle: state.status === "idle", mutate, reset };
}
