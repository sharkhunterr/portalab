import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CSRF_HEADER, csrfToken } from "../../api/client";
import { AdminPage, AdminSection, AdminTable, StatusBadge } from "../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../design-system/admin/Selection";
import { Button } from "../../design-system/components/Button";
import { Icon } from "../../design-system/components/Icon";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useT } from "../../i18n/hooks/useT";
import "./security-blocks.css";

/**
 * issue 1: who the intrusion guard blocked — a member's account, a session, an address — why, for how long
 * more; an administrator lifts a block (or all of them). Each block is also in the audit log. Issue 601: the
 * blocks are a list — ticked ones are lifted together, each through the same route as its own button.
 */
interface Block {
  key: string;
  kind: "user" | "session" | "ip";
  who?: string;
  reason?: string;
  points?: number;
  paths?: string[];
  seconds_left: number;
}

const BLOCKS_KEY = ["security", "blocks"] as const;
const blockKey = (block: Block) => block.key;
const blockName = (block: Block) => block.who ?? block.key.split(":")[1]?.slice(0, 16) ?? block.key;

async function lift(key: string | null) {
  const token = csrfToken();
  const response = await fetch("/api/v1/admin/security/blocks/lift", {
    method: "POST",
    credentials: "same-origin",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { [CSRF_HEADER]: decodeURIComponent(token) } : {}),
    },
    body: JSON.stringify({ key }),
  });
  if (!response.ok) throw new Error(String(response.status));
}

export default function SecurityBlocks() {
  const t = useT();
  const client = useQueryClient();
  const blocks = useQuery({
    queryKey: BLOCKS_KEY,
    refetchInterval: 15_000,
    queryFn: async () => {
      const response = await fetch("/api/v1/admin/security/blocks", { credentials: "same-origin" });
      if (!response.ok) throw new Error(String(response.status));
      return ((await response.json()) as { blocks: Block[] }).blocks;
    },
  });
  const refresh = () => client.invalidateQueries({ queryKey: BLOCKS_KEY });
  const action = useMutation({ mutationFn: lift, onSettled: refresh });
  const list = blocks.data ?? [];
  const selection = useSelection(list, blockKey);
  const bulk: BulkAction<Block>[] = [
    {
      key: "lift",
      label: t("admin:securityBlocks.lift"),
      icon: "door-open",
      run: (block) => lift(block.key),
      done: (count) => t("admin:securityBlocks.bulk.lifted", { count }),
    },
  ];
  return (
    <AdminPage
      icon="shield"
      title={t("admin:securityBlocks.title")}
      description={t("admin:securityBlocks.description")}
    >
      <AdminSection
        title={t("admin:securityBlocks.current", { count: list.length })}
        icon="lock"
        flush
        actions={
          list.length ? (
            <Button variant="secondary" onClick={() => action.mutate(null)}>
              {t("admin:securityBlocks.liftAll")}
            </Button>
          ) : null
        }
      >
        {blocks.isPending ? <FunctionalState state="loading" label={t("admin:visuals.loading")} /> : null}
        {!blocks.isPending && !list.length ? (
          <p className="admin-muted admin-pad">{t("admin:securityBlocks.none")}</p>
        ) : null}
        {list.length ? (
          <div className="admin-list security-blocks">
            <BulkBar
              selection={selection}
              actions={bulk}
              hint={t("admin:securityBlocks.bulk.none")}
              onSettled={refresh}
            />
            <AdminTable<Block>
              label={t("admin:securityBlocks.title")}
              rows={list}
              rowKey={blockKey}
              selection={selection}
              pickLabel={(block) => t("core:bulk.pick", { name: blockName(block) })}
              dense
              columns={[
                {
                  key: "who",
                  header: t("admin:securityBlocks.who"),
                  primary: true,
                  render: (block) => <strong className="security-blocks__who">{blockName(block)}</strong>,
                },
                {
                  key: "kind",
                  header: t("admin:securityBlocks.kindColumn"),
                  meta: true,
                  render: (block) => (
                    <StatusBadge tone={block.kind === "user" ? "bad" : "warn"}>
                      {t(`admin:securityBlocks.kind.${block.kind}`)}
                    </StatusBadge>
                  ),
                },
                {
                  key: "reason",
                  header: t("admin:securityBlocks.reason"),
                  meta: true,
                  render: (block) =>
                    block.reason ? <span className="security-blocks__reason">{block.reason}</span> : "—",
                },
                {
                  key: "left",
                  header: t("admin:securityBlocks.leftColumn"),
                  meta: true,
                  render: (block) => (
                    <span className="security-blocks__left">
                      {t("admin:securityBlocks.left", {
                        minutes: Math.max(1, Math.round(block.seconds_left / 60)),
                      })}
                    </span>
                  ),
                },
              ]}
              actions={(block) => (
                <Button
                  variant="ghost"
                  onClick={() => action.mutate(block.key)}
                  aria-label={`${t("admin:securityBlocks.lift")} ${blockName(block)}`}
                >
                  <Icon name="door-open" size={16} />
                  <span className="security-blocks__lift">{t("admin:securityBlocks.lift")}</span>
                </Button>
              )}
            />
          </div>
        ) : null}
      </AdminSection>
    </AdminPage>
  );
}
