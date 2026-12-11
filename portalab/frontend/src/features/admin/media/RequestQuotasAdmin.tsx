import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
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
import { type Selection, useSelection } from "../../../design-system/admin/Selection";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import "../admin.css";

interface Limit {
  limit: number | null;
  days: number | null;
}
interface Limits {
  movie: Limit;
  tv: Limit;
}
interface Window {
  limit: number | null;
  days: number | null;
  used: number;
  remaining: number | null;
  restricted: boolean;
}
interface Account {
  account: string;
  name: string | null;
  member: { id: string; name: string | null } | null;
  exempt: boolean;
  own: Limits;
  movie: Window | null;
  tv: Window | null;
}
interface Overview {
  service_id: string;
  defaults: Limits;
  accounts: Account[];
}

const KEY = ["admin", "media", "quotas"] as const;
const EMPTY: Limits = { movie: { limit: null, days: null }, tv: { limit: null, days: null } };

const number = (value: string): number | null => (value.trim() === "" ? null : Math.max(0, Number(value)));

/** Four fields — films and series, a number of requests every number of days (empty: the default). */
function LimitsFields({
  value,
  onChange,
  emptyHint,
}: {
  value: Limits;
  onChange: (next: Limits) => void;
  emptyHint: string;
}) {
  const t = useT();
  const field = (kind: "movie" | "tv", part: "limit" | "days") => (
    <TextField
      label={t(`media:quotaAdmin.${kind}.${part}`)}
      type="number"
      min={0}
      max={part === "limit" ? 1000 : 3650}
      inputMode="numeric"
      placeholder={emptyHint}
      value={value[kind][part] ?? ""}
      onChange={(event) =>
        onChange({ ...value, [kind]: { ...value[kind], [part]: number(event.target.value) } })
      }
    />
  );
  return (
    <FormGrid>
      {field("movie", "limit")}
      {field("movie", "days")}
      {field("tv", "limit")}
      {field("tv", "days")}
    </FormGrid>
  );
}

function Usage({
  window,
  own,
  fallback,
  kind,
}: {
  window: Window | null;
  own: Limit;
  fallback: Limit;
  kind: "movie" | "tv";
}) {
  const t = useT();
  const limit = own.limit ?? fallback.limit;
  const days = own.days ?? fallback.days;
  // the kind is the column's header on wide screens; on phones, the details' line names it (issue 601)
  const what = <span className="quota-admin__kind">{t(`media:quota.kind.${kind}`)}</span>;
  if (!limit)
    return (
      <span className="quota-admin__usage">
        {what}
        <span>{t("media:quota.unlimited")}</span>
      </span>
    );
  return (
    <span className="quota-admin__usage">
      {what}
      <strong>{t("media:quotaAdmin.used", { used: window?.used ?? 0, limit })}</strong>
      <small>
        {days ? t("media:quota.every", { days }) : t("media:quota.always")}
        {own.limit === null ? ` · ${t("media:quotaAdmin.byDefault")}` : ""}
      </small>
      {window?.restricted ? <StatusBadge tone="warn">{t("media:quotaAdmin.reached")}</StatusBadge> : null}
    </span>
  );
}

function EditAccount({ account, onSave }: { account: Account; onSave: (limits: Limits) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [limits, setLimits] = useState<Limits>(account.own);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setLimits(account.own);
      }}
      trigger={
        <Button
          variant="ghost"
          aria-label={`${t("media:quotaAdmin.edit")} ${account.name ?? account.account}`}
          title={t("media:quotaAdmin.edit")}
        >
          <Icon name="settings" size={16} />
        </Button>
      }
      title={t("media:quotaAdmin.editTitle", {
        name: account.member?.name ?? account.name ?? account.account,
      })}
      description={t("media:quotaAdmin.editHint")}
      closeLabel={t("media:discover.cancel")}
      footer={
        <Button
          onClick={() => {
            onSave(limits);
            setOpen(false);
          }}
        >
          <Icon name="check" size={16} />
          {t("media:quotaAdmin.save")}
        </Button>
      }
    >
      <LimitsFields value={limits} onChange={setLimits} emptyHint={t("media:quotaAdmin.default")} />
      <Button variant="secondary" onClick={() => setLimits(EMPTY)}>
        {t("media:quotaAdmin.useDefaults")}
      </Button>
    </Dialog>
  );
}

/**
 * #3: the request service's quotas, steered from the portal — its defaults (films and series: a number of
 * requests every number of days; empty or 0: no limit), then every account with the member it is, what it
 * used and its own limits, changed one by one or for a group at once. Every change is audited.
 */
function useOverview() {
  return useQuery({
    queryKey: KEY,
    retry: false,
    queryFn: async () => {
      const { data, error } = await api.GET("/api/v1/admin/media/quotas");
      if (error) throw error;
      return data as unknown as Overview;
    },
  });
}

function useDone() {
  const client = useQueryClient();
  return (data: unknown) => {
    client.setQueryData(KEY, data as Overview);
    void client.invalidateQueries({ queryKey: ["media", "quota"] });
  };
}

/**
 * The request service's defaults (Seerr's own limits: films and series, a number of requests every number of
 * days) — also a step of the arrival wizard and of the setup assistant when Seerr is connected (issue 249).
 */
export function RequestQuotaDefaults() {
  const t = useT();
  const overview = useOverview();
  const done = useDone();
  const [defaults, setDefaults] = useState<Limits | null>(null);
  const [saved, setSaved] = useState(false);
  const saveDefaults = useMutation({
    mutationFn: async (limits: Limits) =>
      (await api.PUT("/api/v1/admin/media/quotas/defaults", { body: limits })).data,
    onSuccess: (data) => {
      done(data);
      setDefaults(null);
      setSaved(true);
    },
  });
  if (!overview.data) return null;
  const shown = defaults ?? overview.data.defaults ?? EMPTY;
  return (
    <AdminSection
      title={t("media:quotaAdmin.defaults")}
      description={t("media:quotaAdmin.defaultsHint")}
      icon="settings"
    >
      <LimitsFields
        value={shown}
        onChange={(next) => {
          setSaved(false);
          setDefaults(next);
        }}
        emptyHint={t("media:quota.unlimited")}
      />
      {saveDefaults.isError ? (
        <p role="alert" className="quota-admin__error">
          {t("media:quotaAdmin.failed")}
        </p>
      ) : null}
      <FormActions>
        {saved ? <p role="status">{t("media:quotaAdmin.saved")}</p> : null}
        <Button
          disabled={!defaults || saveDefaults.isPending}
          onClick={() => defaults && saveDefaults.mutate(defaults)}
        >
          <Icon name="check" size={16} />
          {t("media:quotaAdmin.save")}
        </Button>
      </FormActions>
    </AdminSection>
  );
}

const accountKey = (row: Account) => row.account;
const accountName = (row: Account) => row.member?.name ?? row.name ?? row.account;

/**
 * Issue 601: the bar of the ticked accounts — the same as the kit's ``BulkBar`` (its look, its count, its
 * result line), but its one action is a form: the same limits for all of them, in one call to the service's
 * own bulk route. An exempt account takes no limit: it is left out of the count and of the call.
 */
function QuotaBulkBar({
  selection,
  onApply,
  pending,
  result,
}: {
  selection: Selection<Account>;
  onApply: (limits: Limits, accounts: string[]) => Promise<unknown>;
  pending: boolean;
  result: string;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [limits, setLimits] = useState<Limits>(EMPTY);
  const chosen = selection.chosen;
  const takers = chosen.filter((row) => !row.exempt);
  return (
    <div className="bulk-bar" data-active={chosen.length > 0 || undefined}>
      <p className="bulk-bar__count" aria-live="polite">
        {chosen.length ? t("core:bulk.selected", { count: chosen.length }) : t("admin:quotas.bulk.none")}
      </p>
      {chosen.length ? (
        <div className="bulk-bar__actions">
          <Dialog
            open={open}
            onOpenChange={(next) => {
              setOpen(next);
              if (next) setLimits(EMPTY);
            }}
            trigger={
              <Button variant="ghost" disabled={takers.length === 0 || pending}>
                <Icon name="settings" size={16} />
                {t("admin:quotas.bulk.set")} · {takers.length}
              </Button>
            }
            title={t("media:quotaAdmin.bulkTitle", { count: takers.length })}
            description={t("media:quotaAdmin.bulkHint")}
            closeLabel={t("media:discover.cancel")}
            footer={
              <Button
                disabled={pending}
                onClick={() => {
                  // a refusal is told on the page (the accounts stay ticked)
                  void onApply(
                    limits,
                    takers.map((row) => row.account),
                  )
                    .catch(() => undefined)
                    .finally(() => setOpen(false));
                }}
              >
                <Icon name="check" size={16} />
                {t("media:quotaAdmin.apply")}
              </Button>
            }
          >
            <LimitsFields value={limits} onChange={setLimits} emptyHint={t("media:quotaAdmin.default")} />
          </Dialog>
          <Button variant="ghost" onClick={selection.clear} disabled={pending}>
            <Icon name="close" size={16} />
            {t("core:bulk.clear")}
          </Button>
        </div>
      ) : null}
      <p className="bulk-bar__result" role="status">
        {result}
      </p>
    </div>
  );
}

export default function RequestQuotasAdmin() {
  const t = useT();
  const overview = useOverview();
  const done = useDone();
  const accounts = overview.data?.accounts ?? [];
  const selection = useSelection(accounts, accountKey);
  const saveOne = useMutation({
    mutationFn: async ({ account, limits }: { account: string; limits: Limits }) =>
      (
        await api.PUT("/api/v1/admin/media/quotas/accounts/{account}", {
          params: { path: { account } },
          body: limits,
        })
      ).data,
    onSuccess: done,
  });
  const saveMany = useMutation({
    mutationFn: async ({ limits, accounts: picked }: { limits: Limits; accounts: string[] }) =>
      (await api.PUT("/api/v1/admin/media/quotas/accounts", { body: { ...limits, accounts: picked } })).data,
    onSuccess: (data) => {
      done(data);
      selection.clear(); // on a refusal the accounts stay ticked, to try again
    },
  });
  const data = overview.data;
  const failed = saveOne.isError || saveMany.isError;
  const changed = saveMany.isSuccess
    ? t("admin:quotas.bulk.done", { count: saveMany.variables.accounts.length })
    : "";
  return (
    <AdminPage icon="coins" title={t("media:quotaAdmin.title")} description={t("media:quotaAdmin.pitch")}>
      {overview.isPending ? <FunctionalState state="loading" /> : null}
      {overview.isError ? (
        <AdminEmpty
          icon="inbox"
          title={t("media:quotaAdmin.none")}
          action={<Link to="/admin/services">{t("media:sources.addService")}</Link>}
        />
      ) : null}
      {failed ? (
        <p role="alert" className="quota-admin__error">
          {t("media:quotaAdmin.failed")}
        </p>
      ) : null}
      {data ? (
        <>
          <RequestQuotaDefaults />
          <AdminSection
            title={t("media:quotaAdmin.accounts")}
            description={t("media:quotaAdmin.accountsHint")}
            icon="users"
            flush
          >
            <div className="admin-list quota-admin__list">
              {data.accounts.length ? (
                <QuotaBulkBar
                  selection={selection}
                  pending={saveMany.isPending}
                  result={changed}
                  onApply={(limits, picked) => saveMany.mutateAsync({ limits, accounts: picked })}
                />
              ) : null}
              <AdminTable<Account>
                label={t("media:quotaAdmin.accounts")}
                rows={data.accounts}
                rowKey={accountKey}
                selection={selection}
                pickLabel={(row) => t("core:bulk.pick", { name: accountName(row) })}
                dense
                columns={[
                  {
                    key: "who",
                    header: t("media:quotaAdmin.member"),
                    primary: true,
                    render: (row) => (
                      <span className="quota-admin__who">
                        <strong>{accountName(row)}</strong>
                        <small>
                          {row.member
                            ? row.name
                            : t("media:quotaAdmin.unlinked", { name: row.name ?? row.account })}
                        </small>
                      </span>
                    ),
                  },
                  {
                    key: "movie",
                    header: t("media:quota.kind.movie"),
                    meta: true,
                    render: (row) =>
                      row.exempt ? (
                        <StatusBadge tone="info">{t("media:quotaAdmin.exempt")}</StatusBadge>
                      ) : (
                        <Usage
                          window={row.movie}
                          own={row.own.movie}
                          fallback={data.defaults.movie}
                          kind="movie"
                        />
                      ),
                  },
                  {
                    key: "tv",
                    header: t("media:quota.kind.tv"),
                    meta: true,
                    render: (row) =>
                      row.exempt ? null : (
                        <Usage window={row.tv} own={row.own.tv} fallback={data.defaults.tv} kind="tv" />
                      ),
                  },
                ]}
                actions={(row) =>
                  row.exempt ? null : (
                    <EditAccount
                      account={row}
                      onSave={(limits) => saveOne.mutate({ account: row.account, limits })}
                    />
                  )
                }
              />
            </div>
          </AdminSection>
        </>
      ) : null}
    </AdminPage>
  );
}
