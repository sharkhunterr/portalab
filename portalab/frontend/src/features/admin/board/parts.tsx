import type { UseQueryResult } from "@tanstack/react-query";
import { useMutation } from "@tanstack/react-query";
import { createContext, type ReactNode, use, useId, useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { AdminSection } from "../../../design-system/admin/AdminKit";
import { Avatar } from "../../../design-system/components/Avatar";
import { Button } from "../../../design-system/components/Button";
import { TextAreaField, TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog, Tooltip } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";

/** What an action just did, said once at the bottom of the page (and to screen readers). */
export interface Notice {
  text: string;
  bad?: boolean;
}
export const NoticeContext = createContext<(notice: Notice) => void>(() => undefined);
export const useNotice = () => use(NoticeContext);

export function useAgo() {
  const format = useFormat();
  return (iso: string | null | undefined) =>
    iso ? format.relative((Date.parse(iso) - Date.now()) / 1000) : "—";
}

/** A quick action: its icon, its name in a tooltip and for screen readers (« Stop: Dune »). */
export function Quick({
  icon,
  label,
  of,
  onClick,
  disabled,
}: {
  icon: string;
  label: string;
  of: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <Tooltip content={label}>
      <Button variant="ghost" size="icon" onClick={onClick} disabled={disabled}>
        <Icon name={icon} size={16} />
        <span className="visually-hidden">
          {label}: {of}
        </span>
      </Button>
    </Tooltip>
  );
}

export function QuickLink({ icon, label, of, to }: { icon: string; label: string; of: string; to: string }) {
  return (
    <Tooltip content={label}>
      <Link to={to} className="ds-button ds-button--ghost ds-button--icon">
        <Icon name={icon} size={16} />
        <span className="visually-hidden">
          {label}: {of}
        </span>
      </Link>
    </Tooltip>
  );
}

export function Actions({ children }: { children: ReactNode }) {
  return <span className="board-actions">{children}</span>;
}

/** The page a block is a summary of. */
export function More({ to, label }: { to: string; label: string }) {
  return (
    <Link to={to} className="ds-button ds-button--ghost board-more">
      {label}
      <Icon name="chevron-right" size={16} />
    </Link>
  );
}

/** A block of the dashboard: its own loading, failure and empty states — one failing never hides the rest. */
export function Block<T>({
  id,
  title,
  icon,
  query,
  empty,
  actions,
  description,
  span,
  children,
}: {
  id: string;
  title: string;
  icon: string;
  query: Pick<UseQueryResult<T>, "data" | "isPending" | "isError"> & { refetch: () => unknown };
  /** What is said when there is nothing, and when that is. */
  empty: { text: string; when: (data: T) => boolean };
  actions?: ReactNode;
  description?: string | undefined;
  span?: "full" | undefined;
  children: (data: T) => ReactNode;
}) {
  const { data } = query;
  return (
    <AdminSection
      id={`board-${id}`}
      title={title}
      icon={icon}
      actions={actions}
      description={description}
      span={span}
      flush
    >
      {data === undefined && query.isPending ? <FunctionalState state="loading" /> : null}
      {data === undefined && query.isError ? (
        <FunctionalState state="unavailable" onRetry={() => query.refetch()} />
      ) : null}
      {data !== undefined ? (
        empty.when(data) ? (
          <p className="board-calm">
            <Icon name="check" size={18} />
            {empty.text}
          </p>
        ) : (
          children(data)
        )
      ) : null}
    </AdminSection>
  );
}

/** A member's picture (their initials without one), a dot when they are here. */
export function Face({
  id,
  name,
  online,
}: {
  id?: string | null | undefined;
  name: string;
  online?: boolean;
}) {
  return (
    <span className="board-who__face" data-online={online || undefined}>
      <Avatar
        name={name}
        userId={id ?? undefined}
        src={id ? `/api/v1/users/${id}/avatar` : null}
        size="sm"
        decorative
      />
    </span>
  );
}

/** A member's face and name, leading to their card. */
export function Who({ id, name }: { id?: string | null | undefined; name: string }) {
  return (
    <span className="board-who">
      <Face id={id} name={name} />
      {id ? <Link to={`/admin/members/${id}`}>{name}</Link> : <span>{name}</span>}
    </span>
  );
}

/** A word to one member, from where they are seen. */
export function MessageMember({ id, name, about }: { id: string; name: string; about?: string | undefined }) {
  const t = useT();
  const tell = useNotice();
  const form = useId();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const send = useMutation({
    mutationFn: async () => {
      const { error } = await api.POST("/api/v1/admin/notifications/members/{user_id}/notice", {
        params: { path: { user_id: id } },
        body: { title: title.trim(), body: body.trim() },
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setOpen(false);
      tell({ text: t("admin:board.message.sent", { name }) });
    },
  });
  return (
    <>
      <Quick
        icon="message"
        label={t("admin:board.message.action")}
        of={name}
        onClick={() => {
          setTitle(about ?? "");
          setBody("");
          send.reset();
          setOpen(true);
        }}
      />
      <Dialog
        trigger={null}
        open={open}
        onOpenChange={setOpen}
        title={t("admin:board.message.title", { name })}
        description={t("admin:board.message.hint")}
        closeLabel={t("core:cancel")}
        footer={
          <Button type="submit" form={form} disabled={title.trim().length < 3 || send.isPending}>
            <Icon name="send" size={16} />
            {t("admin:board.message.send")}
          </Button>
        }
      >
        <form
          id={form}
          className="ds-stack"
          onSubmit={(event) => {
            event.preventDefault();
            send.mutate();
          }}
        >
          <TextField
            label={t("admin:board.message.subject")}
            value={title}
            maxLength={200}
            required
            onChange={(event) => setTitle(event.target.value)}
          />
          <TextAreaField
            label={t("admin:board.message.body")}
            value={body}
            maxLength={2000}
            onChange={(event) => setBody(event.target.value)}
          />
          {send.isError ? <p role="alert">{t("admin:board.message.failed")}</p> : null}
        </form>
      </Dialog>
    </>
  );
}

/** An action that asks first: what it does, on whom, then the button that does it. */
export function Confirmed({
  icon,
  label,
  of,
  title,
  hint,
  action,
  danger = false,
  busy = false,
  children,
  onConfirm,
}: {
  icon: string;
  label: string;
  of: string;
  title: string;
  hint: string;
  action: string;
  danger?: boolean;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Quick icon={icon} label={label} of={of} disabled={busy} onClick={() => setOpen(true)} />
      <Dialog
        trigger={null}
        open={open}
        onOpenChange={setOpen}
        title={title}
        description={hint}
        closeLabel={t("core:cancel")}
        footer={
          <Button
            variant={danger ? "danger" : "primary"}
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
          >
            {action}
          </Button>
        }
      >
        {children}
      </Dialog>
    </>
  );
}
