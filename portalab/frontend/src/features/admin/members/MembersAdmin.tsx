import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { api } from "../../../api/client";
import {
  AdminPage,
  AdminSection,
  AdminStats,
  AdminTable,
  AdminTabs,
  AdminToolbar,
  FormActions,
  FormGrid,
  SearchBox,
  StatusBadge,
  type Tone,
} from "../../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../../design-system/admin/Selection";
import { Avatar } from "../../../design-system/components/Avatar";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog } from "../../../design-system/components/Overlays";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import "../admin.css";
import { MemberEdit } from "./MemberEdit";
import { ServiceAccountsPanel } from "./ServiceAccountsPanel";

/**
 * Members (027 hubs; identity 002 admin API): every account with its state, creation and last sign-in,
 * searchable and filtered by state; invite a member (a verification link to share), resend it, suspend or
 * reactivate, ask for deletion (with the legal delay) or cancel it; edit a member (name, e-mail, roles,
 * linked service accounts). A second tab maps the accounts of the connected services to members. The server
 * enforces every right and protects the sole administrator. A member's name opens their card (``MemberCard``),
 * which reuses the list, the state and the actions below.
 */
export interface Member {
  id: string;
  login: string | null;
  display_name: string | null;
  state: string;
  created_at: string;
  last_sign_in_at: string | null;
  email?: string | null;
}

export const MEMBERS_KEY = ["admin", "members"] as const;
const KEY = MEMBERS_KEY;
export const STATE_TONE: Record<string, Tone> = {
  active: "ok",
  pending_verification: "info",
  inactive: "neutral",
  suspended: "warn",
  pending_deletion: "bad",
  deleted: "neutral",
};
const STATES = ["active", "pending_verification", "suspended", "inactive", "pending_deletion"] as const;

export async function allMembers(): Promise<Member[]> {
  const out: Member[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 40; page += 1) {
    const data = (
      await api.GET("/api/v1/users", { params: { query: { limit: 100, ...(cursor ? { cursor } : {}) } } })
    ).data as { items: Member[]; next_cursor: string | null } | undefined;
    out.push(...(data?.items ?? []));
    cursor = data?.next_cursor ?? null;
    if (!cursor) break;
  }
  return out;
}

function verifyLink(token: string): string {
  // issue 280: after « # » — the browser never sends it, so no server or proxy log keeps the token
  return `${window.location.origin}/verify#token=${encodeURIComponent(token)}`;
}

function InviteForm() {
  const t = useT();
  const client = useQueryClient();
  const [login, setLogin] = useState("");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const invite = useMutation({
    mutationFn: async () =>
      (
        await api.POST("/api/v1/users", {
          body: { login, display_name: name || login, email: email || null, invite: true },
        })
      ).data as { verification_token: string; expires_at: string },
    onSuccess: () => void client.invalidateQueries({ queryKey: KEY }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    invite.mutate();
  };
  if (invite.data) return <InviteLink token={invite.data.verification_token} />;
  return (
    <form onSubmit={submit} className="admin-form admin-dialog-body">
      <p className="admin-muted">{t("admin:members.inviteIntro")}</p>
      <FormGrid>
        <TextField
          label={t("admin:members.login")}
          required
          value={login}
          onChange={(e) => setLogin(e.target.value)}
        />
        <TextField label={t("admin:members.name")} value={name} onChange={(e) => setName(e.target.value)} />
        <TextField
          label={t("admin:members.email")}
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </FormGrid>
      {invite.isError ? (
        <p role="alert" className="services-admin__ko">
          {invite.error instanceof ApiError ? invite.error.message : t("admin:members.refused")}
        </p>
      ) : null}
      <FormActions>
        <Button type="submit" disabled={invite.isPending}>
          <Icon name="plus" size={16} />
          {t("admin:members.invite")}
        </Button>
      </FormActions>
    </form>
  );
}

/** ``name``: one link among several (issue 601, links issued together) — labelled with the member's name. */
export function InviteLink({ token, name }: { token: string; name?: string | undefined }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const link = verifyLink(token);
  return (
    <div className="admin-form admin-dialog-body" role="status">
      {name ? null : <p className="services-admin__ok">{t("admin:members.invited")}</p>}
      <TextField
        label={name ? t("admin:members.linkFor", { name }) : t("admin:members.link")}
        readOnly
        value={link}
        onFocus={(e) => e.target.select()}
      />
      <FormActions>
        <Button
          variant="secondary"
          onClick={() => {
            void navigator.clipboard?.writeText(link).then(() => setCopied(true));
          }}
        >
          <Icon name={copied ? "check" : "link"} size={16} />
          {copied ? t("admin:members.copied") : t("admin:members.copy")}
        </Button>
      </FormActions>
    </div>
  );
}

type Action = "suspend" | "reactivate" | "verification" | "activate" | "deletion" | "cancel-deletion";

/**
 * One member's action through its own route (its rights, its audit line) — the row's buttons and the list's
 * bulk bar (issue 601) both go through here. A new verification link comes back (to be shared by hand).
 */
async function runMemberAction(action: Action, member: Member): Promise<string | null> {
  const params = { params: { path: { user_id: member.id } } };
  const body = { reason: "admin_action" };
  if (action === "suspend") await api.POST("/api/v1/users/{user_id}/suspend", { ...params, body });
  else if (action === "reactivate") await api.POST("/api/v1/users/{user_id}/reactivate", { ...params, body });
  else if (action === "deletion") await api.POST("/api/v1/users/{user_id}/deletion", { ...params, body });
  else if (action === "cancel-deletion") await api.DELETE("/api/v1/users/{user_id}/deletion", params);
  else if (action === "activate") await api.POST("/api/v1/users/{user_id}/activate", params);
  else {
    const issued = (await api.POST("/api/v1/users/{user_id}/verification", params)).data as {
      verification_token: string;
    };
    return issued.verification_token;
  }
  return null;
}

/** When a member's action is offered — the same rule for the row's button and the bulk bar (issue 601). */
const OFFERED: Record<"activate" | "verification" | "suspend" | "reactivate", (m: Member) => boolean> = {
  activate: (m) => m.state === "pending_verification",
  verification: (m) => m.state === "pending_verification",
  suspend: (m) => m.state === "active" || m.state === "inactive",
  reactivate: (m) => m.state === "suspended",
};

export function MemberActions({
  member,
  onLink,
  edit = true,
  suspensionOnly = false,
  compact = false,
}: {
  member: Member;
  onLink: (token: string) => void;
  /** the « Edit » dialog — the member card edits inline instead */
  edit?: boolean;
  /** suspend / reactivate only (the card's « Vigilance » tab) */
  suspensionOnly?: boolean;
  /** issue 601: icons only (the list's rows), each named for assistive technologies and in its tooltip */
  compact?: boolean;
}) {
  const t = useT();
  const client = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const act = useMutation({
    mutationFn: async (action: Action) => {
      const token = await runMemberAction(action, member);
      if (token) onLink(token);
      return null;
    },
    onSuccess: () => {
      setConfirming(false);
      void client.invalidateQueries({ queryKey: KEY });
    },
  });
  const name = member.display_name ?? member.login ?? "";
  /** A state action: its label and icon, or its icon alone in the list. */
  const button = (
    action: Action,
    label: string,
    icon: string | null,
    variant: "primary" | "secondary" | "ghost",
    hint?: string,
  ) => (
    <Button
      variant={compact ? "ghost" : variant}
      onClick={() => act.mutate(action)}
      aria-label={`${label} ${name}`}
      title={compact ? (hint ?? label) : hint}
    >
      {icon ? <Icon name={icon} size={16} /> : null}
      {compact ? null : label}
    </Button>
  );
  const error = act.isError
    ? act.error instanceof ApiError
      ? act.error.message
      : t("admin:members.refused")
    : null;
  const editDialog = edit ? (
    <Dialog
      size="lg"
      title={t("admin:members.editTitle", { name })}
      closeLabel={t("admin:services.close")}
      trigger={
        <Button
          variant={compact ? "ghost" : "secondary"}
          aria-label={`${t("admin:members.edit")} ${name}`}
          title={compact ? t("admin:members.edit") : undefined}
        >
          {compact ? <Icon name="settings" size={16} /> : t("admin:members.edit")}
        </Button>
      }
    >
      <MemberEdit member={member} />
    </Dialog>
  ) : null;
  return (
    <>
      {compact ? null : editDialog}
      {error ? (
        compact ? (
          // the row stays one line: the refusal in a tooltip, read out at once
          <span className="members-table__refused" title={error}>
            <Icon name="alert" size={16} />
            <span role="alert" className="visually-hidden">
              {error}
            </span>
          </span>
        ) : (
          <span role="alert" className="admin-muted">
            {error}
          </span>
        )
      ) : null}
      {OFFERED.activate(member) && !suspensionOnly
        ? button("activate", t("admin:members.activate"), "check", "primary", t("admin:members.activateHint"))
        : null}
      {OFFERED.verification(member) && !suspensionOnly
        ? button("verification", t("admin:members.resend"), "link", "secondary")
        : null}
      {OFFERED.suspend(member)
        ? button("suspend", t("admin:members.suspend"), compact ? "lock" : null, "ghost")
        : null}
      {OFFERED.reactivate(member)
        ? button("reactivate", t("admin:members.reactivate"), compact ? "undo" : null, "secondary")
        : null}
      {suspensionOnly ? null : member.state === "pending_deletion" ? (
        <Button
          variant="ghost"
          onClick={() => act.mutate("cancel-deletion")}
          aria-label={compact ? `${t("admin:members.cancelDeletion")} ${name}` : undefined}
          title={compact ? t("admin:members.cancelDeletion") : undefined}
        >
          {compact ? <Icon name="retry" size={16} /> : t("admin:members.cancelDeletion")}
        </Button>
      ) : member.state !== "deleted" ? (
        confirming ? (
          <Button variant="danger" onClick={() => act.mutate("deletion")}>
            {t("admin:members.confirmDeletion")}
          </Button>
        ) : (
          <Button
            variant="ghost"
            onClick={() => setConfirming(true)}
            aria-label={`${t("admin:members.delete")} ${name}`}
            title={compact ? t("admin:members.delete") : undefined}
          >
            <Icon name="trash" size={16} />
          </Button>
        )
      ) : null}
      {/* the list: « Edit » always last, so the rows' icons line up */}
      {compact ? editDialog : null}
    </>
  );
}

const TABS = ["members", "accounts"] as const;

export default function MembersAdmin() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab") === "accounts" ? "accounts" : "members";
  return (
    <AdminPage
      icon="users"
      title={t("admin:members.title")}
      description={t("admin:members.subtitle")}
      primary={
        <Dialog
          title={t("admin:members.invite")}
          closeLabel={t("admin:services.close")}
          trigger={
            <Button>
              <Icon name="plus" size={16} />
              {t("admin:members.invite")}
            </Button>
          }
        >
          <InviteForm />
        </Dialog>
      }
      tabs={
        <AdminTabs
          label={t("admin:members.title")}
          current={tab}
          onChange={(next) => setParams(next === "members" ? {} : { tab: next }, { replace: true })}
          tabs={TABS.map((key) => ({ key, label: t(`admin:members.tabs.${key}`) }))}
        />
      }
    >
      {tab === "members" ? <MembersPanel /> : <ServiceAccountsPanel />}
    </AdminPage>
  );
}

const memberKey = (m: Member) => m.id;
const memberName = (m: Member) => m.display_name ?? m.login ?? "";

interface IssuedLink {
  id: string;
  name: string;
  token: string;
}

/** Issue 601: what the list's bulk bar offers — each action only for the ticked members its button shows for. */
function useMemberBulk(onLinks: (links: IssuedLink[]) => void): BulkAction<Member>[] {
  const t = useT();
  const action = (
    key: "activate" | "verification" | "suspend" | "reactivate",
    label: string,
    icon: string,
  ): BulkAction<Member> => ({
    key,
    label,
    icon,
    applies: OFFERED[key],
    run: (m) => runMemberAction(key, m),
    done: (count) => t(`admin:members.bulk.done.${key}`, { count }),
  });
  const issued: IssuedLink[] = [];
  return [
    action("activate", t("admin:members.activate"), "check"),
    {
      ...action("verification", t("admin:members.resend"), "link"),
      // each new link replaces the member's previous one: all of them are shown, to be shared
      run: async (m) => {
        const token = await runMemberAction("verification", m);
        if (token) {
          issued.push({ id: m.id, name: memberName(m), token });
          onLinks([...issued]);
        }
      },
    },
    {
      ...action("suspend", t("admin:members.suspend"), "lock"),
      confirm: {
        title: (count) => t("admin:members.bulk.suspendTitle", { count }),
        description: t("admin:members.bulk.suspendHint"),
        action: t("admin:members.suspend"),
      },
    },
    action("reactivate", t("admin:members.reactivate"), "undo"),
  ];
}

function MembersPanel() {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const members = useQuery({ queryKey: KEY, queryFn: allMembers });
  const [query, setQuery] = useState("");
  const [state, setState] = useState("all");
  const [links, setLinks] = useState<IssuedLink[]>([]);
  const all = members.data ?? [];
  const count = (s: string) => all.filter((m) => m.state === s).length;
  const needle = query.trim().toLowerCase();
  const shown = all.filter(
    (m) =>
      (state === "all" || m.state === state) &&
      (!needle || `${m.login ?? ""} ${m.display_name ?? ""} ${m.email ?? ""}`.toLowerCase().includes(needle)),
  );
  const selection = useSelection(shown, memberKey);
  const bulk = useMemberBulk(setLinks);
  const ago = (iso: string | null) => (iso ? format.relative((Date.parse(iso) - Date.now()) / 1000) : "—");
  return (
    <>
      <AdminStats
        label={t("admin:members.title")}
        stats={[
          {
            key: "all",
            label: t("admin:members.stat.total"),
            value: format.number(all.length),
            icon: "users",
            tone: "info",
          },
          {
            key: "active",
            label: t("admin:members.state.active"),
            value: format.number(count("active")),
            icon: "check",
            tone: "ok",
          },
          {
            key: "pending",
            label: t("admin:members.state.pending_verification"),
            value: format.number(count("pending_verification")),
            icon: "clock",
            tone: count("pending_verification") ? "info" : "neutral",
          },
          {
            key: "suspended",
            label: t("admin:members.state.suspended"),
            value: format.number(count("suspended")),
            icon: "lock",
            tone: count("suspended") ? "warn" : "neutral",
          },
        ]}
      />
      {links.length ? (
        <AdminSection
          title={
            links.length > 1 ? t("admin:members.links", { count: links.length }) : t("admin:members.link")
          }
          description={links.length > 1 ? t("admin:members.linksHint") : undefined}
          icon="link"
        >
          {links.length > 1 ? (
            <div className="members-links">
              {links.map((issued) => (
                <InviteLink key={issued.id} token={issued.token} name={issued.name} />
              ))}
            </div>
          ) : (
            <InviteLink token={links[0]?.token ?? ""} />
          )}
        </AdminSection>
      ) : null}
      <AdminSection title={t("admin:members.list")} icon="users" flush>
        <div className="config-toolbar">
          <AdminToolbar>
            <SearchBox label={t("admin:members.search")} value={query} onChange={setQuery} />
          </AdminToolbar>
          <AdminTabs
            label={t("admin:members.list")}
            current={state}
            onChange={setState}
            tabs={[
              { key: "all", label: t("admin:members.all"), count: all.length },
              ...STATES.map((s) => ({ key: s, label: t(`admin:members.state.${s}`), count: count(s) })),
            ]}
          />
        </div>
        <div className="admin-list members-list">
          {shown.length ? (
            <BulkBar
              selection={selection}
              actions={bulk}
              hint={t("admin:members.bulk.none")}
              onSettled={() => client.invalidateQueries({ queryKey: KEY })}
            />
          ) : null}
          <AdminTable<Member>
            label={t("admin:members.list")}
            rows={shown}
            rowKey={memberKey}
            selection={selection}
            pickLabel={(m) => t("core:bulk.pick", { name: memberName(m) })}
            dense
            empty={
              <p className="admin-muted admin-pad">{members.isPending ? "…" : t("admin:members.none")}</p>
            }
            columns={[
              {
                key: "who",
                header: t("admin:members.member"),
                primary: true,
                render: (m) => (
                  <span className="member-cell">
                    <Avatar name={m.display_name ?? m.login ?? "?"} userId={m.id} size="sm" decorative />
                    <span className="services-admin__name members-table__name">
                      <Link to={`/admin/members/${m.id}`} className="member-card__open">
                        <strong>{m.display_name ?? m.login}</strong>
                      </Link>
                      <span className="admin-muted">
                        @{m.login}
                        {/* the dot stays with the login when the e-mail goes to the next line */}
                        {m.email ? `\u00a0· ${m.email}` : ""}
                      </span>
                    </span>
                  </span>
                ),
              },
              {
                key: "state",
                header: t("admin:members.stateColumn"),
                meta: true,
                render: (m) => (
                  <StatusBadge tone={STATE_TONE[m.state] ?? "neutral"}>
                    {t(`admin:members.state.${m.state}`)}
                  </StatusBadge>
                ),
              },
              {
                key: "created",
                header: t("admin:members.created"),
                phone: "hide",
                render: (m) => <span className="members-table__when">{ago(m.created_at)}</span>,
              },
              {
                key: "seen",
                header: t("admin:members.lastSeen"),
                meta: true,
                render: (m) => <span className="members-table__when">{ago(m.last_sign_in_at)}</span>,
              },
            ]}
            actions={(m) => (
              <MemberActions
                member={m}
                onLink={(token) => setLinks([{ id: m.id, name: memberName(m), token }])}
                compact
              />
            )}
          />
        </div>
      </AdminSection>
    </>
  );
}
