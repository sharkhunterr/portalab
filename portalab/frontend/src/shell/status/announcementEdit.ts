import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import { type AnnouncementTone, announcementTone } from "./portalStatus";

/** What a broadcaster may correct on an announcement once out (its notifications stay as they went). */
export interface AnnouncementDraft {
  title: string;
  body: string;
  link: string;
  tone: AnnouncementTone;
  /** a ``datetime-local`` value, empty for « until it is taken down » */
  until: string;
  dismissible: boolean;
}

/** An ISO date as a ``datetime-local`` input value, in the member's own time. */
export function localInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function draftOf(row: {
  title: string;
  body?: string | null;
  link?: string | null;
  tone: string;
  banner_until: string | null;
  dismissible: boolean;
}): AnnouncementDraft {
  return {
    title: row.title,
    body: row.body ?? "",
    link: row.link ?? "",
    tone: announcementTone(row.tone),
    until: localInput(row.banner_until),
    dismissible: row.dismissible,
  };
}

/** Correct an announcement: its banner shows the new wording at once, everywhere. */
export function useEditAnnouncement(id: string, onDone?: () => void) {
  const client = useQueryClient();
  return useMutation({
    // a refusal comes back as an ``ApiError`` (the client throws it)
    mutationFn: async (draft: AnnouncementDraft) =>
      (
        await api.PATCH("/api/v1/admin/announcements/{announcement_id}", {
          params: { path: { announcement_id: id } },
          body: {
            title: draft.title.trim(),
            body: draft.body,
            link: draft.link.trim() || null,
            tone: draft.tone,
            banner_until: draft.until ? new Date(draft.until).toISOString() : null,
            dismissible: draft.dismissible,
          },
        })
      ).data,
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["announcements"] });
      void client.invalidateQueries({ queryKey: ["admin", "notifications", "announcements"] });
      onDone?.();
    },
  });
}
