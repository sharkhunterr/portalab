import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../../api/client";
import {
  AdminPage,
  AdminSection,
  AdminStats,
  AdminTable,
  AdminTabs,
  AdminToolbar,
  SearchBox,
  StatusBadge,
  type Tone,
} from "../../design-system/admin/AdminKit";
import { type BulkAction, BulkBar, useSelection } from "../../design-system/admin/Selection";
import { Button } from "../../design-system/components/Button";
import { Icon } from "../../design-system/components/Icon";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { type TreeNode, useTree } from "./api";
import "./wiki.css";

/**
 * Wiki administration (027 hubs, Support): every page with its place in the tree and its state, filtered
 * and searchable; publish, unpublish or archive in one click — or several ticked pages at once (issue 601)
 * —, open, edit or see the history; and the broken internal links to fix. Writing stays on the wiki pages
 * themselves.
 */
interface Row {
  node: TreeNode;
  path: string;
}

const TONE: Record<string, Tone> = { published: "ok", draft: "info", archived: "neutral", deleted: "bad" };

type WikiAction = "publish" | "archive" | "unpublish";

/** The one state change a page's row offers (a bulk action applies to it): draft → published → archived → draft. */
function wikiActionOf(status: string): WikiAction | null {
  if (status === "draft") return "publish";
  if (status === "published") return "archive";
  if (status === "archived") return "unpublish";
  return null;
}

const ACTION_ICON: Record<WikiAction, string> = { publish: "send", archive: "inbox", unpublish: "undo" };

async function runWikiAction(id: string, action: WikiAction) {
  await api.POST("/api/v1/wiki/pages/{page_id}/{action}", { params: { path: { page_id: id, action } } });
}

const rowKey = (r: Row) => r.node.id;

function rows(nodes: TreeNode[], parent = ""): Row[] {
  return nodes.flatMap((node) => {
    const path = parent ? `${parent} › ${node.title}` : node.title;
    return [{ node, path: parent }, ...rows(node.children, path)];
  });
}

export default function WikiAdmin() {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const tree = useTree();
  const broken = useQuery({
    queryKey: ["wiki", "broken-links"],
    retry: false,
    queryFn: async () =>
      ((await api.GET("/api/v1/admin/wiki/broken-links")).data ?? []) as Array<Record<string, string>>,
  });
  const act = useMutation({
    mutationFn: async ({ id, action }: { id: string; action: WikiAction }) => runWikiAction(id, action),
    onSuccess: () => void client.invalidateQueries({ queryKey: ["wiki"] }),
  });
  const [status, setStatus] = useState("all");
  const [query, setQuery] = useState("");
  const all = rows(tree.data ?? []);
  const count = (s: string) => all.filter((r) => r.node.status === s).length;
  const needle = query.trim().toLowerCase();
  const shown = all.filter(
    (r) =>
      (status === "all" || r.node.status === status) &&
      (!needle || r.node.title.toLowerCase().includes(needle)),
  );
  const selection = useSelection(shown, rowKey);
  const bulk = (action: WikiAction): BulkAction<Row> => ({
    key: action,
    icon: ACTION_ICON[action],
    label: t(`wiki:admin.bulk.${action}`),
    applies: (r) => wikiActionOf(r.node.status) === action,
    run: (r) => runWikiAction(r.node.id, action),
    done: (n) => t(`wiki:admin.bulk.done.${action}`, { count: n }),
  });
  const actionLabel = (action: WikiAction) =>
    action === "publish"
      ? t("wiki:publish")
      : action === "archive"
        ? t("wiki:admin.archive")
        : t("wiki:admin.toDraft");
  return (
    <AdminPage
      icon="book"
      title={t("wiki:admin.title")}
      description={t("wiki:admin.subtitle")}
      primary={
        <Link className="ds-button ds-button--primary" to="/wiki/new">
          <Icon name="plus" size={16} />
          {t("wiki:new")}
        </Link>
      }
    >
      <AdminStats
        label={t("wiki:admin.title")}
        stats={[
          {
            key: "pages",
            label: t("wiki:admin.pages"),
            value: format.number(all.length),
            icon: "book",
            tone: "info",
          },
          {
            key: "published",
            label: t("wiki:status.published"),
            value: format.number(count("published")),
            icon: "check",
            tone: "ok",
          },
          {
            key: "drafts",
            label: t("wiki:status.draft"),
            value: format.number(count("draft")),
            icon: "settings",
            tone: count("draft") ? "info" : "neutral",
          },
          {
            key: "broken",
            label: t("wiki:admin.broken"),
            value: format.number((broken.data ?? []).length),
            icon: "link",
            tone: (broken.data ?? []).length ? "warn" : "ok",
          },
        ]}
      />
      <AdminSection title={t("wiki:admin.pages")} icon="book" flush>
        <div className="config-toolbar">
          <AdminToolbar>
            <SearchBox label={t("wiki:search")} value={query} onChange={setQuery} />
          </AdminToolbar>
          <AdminTabs
            label={t("wiki:admin.pages")}
            current={status}
            onChange={setStatus}
            tabs={[
              { key: "all", label: t("wiki:admin.all"), count: all.length },
              ...(["published", "draft", "archived"] as const).map((s) => ({
                key: s,
                label: t(`wiki:status.${s}`),
                count: count(s),
              })),
            ]}
          />
        </div>
        <div className="admin-list wiki-admin__list">
          {shown.length ? (
            <BulkBar
              selection={selection}
              actions={[bulk("publish"), bulk("archive"), bulk("unpublish")]}
              hint={t("wiki:admin.bulk.none")}
              onSettled={() => client.invalidateQueries({ queryKey: ["wiki"] })}
            />
          ) : null}
          <AdminTable<Row>
            label={t("wiki:admin.pages")}
            rows={shown}
            rowKey={rowKey}
            selection={selection}
            pickLabel={(r) => t("wiki:admin.bulk.pick", { title: r.node.title })}
            dense
            empty={<p className="admin-muted admin-pad">{t("wiki:empty")}</p>}
            columns={[
              {
                key: "title",
                header: t("wiki:pageTitle"),
                primary: true,
                render: (r) => (
                  <span className="wiki-admin__name">
                    <Link to={`/wiki/${r.node.slug}`}>{r.node.title}</Link>
                    {r.path ? <span className="wiki-admin__path">{r.path}</span> : null}
                  </span>
                ),
              },
              {
                key: "status",
                header: t("wiki:admin.state"),
                meta: true,
                width: "9rem",
                render: (r) => (
                  <StatusBadge tone={TONE[r.node.status] ?? "neutral"}>
                    {t(`wiki:status.${r.node.status}`)}
                  </StatusBadge>
                ),
              },
            ]}
            actions={(r) => {
              const action = wikiActionOf(r.node.status);
              return (
                <>
                  {action ? (
                    <Button
                      variant="ghost"
                      title={actionLabel(action)}
                      onClick={() => act.mutate({ id: r.node.id, action })}
                    >
                      <Icon name={ACTION_ICON[action]} size={16} />
                      <span className="visually-hidden">
                        {actionLabel(action)}: {r.node.title}
                      </span>
                    </Button>
                  ) : null}
                  <Link
                    className="ds-button ds-button--ghost wiki-admin__history"
                    to={`/wiki/${r.node.slug}/history`}
                    title={t("wiki:history")}
                  >
                    <Icon name="clock" size={16} />
                    <span className="visually-hidden">
                      {t("wiki:history")}: {r.node.title}
                    </span>
                  </Link>
                  <Link
                    className="ds-button ds-button--ghost"
                    to={`/wiki/${r.node.slug}/edit`}
                    title={t("wiki:edit")}
                  >
                    <Icon name="settings" size={16} />
                    <span className="visually-hidden">
                      {t("wiki:edit")}: {r.node.title}
                    </span>
                  </Link>
                </>
              );
            }}
          />
        </div>
      </AdminSection>
      {(broken.data ?? []).length ? (
        <AdminSection title={t("wiki:admin.broken")} icon="link" flush>
          <ul className="admin-list">
            {(broken.data ?? []).map((link, index) => (
              <li key={`${link.page ?? index}-${link.target ?? index}`}>
                <span className="admin-list__main">
                  <strong>{link.title ?? link.page}</strong>
                  <span className="admin-muted">→ {link.target ?? link.link}</span>
                </span>
              </li>
            ))}
          </ul>
        </AdminSection>
      ) : null}
    </AdminPage>
  );
}
