import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../../../api/client";
import {
  AdminEmpty,
  AdminPage,
  AdminSection,
  AdminTable,
  FormActions,
  FormGrid,
  StatusBadge,
} from "../../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { CheckboxField, TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { ApiError } from "../../../state/regions";
import { useHasPermission } from "../../authz/useMyPermissions";
import { ProgressionReset } from "../../gamification/admin/ProgressionReset";
import { formatBytes } from "../ControlCenter";
import { type Archive, BACKUPS_KEY, percent, type Run, useBackups } from "./api";
import { PortalReset } from "./PortalReset";
import "./backup.css";

/**
 * Issue 247 — the portal's backups: one archive holding the members, the settings, the services (their
 * secrets readable again only with the passphrase), the content, play and the media history, the files and,
 * on request, the media images and the technical history. Saved here (in the background, the portal keeps
 * answering), downloaded, and brought into a new installation by its arrival wizard.
 *
 * Issue 568 — the portal's data in one place: below the backups, the danger zone — every member's progression
 * back to zero (with ``economy.manage``), and the whole portal erased.
 */
export function RunProgress({ run }: { run: Run }) {
  const t = useT();
  const value = percent(run);
  return (
    <div className="backup-run" role="status">
      <span className="backup-run__label">
        {t(`admin:backup.phase.${run.phase}`)} — {value} %
      </span>
      <progress max={100} value={value} aria-label={t(`admin:backup.phase.${run.phase}`)} />
    </div>
  );
}

function CreateForm({ running }: { running: boolean }) {
  const t = useT();
  const client = useQueryClient();
  const [passphrase, setPassphrase] = useState("");
  const [confirm, setConfirm] = useState("");
  const [media, setMedia] = useState(true);
  const [history, setHistory] = useState(false);
  const create = useMutation({
    mutationFn: async () =>
      api.POST("/api/v1/admin/backups", { body: { passphrase, media, history } as never }),
    onSuccess: () => {
      setPassphrase("");
      setConfirm("");
      void client.invalidateQueries({ queryKey: BACKUPS_KEY });
    },
  });
  const mismatch = confirm.length > 0 && confirm !== passphrase;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!mismatch) create.mutate();
  };
  return (
    <form onSubmit={submit}>
      <FormGrid>
        <TextField
          label={t("admin:backup.passphrase")}
          hint={t("admin:backup.passphraseHint")}
          type="password"
          autoComplete="new-password"
          minLength={12}
          required
          value={passphrase}
          onChange={(e) => setPassphrase(e.target.value)}
        />
        <TextField
          label={t("admin:backup.confirm")}
          type="password"
          autoComplete="new-password"
          required
          error={mismatch ? t("admin:backup.mismatch") : undefined}
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
        />
      </FormGrid>
      <CheckboxField
        label={t("admin:backup.media")}
        hint={t("admin:backup.mediaHint")}
        checked={media}
        onChange={(e) => setMedia(e.target.checked)}
      />
      <CheckboxField
        label={t("admin:backup.history")}
        hint={t("admin:backup.historyHint")}
        checked={history}
        onChange={(e) => setHistory(e.target.checked)}
      />
      {create.isError ? (
        <p role="alert" className="services-admin__ko">
          {create.error instanceof ApiError ? create.error.message : t("admin:backup.failed")}
        </p>
      ) : null}
      <FormActions>
        <Button type="submit" disabled={running || create.isPending || mismatch} aria-busy={create.isPending}>
          <Icon name="database" size={16} />
          {t("admin:backup.create")}
        </Button>
      </FormActions>
    </form>
  );
}

/** An archive deleted through its own route (its row's button or the bulk bar, issue 601). */
const deleteArchive = (name: string) =>
  api.DELETE("/api/v1/admin/backups/{name}", { params: { path: { name } } });
const archiveKey = (a: Archive) => a.name;

function Archives({ archives }: { archives: Archive[] }) {
  const t = useT();
  const format = useFormat();
  const { locale } = useLocaleContext();
  const client = useQueryClient();
  const selection = useSelection(archives, archiveKey);
  const refresh = () => client.invalidateQueries({ queryKey: BACKUPS_KEY });
  const remove = useMutation({
    mutationFn: deleteArchive,
    onSuccess: () => void refresh(),
  });
  const actions: BulkAction<Archive>[] = [
    {
      key: "delete",
      label: t("admin:backup.delete"),
      icon: "trash",
      run: (a) => deleteArchive(a.name),
      confirm: {
        title: (count) => t("admin:backup.bulk.deleteTitle", { count }),
        description: t("admin:backup.bulk.deleteHint"),
        action: t("admin:backup.bulk.deleteConfirm"),
      },
      done: (count) => t("admin:backup.bulk.deleted", { count }),
    },
  ];
  if (!archives.length) return <AdminEmpty icon="database" title={t("admin:backup.none")} />;
  return (
    <div className="admin-list backup-archives">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("admin:backup.bulk.none")}
        onSettled={refresh}
      />
      <AdminTable<Archive>
        label={t("admin:backup.archives")}
        rows={archives}
        rowKey={archiveKey}
        selection={selection}
        pickLabel={(a) => t("core:bulk.pick", { name: a.name })}
        dense
        columns={[
          {
            key: "name",
            header: t("admin:backup.name"),
            primary: true,
            render: (a) => <code className="backup-archives__name">{a.name}</code>,
          },
          {
            key: "date",
            header: t("admin:backup.date"),
            meta: true,
            render: (a) => <span className="backup-archives__fact">{format.dateTime(a.modified_at)}</span>,
          },
          {
            key: "size",
            header: t("admin:backup.size"),
            meta: true,
            align: "end",
            render: (a) => <span className="backup-archives__fact">{formatBytes(a.bytes, locale)}</span>,
          },
        ]}
        actions={(a) => (
          <>
            <a
              className="ds-button ds-button--ghost"
              href={`/api/v1/admin/backups/${encodeURIComponent(a.name)}/download`}
              download={a.name}
              aria-label={`${t("admin:backup.download")} ${a.name}`}
              title={t("admin:backup.download")}
            >
              <Icon name="download" size={16} />
            </a>
            <Button
              variant="ghost"
              disabled={remove.isPending}
              onClick={() => {
                if (globalThis.confirm(t("admin:backup.deleteConfirm", { name: a.name })))
                  remove.mutate(a.name);
              }}
              aria-label={`${t("admin:backup.delete")} ${a.name}`}
              title={t("admin:backup.delete")}
            >
              <Icon name="trash" size={16} />
            </Button>
          </>
        )}
      />
    </div>
  );
}

export function BackupsAdmin() {
  const t = useT();
  const backups = useBackups();
  const run = backups.data?.run ?? null;
  const running = run?.state === "running";
  const resettable = useHasPermission("economy.manage"); // issue 557: the server decides
  return (
    <AdminPage icon="database" title={t("admin:backup.title")} description={t("admin:backup.subtitle")}>
      <AdminSection title={t("admin:backup.new")} icon="database" description={t("admin:backup.newHint")}>
        {running && run ? <RunProgress run={run} /> : <CreateForm running={running} />}
        {run && run.kind === "create" && run.state === "done" ? (
          <p role="status" className="services-admin__ok">
            <StatusBadge tone="ok">{t("admin:backup.done")}</StatusBadge>{" "}
            <code>{String(run.result.name)}</code>
          </p>
        ) : null}
        {run && run.state === "failed" ? (
          <p role="alert" className="services-admin__ko">
            {t("admin:backup.failed")} ({run.error?.code})
          </p>
        ) : null}
      </AdminSection>
      <AdminSection title={t("admin:backup.archives")} icon="folder" flush>
        <Archives archives={backups.data?.archives ?? []} />
      </AdminSection>
      <AdminSection title={t("admin:backup.restoreTitle")} icon="rocket">
        <p className="admin-muted">{t("admin:backup.restoreHint")}</p>
      </AdminSection>
      <h2 className="backup-danger-title" id="danger-zone">
        <Icon name="alert" size={18} /> {t("admin:data.danger")}
      </h2>
      <p className="admin-muted">{t("admin:data.dangerHint")}</p>
      {resettable ? <ProgressionReset /> : null}
      <div id="portal-reset">
        <AdminSection title={t("admin:system.reset.title")} icon="alert">
          <PortalReset />
        </AdminSection>
      </div>
    </AdminPage>
  );
}

export default BackupsAdmin;
