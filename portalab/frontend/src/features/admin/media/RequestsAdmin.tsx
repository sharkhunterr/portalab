import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../../../api/client";
import {
  AdminEmpty,
  AdminPage,
  AdminTable,
  AdminTabs,
  StatusBadge,
  type Tone,
} from "../../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { metadataImage } from "../../media/detail/Enrichment";
import { Poster } from "../../media/MediaGrid";
import { TitleRequestKinds, useTitleRequestsOn } from "../../requests/AdminRequests";
import "../admin.css";

export interface QueueItem {
  id: string;
  object_id: string | null;
  title: string;
  kind: string;
  state: string;
  requested_at: string;
  seasons: number[] | null;
  is4k: boolean;
  requester: { id: string; name: string | null } | null;
  decidable: boolean;
  decision: { approved: boolean; reason: string | null; at: string } | null;
  image_id: string | null;
  poster_ref?: string | null;
  cover?: string | null; // issue 378: a book's, a game's
  sheet?: string | null;
  /** issue 498: what the member said of a book, a game — the platform to get first */
  details?: Record<string, string>;
  note?: string;
  year?: number;
}

const TABS = ["pending", "open", "all"] as const;
export const REQUEST_TONES: Record<string, Tone> = {
  pending: "warn",
  approved: "info",
  processing: "info",
  available: "ok",
  declined: "bad",
  failed: "bad",
  cancelled: "neutral",
};

export function Decline({
  item,
  onDecline,
  compact = false,
}: {
  item: QueueItem;
  onDecline: (reason: string) => void;
  /** Issue 601: the list's row — the icon only, its label for screen readers. */
  compact?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setReason("");
      }}
      trigger={
        compact ? (
          <Button variant="ghost">
            <Icon name="close" size={16} />
            <span className="visually-hidden">
              {t("media:moderation.decline")}: {item.title}
            </span>
          </Button>
        ) : (
          <Button variant="secondary">
            <Icon name="close" size={16} />
            {t("media:moderation.decline")}
          </Button>
        )
      }
      title={t("media:moderation.declineTitle", { title: item.title })}
      description={t("media:moderation.declineHint")}
      closeLabel={t("media:discover.cancel")}
      footer={
        <Button
          onClick={() => {
            onDecline(reason);
            setOpen(false);
          }}
        >
          {t("media:moderation.decline")}
        </Button>
      }
    >
      <TextField
        label={t("media:moderation.reason")}
        value={reason}
        maxLength={500}
        onChange={(event) => setReason(event.target.value)}
      />
    </Dialog>
  );
}

/**
 * #4: members' requests to decide — the pending ones first, each with its poster, who asked and when, the
 * seasons and 4K asked for; « Approve » sends it on (the request service passes it to the download
 * manager), « Decline » with a reason the member reads (a bought request comes back to them).
 */
// issue 378: the books, games… asked of the team are in the queue with the films; the kinds it takes, a tab
const TITLE_TABS = ["titleSettings"] as const;
type Tab = (typeof TABS)[number] | (typeof TITLE_TABS)[number];

export default function RequestsAdmin() {
  const t = useT();
  const [params] = useSearchParams();
  const asked = params.get("tab") as Tab | null;
  const [tab, setTab] = useState<Tab>(
    asked && [...TABS, ...TITLE_TABS].includes(asked as never) ? asked : "pending",
  );
  const titles = useTitleRequestsOn();
  return (
    <AdminPage
      icon="inbox"
      title={t("media:moderation.title")}
      description={t("media:moderation.pitch")}
      tabs={
        <AdminTabs
          label={t("media:moderation.title")}
          current={tab}
          onChange={(next) => setTab(next as Tab)}
          tabs={[
            ...TABS.map((key) => ({ key, label: t(`media:moderation.tab.${key}`) })),
            ...(titles ? TITLE_TABS.map((key) => ({ key, label: t(`media:moderation.tab.${key}`) })) : []),
          ]}
        />
      }
    >
      {tab === "titleSettings" ? <TitleRequestKinds /> : <MediaRequestsList tab={tab} />}
    </AdminPage>
  );
}

export const REQUESTS_KEY = ["admin", "media", "requests"] as const;

/** One request's decision, through its own route (its rights, its audit line). */
export async function decideRequest(id: string, approve: boolean, reason?: string) {
  const path = approve
    ? "/api/v1/admin/media/requests/{request_id}/approve"
    : "/api/v1/admin/media/requests/{request_id}/decline";
  const { error } = await api.POST(path, {
    params: { path: { request_id: id } },
    body: { reason: reason?.trim() || null },
  });
  if (error) throw error;
}

/** The poster, a book's or a game's cover. */
export const posterOf = (item: QueueItem) =>
  item.image_id
    ? `/api/v1/media/images/${item.image_id}`
    : (item.cover ?? metadataImage(item.poster_ref, "w185"));

/** The title, linked to its sheet when there is one (issue 378: a book, a game the library lacks). */
export function RequestTitle({ item }: { item: QueueItem }) {
  return item.object_id || item.sheet ? (
    <Link to={item.object_id ? `/media/${item.object_id}` : (item.sheet as string)}>
      <strong>{item.title}</strong>
    </Link>
  ) : (
    <strong>{item.title}</strong>
  );
}

/** The requests of one tab — everyone's, or one member's (``userId``, their admin card). */
export function MediaRequestsList({ tab, userId }: { tab: (typeof TABS)[number]; userId?: string }) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const queue = useQuery({
    queryKey: ["admin", "media", "requests", tab, userId ?? null],
    queryFn: async () =>
      (
        await api.GET("/api/v1/admin/media/requests", {
          params: { query: { state: tab, ...(userId ? { user_id: userId } : {}) } },
        })
      ).data as unknown as {
        items: QueueItem[];
      },
  });
  const decide = useMutation({
    mutationFn: async ({ id, approve, reason }: { id: string; approve: boolean; reason?: string }) =>
      decideRequest(id, approve, reason),
    onSettled: () => client.invalidateQueries({ queryKey: REQUESTS_KEY }),
  });
  const [layout, setLayout] = useLayoutPreference("media.requests");
  const items = queue.data?.items ?? [];
  return (
    <>
      {decide.isError ? (
        <p role="alert" className="quota-admin__error">
          {t("media:moderation.failed")}
        </p>
      ) : null}
      {queue.isPending ? <FunctionalState state="loading" /> : null}
      {queue.isError ? <FunctionalState state="error" onRetry={() => queue.refetch()} /> : null}
      {queue.data && !items.length ? (
        <AdminEmpty icon="check" title={t(`media:moderation.none.${tab}`)} />
      ) : null}
      {items.length ? (
        <div className="admin-list__tools moderation-tools">
          <LayoutSwitch value={layout} onChange={setLayout} />
        </div>
      ) : null}
      {items.length && layout === "list" ? (
        <RequestsTable
          items={items}
          busy={decide.isPending}
          onDecide={(id, approve, reason) => decide.mutate({ id, approve, ...(reason ? { reason } : {}) })}
        />
      ) : null}
      {layout === "cards" ? (
        <ul className="moderation-list">
          {items.map((item) => (
            <li key={item.id} className="moderation-item" data-state={item.state}>
              <span className="moderation-item__poster">
                <Poster src={posterOf(item)} kind={item.kind} />
              </span>
              <div className="moderation-item__body">
                <div className="moderation-item__head">
                  <RequestTitle item={item} />
                  <StatusBadge tone={REQUEST_TONES[item.state] ?? "neutral"}>
                    {t(`media:requests.state.${item.state}`)}
                  </StatusBadge>
                </div>
                <p className="moderation-item__facts">
                  {[
                    t(`media:kind.${item.kind}`),
                    item.seasons?.length
                      ? t("media:moderation.seasons", { list: item.seasons.join(", ") })
                      : item.kind === "series"
                        ? t("media:moderation.allSeasons")
                        : null,
                    item.is4k ? "4K" : null,
                    item.details?.platform ?? null,
                    item.year ? String(item.year) : null,
                    item.details?.edition ?? null,
                    item.details?.language ?? null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                <p className="moderation-item__who">
                  {t("media:moderation.by", {
                    name: item.requester?.name ?? t("media:moderation.someone"),
                    when: format.relative((Date.parse(item.requested_at) - Date.now()) / 1000),
                  })}
                </p>
                {item.note ? (
                  <p className="moderation-item__reason">{t("media:moderation.note", { note: item.note })}</p>
                ) : null}
                {item.decision?.reason ? (
                  <p className="moderation-item__reason">« {item.decision.reason} »</p>
                ) : null}
              </div>
              {item.decidable ? (
                <div className="moderation-item__actions">
                  <Button
                    disabled={decide.isPending}
                    onClick={() => decide.mutate({ id: item.id, approve: true })}
                  >
                    <Icon name="check" size={16} />
                    {t("media:moderation.approve")}
                  </Button>
                  <Decline
                    item={item}
                    onDecline={(reason) => decide.mutate({ id: item.id, approve: false, reason })}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}

const requestKey = (item: QueueItem) => item.id;

/** Issue 601: the compact list — one line per request, ticked and decided together. */
function RequestsTable({
  items,
  busy,
  onDecide,
}: {
  items: QueueItem[];
  busy: boolean;
  onDecide: (id: string, approve: boolean, reason?: string) => void;
}) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const selection = useSelection(items, requestKey);
  const actions: BulkAction<QueueItem>[] = [
    {
      key: "approve",
      icon: "check",
      label: t("media:moderation.approve"),
      applies: (item) => item.decidable,
      run: (item) => decideRequest(item.id, true),
      confirm: {
        title: (count) => t("media:moderation.bulk.approveTitle", { count }),
        description: t("media:moderation.bulk.approveHint"),
        action: t("media:moderation.approve"),
        tone: "primary",
      },
      done: (count) => t("media:moderation.bulk.done.approve", { count }),
    },
    {
      key: "decline",
      icon: "close",
      label: t("media:moderation.decline"),
      applies: (item) => item.decidable,
      run: (item, reason) => decideRequest(item.id, false, reason),
      confirm: {
        title: (count) => t("media:moderation.bulk.declineTitle", { count }),
        description: t("media:moderation.bulk.declineHint"),
        action: t("media:moderation.decline"),
        tone: "primary",
        reason: { label: t("media:moderation.reason"), maxLength: 500 },
      },
      done: (count) => t("media:moderation.bulk.done.decline", { count }),
    },
  ];
  return (
    <div className="admin-list moderation-requests">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("media:moderation.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: REQUESTS_KEY })}
      />
      <AdminTable
        label={t("media:moderation.title")}
        rows={items}
        rowKey={requestKey}
        selection={selection}
        pickLabel={(item) => t("core:bulk.pick", { name: item.title })}
        dense
        columns={[
          {
            key: "title",
            header: t("media:moderation.column.title"),
            primary: true,
            render: (item) => {
              const facts = [item.year ? String(item.year) : null, item.details?.platform ?? null].filter(
                Boolean,
              );
              return (
                <span className="moderation-table__title">
                  <RequestTitle item={item} />
                  {facts.length ? <span className="moderation-table__facts">{facts.join(" · ")}</span> : null}
                </span>
              );
            },
          },
          {
            key: "state",
            header: t("media:moderation.column.state"),
            meta: true,
            render: (item) => (
              <StatusBadge tone={REQUEST_TONES[item.state] ?? "neutral"}>
                {t(`media:requests.state.${item.state}`)}
              </StatusBadge>
            ),
          },
          {
            key: "kind",
            header: t("media:moderation.column.kind"),
            meta: true,
            render: (item) => (
              <span className="moderation-table__kind">
                {[t(`media:kind.${item.kind}`), item.is4k ? "4K" : null].filter(Boolean).join(" · ")}
              </span>
            ),
          },
          {
            // phones: who asked stays in the cards — a row is its title and one line of details
            key: "requester",
            header: t("media:moderation.column.requester"),
            phone: "hide",
            render: (item) => {
              const who = item.requester?.name ?? t("media:moderation.someone");
              return (
                <span className="moderation-table__who" title={who}>
                  {who}
                </span>
              );
            },
          },
          {
            key: "date",
            header: t("media:moderation.column.date"),
            phone: "hide",
            render: (item) => (
              <time
                className="moderation-table__date"
                dateTime={item.requested_at}
                title={format.dateTime(item.requested_at)}
              >
                {format.date(item.requested_at, "medium")}
              </time>
            ),
          },
        ]}
        actions={(item) =>
          item.decidable ? (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => onDecide(item.id, true)}>
                <Icon name="check" size={16} />
                <span className="visually-hidden">
                  {t("media:moderation.approve")}: {item.title}
                </span>
              </Button>
              <Decline item={item} compact onDecline={(reason) => onDecide(item.id, false, reason)} />
            </>
          ) : undefined
        }
      />
    </div>
  );
}
