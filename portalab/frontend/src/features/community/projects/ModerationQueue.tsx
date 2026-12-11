import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { AdminPage, AdminSection, AdminTable } from "../../../design-system/admin/AdminKit";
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
import { SafeHtml } from "../../content/SafeHtml";
import { type Proposal, useModeration } from "./api";
import "../community.css";

/** ``/admin/community/moderation`` (spec 012 T023, ``community.moderate``): approve or reject proposals. */
export default function ModerationQueue() {
  const t = useT();
  const { queue, decide } = useModeration();
  const [reason, setReason] = useState("");
  const [layout, setLayout] = useLayoutPreference("community.moderation");
  const proposals = queue.data ?? [];
  return (
    <AdminPage
      icon="users"
      title={t("community:moderation.title")}
      description={t("community:moderation.description")}
    >
      <AdminSection title={t("community:moderation.queue")} icon="inbox">
        {proposals.length ? (
          <div className="admin-list__tools">
            <LayoutSwitch value={layout} onChange={setLayout} />
          </div>
        ) : null}
        {layout === "cards" ? (
          <TextField
            label={t("community:moderation.reason")}
            value={reason}
            maxLength={500}
            onChange={(e) => setReason(e.target.value)}
          />
        ) : null}
        {queue.isError ? <FunctionalState state="unavailable" onRetry={() => queue.refetch()} /> : null}
        {queue.data?.length === 0 ? <p className="admin-muted">{t("community:moderation.empty")}</p> : null}
        {proposals.length && layout === "list" ? <ProposalTable proposals={proposals} /> : null}
        {layout === "cards" ? (
          <ul className="ds-stack">
            {proposals.map((proposal) => (
              <li key={proposal.id} className="ds-card ds-stack">
                <h2>{proposal.title}</h2>
                <SafeHtml html={proposal.rendered_html} diagrams={false} />
                <div className="ds-stack--row">
                  <Button onClick={() => decide.mutate({ id: proposal.id, approve: true, reason })}>
                    {t("community:moderation.approve")}
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => decide.mutate({ id: proposal.id, approve: false, reason })}
                  >
                    {t("community:moderation.reject")}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : null}
      </AdminSection>
    </AdminPage>
  );
}

/** One proposal's decision, through its own route (its rights, its moderation log line). */
async function moderate(id: string, approve: boolean, reason?: string) {
  const params = { params: { path: { proposal_id: id } }, body: { reason: reason ?? null } };
  if (approve) await api.POST("/api/v1/admin/community/moderation/proposals/{proposal_id}/approve", params);
  else await api.POST("/api/v1/admin/community/moderation/proposals/{proposal_id}/reject", params);
}

const proposalKey = (p: Proposal) => p.id;

/** Issue 601: the compact list — one line per proposal, ticked and decided together. */
function ProposalTable({ proposals }: { proposals: Proposal[] }) {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const selection = useSelection(proposals, proposalKey);
  const reason = {
    label: t("community:moderation.reason"),
    hint: t("community:moderation.bulk.reasonHint"),
    maxLength: 500,
  };
  const actions: BulkAction<Proposal>[] = [
    {
      key: "approve",
      icon: "check",
      label: t("community:moderation.approve"),
      run: (p, why) => moderate(p.id, true, why),
      confirm: {
        title: (count) => t("community:moderation.bulk.approveTitle", { count }),
        description: t("community:moderation.bulk.approveHint"),
        action: t("community:moderation.approve"),
        tone: "primary",
        reason,
      },
      done: (count) => t("community:moderation.bulk.done.approve", { count }),
    },
    {
      key: "reject",
      icon: "close",
      label: t("community:moderation.reject"),
      run: (p, why) => moderate(p.id, false, why),
      confirm: {
        title: (count) => t("community:moderation.bulk.rejectTitle", { count }),
        description: t("community:moderation.bulk.rejectHint"),
        action: t("community:moderation.reject"),
        tone: "primary",
        reason,
      },
      done: (count) => t("community:moderation.bulk.done.reject", { count }),
    },
  ];
  return (
    <div className="admin-list moderation-proposals">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("community:moderation.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: ["community", "proposals"] })}
      />
      <AdminTable
        label={t("community:moderation.queue")}
        rows={proposals}
        rowKey={proposalKey}
        selection={selection}
        pickLabel={(p) => t("core:bulk.pick", { name: p.title })}
        dense
        columns={[
          {
            key: "title",
            header: t("community:moderation.column.title"),
            primary: true,
            render: (p) => <span className="moderation-proposals__title">{p.title}</span>,
          },
          {
            key: "kind",
            header: t("community:proposals.kindLabel"),
            meta: true,
            render: (p) => (
              <span className="ds-badge moderation-proposals__kind">
                {t(`community:proposals.kind.${p.kind}`)}
              </span>
            ),
          },
          {
            key: "proposer",
            header: t("community:moderation.column.proposer"),
            meta: true,
            render: (p) => (
              <span className="moderation-proposals__who">
                {p.proposer?.display_name ?? t("community:moderation.column.unknown")}
              </span>
            ),
          },
          {
            key: "date",
            header: t("community:moderation.column.date"),
            phone: "hide",
            render: (p) => (
              <time
                className="moderation-proposals__date"
                dateTime={p.created_at}
                title={format.dateTime(p.created_at)}
              >
                {format.date(p.created_at, "medium")}
              </time>
            ),
          },
        ]}
        actions={(p) => <ReadProposal proposal={p} />}
      />
    </div>
  );
}

/** The list's row: the proposal as its author wrote it, to read before deciding. */
function ReadProposal({ proposal }: { proposal: Proposal }) {
  const t = useT();
  return (
    <Dialog
      size="lg"
      trigger={
        <Button variant="ghost">
          <Icon name="eye" size={16} />
          <span className="visually-hidden">
            {t("community:moderation.read")}: {proposal.title}
          </span>
        </Button>
      }
      title={proposal.title}
      closeLabel={t("community:proposals.close")}
    >
      <SafeHtml html={proposal.rendered_html} diagrams={false} />
    </Dialog>
  );
}
