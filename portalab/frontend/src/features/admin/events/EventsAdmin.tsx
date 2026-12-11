import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useId, useState } from "react";
import { api } from "../../../api/client";
import {
  AdminPage,
  AdminSection,
  AdminTable,
  FormActions,
  FormGrid,
  StatusBadge,
} from "../../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useStrings } from "../../../i18n/hooks/useStrings";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError, DataRegion } from "../../../state/regions";
import "../admin.css";

/** Event operations (spec 007 T031): deliveries and dead letters, quarantine, replay. Strings for i18n (026). */
export const eventsStrings = {
  title: "Events",
  description:
    "The event pipeline: deliveries that failed for good, payloads set aside, and projection rebuilds.",
  consumer: "Consumer",
  event: "Event",
  attempts: "Attempts",
  error: "Last error",
  type: "Type",
  reason: "Reason",
  deadLetters: "Dead letters",
  noDeadLetters: "No dead letter.",
  quarantine: "Quarantine",
  noQuarantine: "Nothing in quarantine.",
  release: "Release",
  discard: "Discard",
  replayTitle: "Rebuild a projection",
  projectionField: "Projection",
  replayStart: "Rebuild",
  replayConfirm: "Confirm the rebuild",
  replayDone: (count: number) => `Rebuilt from ${count} events.`,
  genericError: "The operation was refused.",
  // issue 601: the quarantine's items ticked and released or discarded together
  bulk: {
    none: "Tick items to release or discard several at once.",
    releaseTitle: (count: number) => `Release ${count} items?`,
    releaseHint: "Each event goes back to its consumers, as if it had just been published.",
    discardTitle: (count: number) => `Discard ${count} items?`,
    discardHint: "The events are dropped for good: no consumer will ever receive them.",
    released: (count: number) => `${count} items released`,
    discarded: (count: number) => `${count} items discarded`,
  },
} as const;

/** Issue 201: the page's texts in the administrator's language (``admin:events.*``). */
export function useEventsStrings() {
  return useStrings(eventsStrings, "admin:events", {
    replayDone: ["count"],
    "bulk.releaseTitle": ["count"],
    "bulk.discardTitle": ["count"],
    "bulk.released": ["count"],
    "bulk.discarded": ["count"],
  });
}

interface Delivery {
  consumer: string;
  event_id: string;
  status: string;
  attempts: number;
  last_error: string | null;
}

interface QuarantineItem {
  id: string;
  event_type: string;
  reason: string;
  detail: string;
}

function DeadLetters() {
  const s = useEventsStrings();
  return (
    <DataRegion<Delivery[]>
      label={s.deadLetters}
      queryKey={["admin", "events", "dead"]}
      queryFn={async () =>
        (
          (await api.GET("/api/v1/admin/events/deliveries", { params: { query: { status: "dead" } } }))
            .data as unknown as { items: Delivery[] }
        ).items
      }
    >
      {(items) => (
        <AdminTable<Delivery>
          label={s.deadLetters}
          rows={items}
          rowKey={(item) => `${item.consumer}-${item.event_id}`}
          empty={<p className="admin-muted admin-pad">{s.noDeadLetters}</p>}
          columns={[
            {
              key: "consumer",
              header: s.consumer,
              primary: true,
              render: (i) => <code>{i.consumer}</code>,
            },
            {
              key: "event",
              header: s.event,
              render: (i) => <span className="admin-mono">{i.event_id}</span>,
            },
            { key: "attempts", header: s.attempts, align: "end", render: (i) => i.attempts },
            {
              key: "error",
              header: s.error,
              render: (i) => <span className="admin-mono">{i.last_error ?? "—"}</span>,
            },
          ]}
        />
      )}
    </DataRegion>
  );
}

type QuarantineAction = "release" | "discard";
const QUARANTINE_KEY = ["admin", "events", "quarantine"] as const;
const quarantineKey = (item: QuarantineItem) => item.id;
/** One item released or discarded through its own route (a row's button or the bulk bar, issue 601). */
const resolveItem = (id: string, action: QuarantineAction) =>
  api.POST("/api/v1/admin/events/quarantine/{item_id}/{action}", {
    params: { path: { item_id: id, action } },
  });

function QuarantineList() {
  const s = useEventsStrings();
  return (
    <DataRegion<QuarantineItem[]>
      label={s.quarantine}
      queryKey={[...QUARANTINE_KEY]}
      queryFn={async () =>
        ((await api.GET("/api/v1/admin/events/quarantine")).data as unknown as { items: QuarantineItem[] })
          .items
      }
    >
      {(items) => <QuarantineTable items={items} />}
    </DataRegion>
  );
}

/** An event's type, broken after its dots only when it must (phones). */
function EventType({ type }: { type: string }) {
  const parts = type.split(".");
  return (
    <code className="events-quarantine__type">
      {parts.map((part, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed string
        <span key={index}>
          {part}
          {index < parts.length - 1 ? (
            <>
              .<wbr />
            </>
          ) : null}
        </span>
      ))}
    </code>
  );
}

function QuarantineTable({ items }: { items: QuarantineItem[] }) {
  const s = useEventsStrings();
  const t = useT();
  const queryClient = useQueryClient();
  const selection = useSelection(items, quarantineKey);
  const refresh = () => queryClient.invalidateQueries({ queryKey: QUARANTINE_KEY });
  const resolve = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: QuarantineAction }) => {
      await resolveItem(id, action);
    },
    onSuccess: refresh,
  });
  const actions: BulkAction<QuarantineItem>[] = [
    {
      key: "release",
      label: s.release,
      icon: "send",
      run: (item) => resolveItem(item.id, "release"),
      confirm: {
        title: (count) => s.bulk.releaseTitle(count),
        description: s.bulk.releaseHint,
        action: s.release,
        tone: "primary",
      },
      done: (count) => s.bulk.released(count),
    },
    {
      key: "discard",
      label: s.discard,
      icon: "trash",
      run: (item) => resolveItem(item.id, "discard"),
      confirm: {
        title: (count) => s.bulk.discardTitle(count),
        description: s.bulk.discardHint,
        action: s.discard,
      },
      done: (count) => s.bulk.discarded(count),
    },
  ];
  if (items.length === 0) return <p className="admin-muted admin-pad">{s.noQuarantine}</p>;
  return (
    <div className="admin-list events-quarantine">
      <BulkBar selection={selection} actions={actions} hint={s.bulk.none} onSettled={refresh} />
      <AdminTable<QuarantineItem>
        label={s.quarantine}
        rows={items}
        rowKey={quarantineKey}
        selection={selection}
        pickLabel={(item) => t("core:bulk.pick", { name: item.event_type })}
        dense
        columns={[
          {
            key: "type",
            header: s.type,
            primary: true,
            render: (i) => <EventType type={i.event_type} />,
          },
          {
            key: "reason",
            header: s.reason,
            meta: true,
            render: (i) => <StatusBadge tone="warn">{i.reason}</StatusBadge>,
          },
          {
            key: "detail",
            header: s.error,
            meta: true,
            render: (i) => <span className="admin-mono events-quarantine__detail">{i.detail}</span>,
          },
        ]}
        actions={(item) => (
          <>
            <Button
              variant="ghost"
              onClick={() => resolve.mutate({ id: item.id, action: "release" })}
              aria-label={`${s.release} ${item.event_type}`}
              title={s.release}
            >
              <Icon name="send" size={16} />
            </Button>
            <Button
              variant="ghost"
              onClick={() => resolve.mutate({ id: item.id, action: "discard" })}
              aria-label={`${s.discard} ${item.event_type}`}
              title={s.discard}
            >
              <Icon name="trash" size={16} />
            </Button>
          </>
        )}
      />
    </div>
  );
}

function Replay() {
  const s = useEventsStrings();
  const ids = { field: useId(), title: useId() };
  const [projection, setProjection] = useState("");
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async () =>
      (await api.POST("/api/v1/admin/replay", { body: { projection, confirmation } })).data as unknown as {
        processed: number;
      },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "authz.confirmation_required") {
        setConfirmation(String(error.extensions.confirmation));
      }
    },
    onSuccess: () => setConfirmation(null),
  });

  function submit(event: FormEvent) {
    event.preventDefault();
    mutation.mutate();
  }

  const awaitingConfirmation = confirmation !== null && !mutation.isSuccess;
  return (
    <form onSubmit={submit} className="admin-form">
      {mutation.isError && !awaitingConfirmation ? <p role="alert">{s.genericError}</p> : null}
      {mutation.isSuccess ? <p role="status">{s.replayDone(mutation.data.processed)}</p> : null}
      <FormGrid>
        <TextField
          id={ids.field}
          label={s.projectionField}
          required
          value={projection}
          onChange={(event) => setProjection(event.target.value)}
        />
      </FormGrid>
      <FormActions>
        <Button
          type="submit"
          variant={awaitingConfirmation ? "danger" : "primary"}
          disabled={mutation.isPending}
        >
          {awaitingConfirmation ? s.replayConfirm : s.replayStart}
        </Button>
      </FormActions>
    </form>
  );
}

export function EventsAdmin() {
  const s = useEventsStrings();
  return (
    <AdminPage icon="zap" title={s.title} description={s.description}>
      <AdminSection title={s.deadLetters} icon="alert" flush>
        <DeadLetters />
      </AdminSection>
      <AdminSection title={s.quarantine} icon="lock" flush>
        <QuarantineList />
      </AdminSection>
      <AdminSection title={s.replayTitle} icon="sync">
        <Replay />
      </AdminSection>
    </AdminPage>
  );
}
