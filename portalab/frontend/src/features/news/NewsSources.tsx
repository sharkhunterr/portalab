import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, type FormEvent, useState } from "react";
import { api } from "../../api/client";
import type { components } from "../../api/generated/schema";
import {
  AdminSection,
  AdminTable,
  FormActions,
  FormGrid,
  StatusBadge,
} from "../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../design-system/admin/Selection";
import { Button } from "../../design-system/components/Button";
import { CheckboxField, SelectField, TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { Dialog } from "../../design-system/components/Overlays";
import { EmptyState } from "../../design-system/components/Placeholders";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { SourceCard } from "./ExternalNews";
import { useChannels } from "./NewsChannels";
import { sourceIcon } from "./sourceKind";

/**
 * issue 299: the news sources — RSS or Atom feeds (a site's address will do: its feed is found), previewed before
 * they are added, read on their cadence; their latest items, to pin on « À la une » or hide. Issue 601: the
 * sources as cards or a compact list, where ticked sources are read now or removed together.
 */
type Source = components["schemas"]["NewsSourceOut"];
type Preview = components["schemas"]["SourcePreviewOut"];

const KEY = ["admin", "news", "sources"] as const;
const CADENCES = [15, 30, 60, 180, 360, 720, 1440];

function useSources() {
  return useQuery({
    queryKey: KEY,
    queryFn: async () => (await api.GET("/api/v1/admin/news/sources")).data?.items ?? [],
  });
}

function problem(error: unknown): string | null {
  if (!error) return null;
  const detail = (error as { detail?: unknown }).detail;
  return typeof detail === "string" ? detail : String(error);
}

function words(text: string): string[] {
  return text
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);
}

function SourceForm({ source, onDone }: { source?: Source; onDone: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const channels = useChannels();
  const [url, setUrl] = useState(source?.url ?? "");
  const [name, setName] = useState(source?.name ?? "");
  const [channel, setChannel] = useState(source?.category_id ?? "");
  const [cadence, setCadence] = useState(source?.refresh_minutes ?? 60);
  const [include, setInclude] = useState((source?.include_words ?? []).join(", "));
  const [exclude, setExclude] = useState((source?.exclude_words ?? []).join(", "));
  const [enabled, setEnabled] = useState(source?.enabled ?? true);
  const [preview, setPreview] = useState<Preview | null>(null);
  const look = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/v1/admin/news/sources/preview", { body: { url } });
      if (error || !data) throw error;
      return data;
    },
    onSuccess: (data) => {
      setPreview(data);
      setUrl(data.url);
      if (!name.trim()) setName(data.title);
    },
  });
  const save = useMutation({
    mutationFn: async () => {
      const body = {
        ...(source ? { id: source.id } : {}),
        name,
        url,
        category_id: channel || null,
        enabled,
        include_words: words(include),
        exclude_words: words(exclude),
        refresh_minutes: cadence,
      };
      const { error } = await api.PUT("/api/v1/admin/news/sources", { body });
      if (error) throw error;
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: KEY });
      void client.invalidateQueries({ queryKey: ["news", "sources"] });
      onDone();
    },
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    save.mutate();
  };
  return (
    <form className="admin-form" onSubmit={submit}>
      <div className="news-source-form__look">
        <TextField
          label={t("news:sources.url")}
          hint={t("news:sources.urlHint")}
          type="url"
          required
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button
          variant="secondary"
          type="button"
          disabled={!url || look.isPending}
          onClick={() => look.mutate()}
        >
          <Icon name="eye" size={16} />
          {t("news:sources.preview")}
        </Button>
      </div>
      {look.isError ? <p role="alert">{problem(look.error)}</p> : null}
      {preview ? (
        <div className="news-source-form__preview">
          <p className="admin-muted">
            {t("news:sources.found", { title: preview.title, count: preview.items.length })}
          </p>
          <ul>
            {preview.items.slice(0, 5).map((item) => (
              <li key={item.link}>
                <strong>{item.title}</strong>
                {item.mentions.length ? (
                  <span className="news-source-card__mentions">
                    {item.mentions.map((m) => (
                      <span key={`${m.kind}:${m.ref}`} className="feed-chip">
                        <Icon name={m.kind === "person" ? "user" : "film"} size={12} />
                        {m.label}
                      </span>
                    ))}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <FormGrid>
        <TextField
          label={t("news:sources.name")}
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <SelectField
          label={t("news:sources.channel")}
          value={channel}
          onChange={(e) => setChannel(e.target.value)}
        >
          <option value="">{t("news:sources.noChannel")}</option>
          {(channels.data ?? []).map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("news:sources.cadence")}
          value={String(cadence)}
          onChange={(e) => setCadence(Number(e.target.value))}
        >
          {CADENCES.map((minutes) => (
            <option key={minutes} value={minutes}>
              {t("news:sources.every", { minutes })}
            </option>
          ))}
        </SelectField>
        <TextField
          label={t("news:sources.include")}
          hint={t("news:sources.wordsHint")}
          value={include}
          onChange={(e) => setInclude(e.target.value)}
        />
        <TextField
          label={t("news:sources.exclude")}
          hint={t("news:sources.wordsHint")}
          value={exclude}
          onChange={(e) => setExclude(e.target.value)}
        />
      </FormGrid>
      <CheckboxField
        label={t("news:sources.enabled")}
        checked={enabled}
        onChange={(e) => setEnabled(e.target.checked)}
      />
      {save.isError ? <p role="alert">{problem(save.error)}</p> : null}
      <FormActions>
        <Button type="submit" disabled={save.isPending || !name.trim() || !url}>
          {save.isPending ? t("news:sources.reading") : t("news:sources.save")}
        </Button>
      </FormActions>
    </form>
  );
}

/** Read a source now, through its own route. */
async function refreshSource(id: string) {
  await api.POST("/api/v1/admin/news/sources/{source_id}/refresh", { params: { path: { source_id: id } } });
}

/** Remove a source, through its own route. */
async function removeSource(id: string) {
  await api.DELETE("/api/v1/admin/news/sources/{source_id}", { params: { path: { source_id: id } } });
}

function useSettle() {
  const client = useQueryClient();
  return () =>
    Promise.all([
      client.invalidateQueries({ queryKey: KEY }),
      client.invalidateQueries({ queryKey: ["news", "sources"] }),
    ]);
}

/** When the source was last read (or that it fails, or was never read). */
function ReadBadge({ source }: { source: Source }) {
  const t = useT();
  const format = useFormat();
  const when = source.last_run_at
    ? format.relative((Date.parse(source.last_run_at) - Date.now()) / 1000)
    : null;
  if (source.status === "ok")
    return <StatusBadge tone="ok">{t("news:sources.read", { when: when ?? "" })}</StatusBadge>;
  if (source.status === "error") return <StatusBadge tone="warn">{t("news:sources.failing")}</StatusBadge>;
  return <StatusBadge tone="neutral">{t("news:sources.never")}</StatusBadge>;
}

/** The source's settings, in a dialog: a labelled button (cards) or an icon (the compact list). */
function EditSource({ source, compact = false }: { source: Source; compact?: boolean }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  return (
    <Dialog
      open={editing}
      onOpenChange={setEditing}
      title={source.name}
      closeLabel={t("news:admin.close")}
      trigger={
        <Button variant="ghost" title={compact ? t("news:edit") : undefined}>
          <Icon name="settings" size={16} />
          {compact ? (
            <span className="visually-hidden">
              {t("news:edit")}: {source.name}
            </span>
          ) : (
            t("news:edit")
          )}
        </Button>
      }
    >
      <SourceForm source={source} onDone={() => setEditing(false)} />
    </Dialog>
  );
}

function SourceRow({ source }: { source: Source }) {
  const t = useT();
  const settle = useSettle();
  const [sure, setSure] = useState(false);
  const refresh = useMutation({ mutationFn: () => refreshSource(source.id), onSettled: settle });
  const remove = useMutation({ mutationFn: () => removeSource(source.id), onSettled: settle });
  return (
    <li className="news-channel" data-disabled={!source.enabled || undefined}>
      <span className="news-channel__icon" aria-hidden="true">
        <Icon name={sourceIcon(source.kind)} size={20} />
      </span>
      <span className="news-channel__text">
        <strong>{source.name}</strong>
        <span className="admin-muted">{source.url}</span>
        {source.status === "error" && source.last_error ? (
          <span className="admin-muted">{source.last_error}</span>
        ) : null}
      </span>
      <span className="news-channel__badges">
        <ReadBadge source={source} />
        <StatusBadge tone="neutral">{t("news:sources.items", { count: source.items })}</StatusBadge>
        {!source.enabled ? <StatusBadge tone="warn">{t("news:channels.disabled")}</StatusBadge> : null}
      </span>
      <span className="news-source__actions">
        <Button variant="ghost" onClick={() => refresh.mutate()} disabled={refresh.isPending}>
          <Icon name="sync" size={16} />
          {t("news:sources.now")}
        </Button>
        <EditSource source={source} />
        <Button
          variant="ghost"
          onClick={() => (sure ? remove.mutate() : setSure(true))}
          disabled={remove.isPending}
          aria-label={t("news:sources.remove", { name: source.name })}
        >
          <Icon name="trash" size={16} />
          {sure ? t("news:sources.sure") : null}
        </Button>
      </span>
    </li>
  );
}

const sourceKey = (s: Source) => s.id;

/** Issue 601: the compact list — one line per source, a box to tick on each, actions on the ticked ones. */
function SourceTable({ sources }: { sources: Source[] }) {
  const t = useT();
  const settle = useSettle();
  const selection = useSelection(sources, sourceKey);
  const refresh = useMutation({ mutationFn: (id: string) => refreshSource(id), onSettled: settle });
  const actions: BulkAction<Source>[] = [
    {
      key: "refresh",
      icon: "sync",
      label: t("news:sources.now"),
      run: (s) => refreshSource(s.id),
      done: (count) => t("news:sources.bulk.done.refresh", { count }),
    },
    {
      key: "delete",
      icon: "trash",
      label: t("news:delete"),
      run: (s) => removeSource(s.id),
      confirm: {
        title: (count) => t("news:sources.bulk.deleteTitle", { count }),
        description: t("news:sources.bulk.deleteHint"),
        action: t("news:sources.bulk.deleteConfirm"),
      },
      done: (count) => t("news:sources.bulk.done.delete", { count }),
    },
  ];
  return (
    <div className="admin-list news-sources__list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("news:sources.bulk.none")}
        onSettled={settle}
      />
      <AdminTable
        label={t("news:sources.title")}
        rows={sources}
        rowKey={sourceKey}
        selection={selection}
        pickLabel={(s) => t("news:admin.bulk.pick", { title: s.name })}
        dense
        columns={[
          {
            key: "name",
            header: t("news:sources.name"),
            primary: true,
            render: (s) => (
              <span className="news-source-table__name" data-disabled={!s.enabled || undefined}>
                <Icon name={sourceIcon(s.kind)} size={16} />
                <span className="news-source-table__text">
                  <span>{s.name}</span>
                  <span className="news-source-table__url">{s.url}</span>
                </span>
              </span>
            ),
          },
          {
            key: "read",
            header: t("news:sources.column.read"),
            meta: true,
            render: (s) => (
              <span className="news-source-table__badges">
                <ReadBadge source={s} />
                {!s.enabled ? <StatusBadge tone="warn">{t("news:channels.disabled")}</StatusBadge> : null}
              </span>
            ),
          },
          {
            key: "items",
            header: t("news:sources.column.items"),
            align: "end",
            phone: "hide", // a phone's line keeps the name and whether it is read
            render: (s) => (
              <span className="news-source-table__items">{t("news:sources.items", { count: s.items })}</span>
            ),
          },
        ]}
        actions={(s) => (
          <>
            <Button
              variant="ghost"
              title={t("news:sources.now")}
              disabled={refresh.isPending && refresh.variables === s.id}
              onClick={() => refresh.mutate(s.id)}
            >
              <Icon name="sync" size={16} />
              <span className="visually-hidden">
                {t("news:sources.now")}: {s.name}
              </span>
            </Button>
            <EditSource source={s} compact />
          </>
        )}
      />
    </div>
  );
}

/** The latest items of every source, the hidden ones too: pin one on « À la une », hide one, or bring it back. */
function LatestItems() {
  const t = useT();
  const client = useQueryClient();
  const items = useQuery({
    queryKey: [...KEY, "items"],
    queryFn: async () =>
      (await api.GET("/api/v1/admin/news/sources/items", { params: { query: { limit: 30 } } })).data?.items ??
      [],
  });
  const mark = useMutation({
    mutationFn: async ({ id, pinned, hidden }: { id: string; pinned?: boolean; hidden?: boolean }) => {
      await api.PUT("/api/v1/admin/news/sources/items/{item_id}", {
        params: { path: { item_id: id } },
        body: { pinned: pinned ?? null, hidden: hidden ?? null },
      });
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: [...KEY, "items"] });
      void client.invalidateQueries({ queryKey: ["news", "sources"] });
    },
  });
  if (!items.data?.length) return null;
  return (
    <AdminSection
      title={t("news:sources.latest")}
      description={t("news:sources.latestHint")}
      icon="newspaper"
    >
      <ul className="news-external__list">
        {items.data.map((item) => (
          <SourceCard
            key={item.id}
            item={item}
            actions={
              <>
                <Button variant="ghost" onClick={() => mark.mutate({ id: item.id, pinned: !item.pinned })}>
                  <Icon name="pin" size={16} />
                  {item.pinned ? t("news:sources.unpin") : t("news:sources.pin")}
                </Button>
                <Button variant="ghost" onClick={() => mark.mutate({ id: item.id, hidden: !item.hidden })}>
                  <Icon name={item.hidden ? "eye" : "hide"} size={16} />
                  {item.hidden ? t("news:sources.show") : t("news:sources.hide")}
                </Button>
              </>
            }
          />
        ))}
      </ul>
    </AdminSection>
  );
}

export function SourcesPanel() {
  const t = useT();
  const client = useQueryClient();
  const sources = useSources();
  const [layout, setLayout] = useLayoutPreference("news.sources");
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const importing = useMutation({
    mutationFn: async (opml: string) => {
      const { data, error } = await api.POST("/api/v1/admin/news/sources/opml", { body: { opml } });
      if (error || !data) throw error;
      return data;
    },
    onSuccess: (data) => setNote(t("news:mine.imported", { added: data.added, skipped: data.skipped })),
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) importing.mutate(await file.text());
  };
  return (
    <>
      <AdminSection
        title={t("news:sources.title")}
        description={t("news:sources.hint")}
        icon="rss"
        actions={
          <>
            <a
              className="ds-button ds-button--ghost"
              href="/api/v1/admin/news/sources/opml"
              download="portalab-sources.opml"
            >
              <Icon name="download" size={16} />
              {t("news:sources.opmlExport")}
            </a>
            <label className="ds-button ds-button--ghost news-opml">
              <Icon name="upload" size={16} />
              {t("news:sources.opmlImport")}
              <input
                type="file"
                accept=".opml,.xml,text/xml,text/x-opml"
                className="visually-hidden"
                onChange={pick}
              />
            </label>
            <Dialog
              open={adding}
              onOpenChange={setAdding}
              title={t("news:sources.new")}
              closeLabel={t("news:admin.close")}
              trigger={
                <Button>
                  <Icon name="plus" size={16} />
                  {t("news:sources.new")}
                </Button>
              }
            >
              <SourceForm onDone={() => setAdding(false)} />
            </Dialog>
          </>
        }
      >
        {note ? <p role="status">{note}</p> : null}
        {importing.isError ? <p role="alert">{problem(importing.error)}</p> : null}
        {sources.data?.length === 0 ? (
          <EmptyState
            icon="rss"
            title={t("news:sources.empty")}
            action={{ label: t("news:sources.new"), onSelect: () => setAdding(true) }}
          />
        ) : null}
        {sources.data?.length ? (
          <div className="news-sources__tools">
            <p className="admin-muted">{t("news:sources.count", { count: sources.data.length })}</p>
            <LayoutSwitch value={layout} onChange={setLayout} />
          </div>
        ) : null}
        {sources.data?.length && layout === "list" ? <SourceTable sources={sources.data} /> : null}
        {sources.data?.length && layout === "cards" ? (
          <ul className="news-channels">
            {sources.data.map((source) => (
              <SourceRow key={source.id} source={source} />
            ))}
          </ul>
        ) : null}
      </AdminSection>
      <SuggestionsPanel />
      <LatestItems />
    </>
  );
}

interface Suggested {
  name: string;
  url: string;
}

const SUGGESTIONS = "news.feeds.suggestions";
const SUGGESTIONS_KEY = ["admin", "config", SUGGESTIONS] as const;

/**
 * Issue 349: the sources suggested to the members in « Mon fil » (the setting ``news.feeds.suggestions``) — each
 * read once when added, so that its address is the feed's own and its name the feed's title unless one is given.
 */
function SuggestionsPanel() {
  const t = useT();
  const client = useQueryClient();
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const listed = useQuery({
    queryKey: SUGGESTIONS_KEY,
    queryFn: async () => {
      const all = (
        (await api.GET("/api/v1/admin/config")).data as unknown as {
          settings: { key: string; value: unknown }[];
        }
      ).settings;
      return (all.find((s) => s.key === SUGGESTIONS)?.value ?? []) as Suggested[];
    },
  });
  const current = listed.data ?? [];
  const store = async (next: Suggested[]) => {
    await api.PUT("/api/v1/admin/config", {
      body: {
        changes: [{ key: SUGGESTIONS, value: next, scope: "global", scope_ref: "", unset: false }],
        reason: "",
      } as never,
    });
  };
  const settle = () => void client.invalidateQueries({ queryKey: SUGGESTIONS_KEY });
  const add = useMutation({
    mutationFn: async () => {
      const { data, error } = await api.POST("/api/v1/admin/news/sources/preview", { body: { url } });
      if (error || !data) throw error;
      const entry = { name: (name.trim() || data.title || data.url).slice(0, 120), url: data.url };
      await store([...current.filter((s) => s.url !== entry.url), entry]);
    },
    onSuccess: () => {
      setUrl("");
      setName("");
    },
    onSettled: settle,
  });
  const remove = useMutation({
    mutationFn: (gone: string) => store(current.filter((s) => s.url !== gone)),
    onSettled: settle,
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) add.mutate();
  };
  return (
    <AdminSection
      title={t("news:suggestions.title")}
      description={t("news:suggestions.hint")}
      icon="sparkles"
    >
      <form className="admin-form" onSubmit={submit}>
        <FormGrid>
          <TextField
            label={t("news:sources.url")}
            hint={t("news:sources.urlHint")}
            type="url"
            required
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <TextField
            label={t("news:sources.name")}
            hint={t("news:suggestions.nameHint")}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </FormGrid>
        <FormActions>
          <Button type="submit" disabled={!url.trim() || add.isPending}>
            <Icon name="plus" size={16} />
            {add.isPending ? t("news:sources.reading") : t("news:suggestions.add")}
          </Button>
        </FormActions>
      </form>
      {add.isError ? <p role="alert">{problem(add.error)}</p> : null}
      {remove.isError ? <p role="alert">{problem(remove.error)}</p> : null}
      {listed.isSuccess && !current.length ? (
        <p className="admin-muted">{t("news:suggestions.empty")}</p>
      ) : null}
      <ul className="news-channels">
        {current.map((source) => (
          <li key={source.url} className="news-channel">
            <span className="news-channel__icon" aria-hidden="true">
              <Icon
                name={sourceIcon(/youtube\.com|youtu\.be/.test(source.url) ? "youtube" : "rss")}
                size={20}
              />
            </span>
            <span className="news-channel__text">
              <strong>{source.name}</strong>
              <span className="admin-muted">{source.url}</span>
            </span>
            <Button
              variant="ghost"
              aria-label={t("news:sources.remove", { name: source.name })}
              disabled={remove.isPending}
              onClick={() => remove.mutate(source.url)}
            >
              <Icon name="trash" size={16} />
            </Button>
          </li>
        ))}
      </ul>
    </AdminSection>
  );
}
