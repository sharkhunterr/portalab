import { api } from "../../../api/client";
import {
  type AccountMember,
  type AccountsOverview,
  accountLabel,
  loginFrom,
  type ServiceAccount,
} from "./accounts";

/**
 * Issue 578 — members proposed from the services' accounts: the unlinked accounts that look like the same
 * person across services (Plex, Tautulli, Seerr, Grimmory, RomM…) grouped, each group proposed either as a
 * new member (its name, login and e-mail taken from the accounts) or linked to the member it obviously is.
 *
 * Grouping: the same e-mail first, then the same user name, then the same name (display name, user name or
 * the e-mail's name — accents, case and punctuation ignored). Never two accounts of one service in a group,
 * never two members; a name shared by two accounts of one service tells nothing and is not used. Linked
 * accounts count for their member (an unlinked Seerr account with the e-mail of a linked Plex one goes to
 * its member). Nothing is applied here: the admin edits the proposals, then applies them with the existing
 * endpoints (create a member, link an account).
 */
export type Reason = "email" | "login" | "name";

export interface AccountRef {
  key: string;
  service: string;
  serviceName: string;
  account: ServiceAccount;
}

export interface Proposal {
  id: string;
  accounts: AccountRef[];
  /** The existing member to link the accounts to; ``null``: a new member. */
  member: string | null;
  reasons: Reason[];
  display_name: string;
  login: string;
  email: string;
  selected: boolean;
}

const STRENGTH: Record<Reason, number> = { email: 3, login: 2, name: 1 };
export const LOGIN_PATTERN = /^[a-z0-9][a-z0-9._-]{2,63}$/;

/** Issue 582: the unlinked accounts that can no longer use their service — left out of the proposals. */
export function formerAccounts(overview: AccountsOverview): number {
  return overview.services.reduce(
    (n, block) => n + block.accounts.filter((a) => !a.linked_user_id && a.active === false).length,
    0,
  );
}

export function normalize(value: string | null | undefined): string {
  if (!value) return "";
  return value
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

export const accountKey = (service: string, account: ServiceAccount) => `${service}:${account.external_id}`;

interface Node {
  id: string;
  services: Set<string>;
  member: string | null;
  refs: AccountRef[]; // the unlinked accounts
  reasons: Set<Reason>;
}

function emailOf(value: string | null | undefined): string {
  return (value ?? "").trim().toLowerCase();
}

/** The keys an account (or a member) can be matched by, with how strongly. */
function keys(email: string | null, login: string | null, display: string | null): Array<[string, Reason]> {
  const out: Array<[string, Reason]> = [];
  const mail = emailOf(email);
  if (mail.includes("@")) out.push([`email:${mail}`, "email"]);
  const user = normalize(login);
  if (user.length >= 3) out.push([`login:${user}`, "login"]);
  for (const name of new Set([user, normalize(display), normalize(mail.split("@")[0])])) {
    if (name.length >= 4) out.push([`name:${name}`, "name"]);
  }
  return out;
}

export function propose(overview: AccountsOverview): Proposal[] {
  const nodes = new Map<string, Node>();
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    parent.set(id, root);
    return root;
  };
  const add = (node: Node) => {
    nodes.set(node.id, node);
    parent.set(node.id, node.id);
  };
  // key -> holders (node id, service or null for a member)
  const holders = new Map<string, Array<{ node: string; service: string | null; reason: Reason }>>();
  const hold = (node: string, service: string | null, found: Array<[string, Reason]>) => {
    for (const [key, reason] of found) {
      const list = holders.get(key) ?? [];
      if (!list.some((h) => h.node === node && h.service === service)) list.push({ node, service, reason });
      holders.set(key, list);
    }
  };
  for (const member of overview.members) {
    add({ id: `m:${member.id}`, services: new Set(), member: member.id, refs: [], reasons: new Set() });
    hold(`m:${member.id}`, null, keys(member.email, member.login, member.display_name));
  }
  for (const block of overview.services) {
    for (const account of block.accounts) {
      const key = accountKey(block.service_id, account);
      const found = keys(account.email, account.username, account.display_name);
      if (account.linked_user_id) {
        const owner = nodes.get(`m:${account.linked_user_id}`);
        if (!owner) continue;
        owner.services.add(block.service_id); // the member already has an account of this service
        hold(owner.id, block.service_id, found);
        continue;
      }
      if (account.active === false) continue; // issue 582: a former account (no access any more) is proposed for no one
      const ref: AccountRef = { key, service: block.service_id, serviceName: block.name, account };
      add({ id: key, services: new Set([block.service_id]), member: null, refs: [ref], reasons: new Set() });
      hold(key, block.service_id, found);
    }
  }
  // the links, strongest first; a key two accounts of one service share says nothing
  const edges: Array<{ a: string; b: string; reason: Reason }> = [];
  for (const [, list] of [...holders.entries()].sort(([x], [y]) => (x < y ? -1 : 1))) {
    const services = list.map((h) => h.service).filter((s): s is string => s !== null);
    if (new Set(services).size !== services.length) continue;
    if (list.filter((h) => h.service === null).length > 1) continue; // two members share it: unclear
    const [head, ...rest] = list;
    if (!head) continue;
    for (const other of rest) edges.push({ a: head.node, b: other.node, reason: other.reason });
  }
  edges.sort((x, y) => STRENGTH[y.reason] - STRENGTH[x.reason]);
  for (const { a, b, reason } of edges) {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) {
      nodes.get(ra)?.reasons.add(reason);
      continue;
    }
    const na = nodes.get(ra);
    const nb = nodes.get(rb);
    if (!na || !nb) continue;
    if (na.member && nb.member) continue;
    if ([...nb.services].some((s) => na.services.has(s))) continue;
    parent.set(rb, ra);
    na.member = na.member ?? nb.member;
    for (const s of nb.services) na.services.add(s);
    na.refs.push(...nb.refs);
    for (const r of nb.reasons) na.reasons.add(r);
    na.reasons.add(reason);
  }
  const taken = new Set(overview.members.map((m) => m.login ?? "").filter(Boolean));
  const out: Proposal[] = [];
  for (const node of nodes.values()) {
    if (find(node.id) !== node.id || !node.refs.length) continue;
    let member = node.member;
    if (!member) {
      // the server's own suggestion (same e-mail or name as a member) when every account agrees
      const hints = new Set(node.refs.map((r) => r.account.suggestion?.user_id).filter(Boolean));
      if (hints.size === 1) {
        const [hint] = [...hints];
        member = hint ?? null;
        if (member && node.refs.some((r) => r.account.suggestion?.user_id !== member)) member = null;
      }
    }
    out.push(draft(node.refs, member, [...node.reasons], taken));
  }
  return out.sort(order);
}

/** A proposal's editable values, from its accounts. */
export function draft(
  refs: AccountRef[],
  member: string | null,
  reasons: Reason[],
  taken: Set<string>,
): Proposal {
  const accounts = [...refs].sort((x, y) => x.serviceName.localeCompare(y.serviceName));
  const first = accounts[0];
  if (!first) throw new Error("A proposal needs an account.");
  const named = accounts.map((r) => r.account.display_name?.trim()).filter((n): n is string => !!n);
  const display_name = (named.find((n) => /\s/.test(n)) ?? named[0] ?? accountLabel(first.account))
    .slice(0, 64)
    .trim();
  const email = accounts.map((r) => emailOf(r.account.email)).find((m) => m.includes("@")) ?? "";
  const source = accounts.find((r) => r.account.username) ?? first;
  let login = "";
  if (!member) {
    login = loginFrom(source.account, taken);
    taken.add(login);
  }
  return {
    id: first.key,
    accounts,
    member,
    reasons: [...new Set(reasons)].sort((x, y) => STRENGTH[y] - STRENGTH[x]),
    display_name,
    login,
    email,
    // grouped accounts or a known member: proposed ticked; a lone account becoming a member: left to the admin
    selected: member !== null || accounts.length > 1,
  };
}

function order(x: Proposal, y: Proposal): number {
  const rank = (p: Proposal) => (p.member ? 0 : p.accounts.length > 1 ? 1 : 2);
  return (
    rank(x) - rank(y) || y.accounts.length - x.accounts.length || x.display_name.localeCompare(y.display_name)
  );
}

export interface ProposalResult {
  id: string;
  name: string;
  linked: number;
  login?: string | undefined;
  token?: string | undefined;
  error?: string | undefined;
}

/** Issue 578: one proposal applied — the member made when it is a new one (a login taken gets a number),
 * then every account linked to it (its past plays and requests become theirs). */
export async function applyProposal(
  proposal: Proposal,
  members: readonly AccountMember[],
  taken: Set<string>,
  invite = false,
): Promise<ProposalResult> {
  const lead = proposal.accounts[0];
  const name = proposal.display_name.trim() || (lead ? accountLabel(lead.account) : proposal.login);
  let user = proposal.member;
  const result: ProposalResult = { id: proposal.id, name, linked: 0 };
  if (!user) {
    let login = proposal.login;
    for (let attempt = 2; attempt < 7 && !user; attempt++) {
      try {
        const { data } = await api.POST("/api/v1/users", {
          // issue 583: simply created (active, nothing sent) unless the admin chose to invite
          body: {
            login,
            display_name: name.slice(0, 64),
            email: proposal.email.trim() || null,
            invite,
          },
        });
        const issued = data as unknown as { user_id: string; verification_token?: string | null };
        user = issued.user_id;
        result.login = login;
        result.token = issued.verification_token ?? undefined;
        taken.add(login);
      } catch (error) {
        const { status, code } = error as { status?: number; code?: string };
        result.error = (error as Error).message;
        if (status !== 409 || !code?.includes("login")) return result;
        login = `${proposal.login.slice(0, 60)}-${attempt}`;
      }
    }
    if (!user) return result;
    result.error = undefined;
  } else if (!members.some((m) => m.id === user)) {
    return { ...result, error: "member" };
  }
  for (const ref of proposal.accounts) {
    try {
      await api.PUT("/api/v1/admin/media/accounts/{service_id}", {
        params: { path: { service_id: ref.service } },
        body: { external_user_id: ref.account.external_id, user_id: user },
      });
      result.linked += 1;
    } catch (error) {
      result.error = (error as Error).message;
    }
  }
  return result;
}
