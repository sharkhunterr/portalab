import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { components } from "../../api/generated/schema";
import { withConfirmation } from "../marketplace/admin/confirm";

/** News API hooks (spec 011). */
export type NewsCard = components["schemas"]["NewsCard"];
export type NewsArticle = components["schemas"]["NewsArticleOut"];
export type NewsEditor = components["schemas"]["NewsEditorOut"];
export type NewsArticleIn = components["schemas"]["NewsArticleIn"];

const KEY = ["news"] as const;

export function useNewsList(category?: string) {
  return useQuery({
    queryKey: [...KEY, "list", category],
    queryFn: async () =>
      (await api.GET("/api/v1/news", { params: { query: category ? { category } : {} } })).data ?? {
        items: [],
        next_cursor: null,
      },
  });
}

export function useFeatured() {
  return useQuery({
    queryKey: [...KEY, "featured"],
    queryFn: async () => (await api.GET("/api/v1/news/featured")).data ?? [],
  });
}

export function useCategories() {
  return useQuery({
    queryKey: [...KEY, "categories"],
    queryFn: async () => (await api.GET("/api/v1/news/categories")).data ?? [],
  });
}

export function useArticle(slug: string, lang?: string) {
  return useQuery({
    queryKey: [...KEY, "article", slug, lang],
    retry: false,
    queryFn: async () =>
      (await api.GET("/api/v1/news/{slug}", { params: { path: { slug }, query: lang ? { lang } : {} } }))
        .data as NewsArticle,
  });
}

export function useEditorial() {
  return useQuery({
    queryKey: [...KEY, "editorial"],
    queryFn: async () => (await api.GET("/api/v1/admin/news/articles")).data ?? [],
  });
}

export function useNewsActions() {
  const client = useQueryClient();
  const settle = () => client.invalidateQueries({ queryKey: KEY });
  const save = useMutation({
    mutationFn: async ({ id, body }: { id?: string; body: NewsArticleIn }) =>
      id
        ? (
            await api.PATCH("/api/v1/admin/news/articles/{article_id}", {
              params: { path: { article_id: id } },
              body,
            })
          ).data
        : (await api.POST("/api/v1/admin/news/articles", { body })).data,
    onSettled: settle,
  });
  const publish = useMutation({
    mutationFn: async (id: string) =>
      (
        await api.POST("/api/v1/admin/news/articles/{article_id}/{action}", {
          params: { path: { article_id: id, action: "publish" } },
        })
      ).data,
    onSettled: settle,
  });
  const schedule = useMutation({
    mutationFn: async ({ id, at }: { id: string; at: string }) =>
      (
        await api.POST("/api/v1/admin/news/articles/{article_id}/schedule", {
          params: { path: { article_id: id } },
          body: { publish_at: at },
        })
      ).data,
    onSettled: settle,
  });
  const lifecycle = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: "archive" | "restore" }) =>
      (
        await api.POST("/api/v1/admin/news/articles/{article_id}/lifecycle/{action}", {
          params: { path: { article_id: id, action } },
        })
      ).data,
    onSettled: settle,
  });
  const feature = useMutation({
    mutationFn: async ({ id, on }: { id: string; on: boolean }) =>
      on
        ? (
            await api.POST("/api/v1/admin/news/articles/{article_id}/feature", {
              params: { path: { article_id: id } },
              body: { priority: 0 },
            })
          ).data
        : (
            await api.POST("/api/v1/admin/news/articles/{article_id}/unfeature", {
              params: { path: { article_id: id } },
            })
          ).data,
    onSettled: settle,
  });
  // a published article leaves the news first (the server deletes only what members no longer see); an
  // archived one asks for the server's confirmation — given here once the editor confirmed in the dialog
  const remove = useMutation({
    mutationFn: async ({ id, status }: { id: string; status: string }) => {
      if (status === "published")
        await api.POST("/api/v1/admin/news/articles/{article_id}/lifecycle/{action}", {
          params: { path: { article_id: id, action: "archive" } },
        });
      await withConfirmation(
        (confirmation) =>
          api.POST("/api/v1/admin/news/articles/{article_id}/delete", {
            params: { path: { article_id: id } },
            body: { confirmation: confirmation ?? null },
          }),
        () => true,
      );
    },
    onSettled: settle,
  });
  return { save, publish, schedule, lifecycle, feature, remove };
}

/** Issue 600: what a bulk action does, and to which articles of the selection it applies. */
export const BULK_ACTIONS = ["publish", "feature", "unfeature", "archive", "restore", "delete"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];

export function bulkApplies(action: BulkAction, article: Pick<NewsEditor, "status" | "featured_from">) {
  switch (action) {
    case "publish":
      return article.status === "draft" || article.status === "scheduled";
    case "feature":
      return !article.featured_from && article.status !== "archived";
    case "unfeature":
      return Boolean(article.featured_from);
    case "archive":
      return article.status === "published";
    case "restore":
      return article.status === "archived";
    case "delete":
      return true;
  }
}

async function runOne(action: BulkAction, article: NewsEditor): Promise<void> {
  const path = { article_id: article.id };
  switch (action) {
    case "publish":
      await api.POST("/api/v1/admin/news/articles/{article_id}/{action}", {
        params: { path: { ...path, action: "publish" } },
      });
      return;
    case "feature":
      await api.POST("/api/v1/admin/news/articles/{article_id}/feature", {
        params: { path },
        body: { priority: 0 },
      });
      return;
    case "unfeature":
      await api.POST("/api/v1/admin/news/articles/{article_id}/unfeature", { params: { path } });
      return;
    case "archive":
    case "restore":
      await api.POST("/api/v1/admin/news/articles/{article_id}/lifecycle/{action}", {
        params: { path: { ...path, action } },
      });
      return;
    case "delete":
      if (article.status === "published")
        await api.POST("/api/v1/admin/news/articles/{article_id}/lifecycle/{action}", {
          params: { path: { ...path, action: "archive" } },
        });
      // the editor confirmed the whole selection in the dialog: the server's confirmation is given here
      await withConfirmation(
        (confirmation) =>
          api.POST("/api/v1/admin/news/articles/{article_id}/delete", {
            params: { path },
            body: { confirmation: confirmation ?? null },
          }),
        () => true,
      );
  }
}

/** Issue 600: one action on several articles — each through its own route (its rights, its audit line), one
 * after the other; the ones it does not apply to are left alone. Says how many were done and which failed. */
export function useBulkNews() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, articles }: { action: BulkAction; articles: NewsEditor[] }) => {
      const done: string[] = [];
      const failed: string[] = [];
      for (const article of articles.filter((a) => bulkApplies(action, a))) {
        try {
          await runOne(action, article);
          done.push(article.id);
        } catch {
          failed.push(article.id);
        }
      }
      return { action, done, failed };
    },
    onSettled: () => client.invalidateQueries({ queryKey: KEY }),
  });
}

/** #48: the member opened an article — remembered once; the unread dots (and issue 336's badge) go away. */
export function useMarkRead() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (slug: string) => {
      await api.POST("/api/v1/news/{slug}/read", { params: { path: { slug } } });
    },
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: KEY });
      await client.invalidateQueries({ queryKey: ["dashboard"] });
      await client.invalidateQueries({ queryKey: ["shell", "attention"] }); // issue 336: the badge
    },
  });
}

export type NewsReaders = components["schemas"]["NewsReadersOut"];

/** #48: who read an article, and who has not yet (editors). */
export function useReaders(articleId: string, enabled: boolean) {
  return useQuery({
    queryKey: [...KEY, "readers", articleId],
    enabled,
    retry: false,
    queryFn: async () =>
      (
        await api.GET("/api/v1/admin/news/articles/{article_id}/readers", {
          params: { path: { article_id: articleId } },
        })
      ).data as NewsReaders,
  });
}
