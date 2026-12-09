import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AdminEmpty, AdminSection, StatusBadge } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { SelectField, TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import {
  ACCOUNTS_KEY,
  type AccountMember,
  type AccountsOverview,
  accountLabel,
  memberLabel,
} from "./accounts";
import { CreationMode } from "./CreationMode";
import {
  type AccountRef,
  applyProposal,
  draft,
  formerAccounts,
  LOGIN_PATTERN,
  type Proposal,
  type ProposalResult,
  propose,
} from "./proposals";

/**
 * Issue 578 — the service accounts screen opens on proposals: the accounts that look like the same person
 * across services, each group proposed as a new member or linked to an existing one. Every proposal can be
 * changed (name, login, e-mail, the member it goes to, its accounts — removed, or moved from another one),
 * ticked or not; the ticked ones are applied together. « Advanced » opens the manual screen.
 */
type T = ReturnType<typeof useT>;

const NEW = "";
let splits = 0; // ids of the proposals made of an account taken out of another

function reasonLabel(t: T, reason: string): string {
  return reason === "login"
    ? t("admin:accounts.proposals.reason.login")
    : t(`admin:accounts.reason.${reason}`);
}

function refLabel(ref: AccountRef): string {
  return `${ref.serviceName} — ${accountLabel(ref.account)}`;
}

function ProposalCard({
  proposal,
  others,
  members,
  onChange,
  onMove,
  onRemove,
}: {
  proposal: Proposal;
  others: AccountRef[];
  members: AccountMember[];
  onChange: (patch: Partial<Proposal>) => void;
  onMove: (key: string) => void;
  onRemove: (key: string) => void;
}) {
  const t = useT();
  const member = members.find((m) => m.id === proposal.member);
  const name = member
    ? memberLabel(member)
    : proposal.display_name ||
      (proposal.accounts[0] ? accountLabel(proposal.accounts[0].account) : proposal.login);
  const services = new Set(proposal.accounts.map((r) => r.service));
  const addable = others.filter((r) => !services.has(r.service));
  const badLogin = !member && !LOGIN_PATTERN.test(proposal.login);
  return (
    <li className="account-proposal" data-selected={proposal.selected || undefined}>
      <div className="account-proposal__head">
        <label className="account-proposal__pick">
          <input
            type="checkbox"
            checked={proposal.selected}
            onChange={(e) => onChange({ selected: e.target.checked })}
          />
          <strong>{name}</strong>
        </label>
        <span className="account-proposal__badges">
          <StatusBadge tone={member ? "ok" : "info"}>
            {t(member ? "admin:accounts.proposals.existing" : "admin:accounts.proposals.new")}
          </StatusBadge>
          {proposal.reasons[0] ? (
            // the strongest reason only: the others add nothing to it
            <StatusBadge tone="neutral">{reasonLabel(t, proposal.reasons[0])}</StatusBadge>
          ) : (
            <StatusBadge tone="neutral">{t("admin:accounts.proposals.lone")}</StatusBadge>
          )}
        </span>
      </div>
      <ul
        className="account-proposal__accounts"
        aria-label={t("admin:accounts.proposals.accountsOf", { name })}
      >
        {proposal.accounts.map((ref) => (
          <li key={ref.key}>
            <Icon name="server" size={14} />
            <span className="account-proposal__account">
              <span>
                <strong>{ref.serviceName}</strong> · {accountLabel(ref.account)}
              </span>
              {ref.account.email ? <span className="admin-muted">{ref.account.email}</span> : null}
            </span>
            {proposal.accounts.length > 1 ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onRemove(ref.key)}
                aria-label={t("admin:accounts.proposals.remove", { account: refLabel(ref) })}
              >
                <Icon name="close" size={14} />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      <div className="account-proposal__fields">
        <SelectField
          label={t("admin:accounts.proposals.target")}
          value={proposal.member ?? NEW}
          onChange={(e) => onChange({ member: e.target.value || null })}
        >
          <option value={NEW}>{t("admin:accounts.proposals.targetNew")}</option>
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {memberLabel(m)}
              {m.login && m.login !== m.display_name ? ` (@${m.login})` : ""}
            </option>
          ))}
        </SelectField>
        {member ? null : (
          <>
            <TextField
              label={t("admin:accounts.proposals.name")}
              value={proposal.display_name}
              maxLength={64}
              onChange={(e) => onChange({ display_name: e.target.value })}
            />
            <TextField
              label={t("admin:accounts.proposals.login")}
              value={proposal.login}
              maxLength={64}
              autoCapitalize="none"
              spellCheck={false}
              error={badLogin ? t("admin:accounts.proposals.loginInvalid") : undefined}
              onChange={(e) => onChange({ login: e.target.value.trim().toLowerCase() })}
            />
            <TextField
              label={t("admin:accounts.proposals.email")}
              type="email"
              value={proposal.email}
              maxLength={254}
              onChange={(e) => onChange({ email: e.target.value })}
            />
          </>
        )}
        {addable.length ? (
          <SelectField
            label={t("admin:accounts.proposals.add")}
            value=""
            onChange={(e) => e.target.value && onMove(e.target.value)}
          >
            <option value="">{t("admin:accounts.proposals.addPick")}</option>
            {addable.map((ref) => (
              <option key={ref.key} value={ref.key}>
                {refLabel(ref)}
                {ref.account.email ? ` · ${ref.account.email}` : ""}
              </option>
            ))}
          </SelectField>
        ) : null}
      </div>
    </li>
  );
}

function Results({ results }: { results: ProposalResult[] }) {
  const t = useT();
  if (!results.length) return null;
  const origin = globalThis.location?.origin ?? "";
  const done = results.filter((r) => !r.error);
  const failed = results.filter((r) => r.error);
  return (
    <AdminSection title={t("admin:accounts.proposals.done", { count: done.length })} icon="check" flush>
      {done.some((r) => r.login) ? (
        <p className="admin-muted admin-pad">
          {t(done.some((r) => r.token) ? "admin:accounts.created.inviteHint" : "admin:accounts.created.hint")}
        </p>
      ) : null}
      <ul className="admin-list" role="status">
        {done.map((r) => (
          <li key={r.id}>
            <span className="admin-list__main">
              <strong>{r.name}</strong>
              <span className="admin-muted">
                {r.login ? `@${r.login} · ` : ""}
                {t("admin:accounts.proposals.linkedCount", { count: r.linked })}
              </span>
            </span>
            {r.token ? (
              <input
                readOnly
                className="accounts-created__link"
                aria-label={`${t("admin:accounts.created.link")} — ${r.name}`}
                value={`${origin}/verify#token=${r.token}`}
                onFocus={(e) => e.currentTarget.select()}
              />
            ) : null}
          </li>
        ))}
        {failed.map((r) => (
          <li key={r.id}>
            <span className="admin-list__main">
              <strong>{r.name}</strong>
              <span role="alert" className="admin-muted">
                {t("admin:accounts.proposals.failed")} {r.error === "member" ? "" : r.error}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </AdminSection>
  );
}

export function AccountProposals({
  overview,
  onAdvanced,
  invite = false,
  onInvite,
}: {
  overview: AccountsOverview;
  onAdvanced: () => void;
  /** issue 583: invite the new members instead of simply creating them */
  invite?: boolean;
  onInvite?: (invite: boolean) => void;
}) {
  const t = useT();
  const client = useQueryClient();
  const [items, setItems] = useState<Proposal[]>(() => propose(overview));
  const [seen, setSeen] = useState(overview);
  const [results, setResults] = useState<ProposalResult[]>([]);
  if (seen !== overview) {
    // the accounts changed (applied here or elsewhere): proposed again from what is left
    setSeen(overview);
    setItems(propose(overview));
  }
  const members = overview.members;
  const update = (id: string, patch: Partial<Proposal>) =>
    setItems((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const taken = () =>
    new Set([...members.map((m) => m.login ?? ""), ...items.map((p) => p.login)].filter(Boolean));
  /** An account taken out of its proposal: it becomes one of its own (nothing is lost), left unticked. */
  const remove = (id: string, key: string) =>
    setItems((list) => {
      const ref = list.find((p) => p.id === id)?.accounts.find((r) => r.key === key);
      if (!ref) return list;
      const rest = list.map((p) =>
        p.id === id
          ? reshape(
              p,
              p.accounts.filter((r) => r.key !== key),
            )
          : p,
      );
      splits += 1;
      return [...rest, { ...draft([ref], null, [], taken()), id: `split-${splits}`, selected: false }];
    });
  const move = (id: string, key: string) =>
    setItems((list) => {
      const ref = list.flatMap((p) => p.accounts).find((r) => r.key === key);
      if (!ref) return list;
      return list
        .map((p) =>
          p.id === id
            ? reshape(p, [...p.accounts, ref])
            : p.accounts.some((r) => r.key === key)
              ? reshape(
                  p,
                  p.accounts.filter((r) => r.key !== key),
                )
              : p,
        )
        .filter((p) => p.accounts.length);
    });
  const chosen = items.filter((p) => p.selected);
  const invalid = chosen.some((p) => !p.member && !LOGIN_PATTERN.test(p.login));
  const apply = useMutation({
    mutationFn: async () => {
      const logins = new Set(members.map((m) => m.login ?? "").filter(Boolean));
      const out: ProposalResult[] = [];
      for (const proposal of chosen) out.push(await applyProposal(proposal, members, logins, invite));
      return out;
    },
    onSuccess: (out) => {
      setResults((r) => [...out, ...r]);
      void client.invalidateQueries({ queryKey: ACCOUNTS_KEY });
    },
  });
  const creating = chosen.filter((p) => !p.member).length;
  const linking = chosen.reduce((n, p) => n + p.accounts.length, 0);
  return (
    <>
      <Results results={results} />
      <AdminSection
        title={t("admin:accounts.proposals.title")}
        description={t("admin:accounts.proposals.intro")}
        icon="sparkles"
        actions={
          <Button variant="secondary" onClick={onAdvanced}>
            <Icon name="settings" size={16} />
            {t("admin:accounts.proposals.advanced")}
          </Button>
        }
      >
        {formerAccounts(overview) ? (
          <p className="admin-muted">
            {t("admin:accounts.proposals.former", { count: formerAccounts(overview) })}
          </p>
        ) : null}
        {items.length ? (
          <>
            {onInvite ? <CreationMode invite={invite} onChange={onInvite} /> : null}
            <div className="account-proposals__bar">
              <p className="admin-muted" aria-live="polite">
                {t("admin:accounts.proposals.summary", {
                  count: chosen.length,
                  create: creating,
                  link: linking,
                })}
              </p>
              <span className="accounts-actions">
                <Button
                  variant="ghost"
                  onClick={() =>
                    setItems((list) => list.map((p) => ({ ...p, selected: chosen.length === 0 })))
                  }
                >
                  {t(
                    chosen.length
                      ? "admin:accounts.proposals.selectNone"
                      : "admin:accounts.proposals.selectAll",
                  )}
                </Button>
                <Button
                  disabled={!chosen.length || invalid || apply.isPending}
                  aria-busy={apply.isPending}
                  onClick={() => apply.mutate()}
                >
                  <Icon name="user-plus" size={16} />
                  {t(
                    apply.isPending ? "admin:accounts.proposals.applying" : "admin:accounts.proposals.apply",
                  )}
                </Button>
              </span>
            </div>
            <ul className="account-proposals">
              {items.map((proposal) => (
                <ProposalCard
                  key={proposal.id}
                  proposal={proposal}
                  others={items.filter((p) => p.id !== proposal.id).flatMap((p) => p.accounts)}
                  members={members}
                  onChange={(patch) => update(proposal.id, patch)}
                  onMove={(key) => move(proposal.id, key)}
                  onRemove={(key) => remove(proposal.id, key)}
                />
              ))}
            </ul>
          </>
        ) : (
          <AdminEmpty icon="check" title={t("admin:accounts.proposals.none")} />
        )}
      </AdminSection>
    </>
  );
}

/** A proposal whose accounts changed: its reasons no longer hold, its values are kept. */
function reshape(proposal: Proposal, accounts: AccountRef[]): Proposal {
  return { ...proposal, accounts, reasons: accounts.length > 1 ? proposal.reasons : [] };
}
