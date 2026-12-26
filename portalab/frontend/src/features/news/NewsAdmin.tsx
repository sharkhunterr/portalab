import * as PopoverPrimitive from "@radix-ui/react-popover";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { AdminPage, AdminTable, AdminTabs } from "../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../design-system/admin/Selection";
import { Avatar } from "../../design-system/components/Avatar";
import { Button } from "../../design-system/components/Button";
import { Card } from "../../design-system/components/Content";
import { CheckboxField, SelectField, TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { Dialog, DialogActions, Popover } from "../../design-system/components/Overlays";
import { EmptyState } from "../../design-system/components/Placeholders";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { Switch } from "../account/SettingsKit";
import { MarkdownEditor } from "../content/MarkdownEditor";
import {
  type BulkActionKey,
  bulkApplies,
  EDITORIAL_KEY,
  type NewsEditor,
  runNewsAction,
  useEditorial,
  useNewsActions,
  useReaders,
} from "./api";
import { Cover } from "./cover";
import { ChannelsPanel, useChannels } from "./NewsChannels";
import { SourcesPanel } from "./NewsSources";
import "./news.css";
import { useInApp } from "../mediacenter/app/links";

/**
 * Editorial back office (spec 011 T020, 027 T095): "New article" is the primary action; the editor opens
 * as a card above the list (live sanitized preview), articles are filtered by status with counts, and each
 * article is a row with its status in text, its dates and its actions (edit, publish now or at a time,
 * feature, archive/restore). The server enforces every permission.
 */
const STATUSES = ["draft", "scheduled", "published", "archived"] as const;

function documentLanguage(): string {
  return (typeof document !== "undefined" && document.documentElement.lang.split("-")[0]) || "en";
}

type Outcome = "draft" | "publish" | "schedule";

/**
 * #48: « Validate » asks what to do with it — keep it as a draft, publish it now, or publish it at a time
 * (an already published article is simply saved).
 */
function ValidateMenu({
  published,
  busy,
  onChoose,
}: {
  published: boolean;
  busy: boolean;
  onChoose: (outcome: Outcome, at?: string) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [when, setWhen] = useState("");
  if (published)
    return (
      <Button type="submit" disabled={busy}>
        <Icon name="check" size={16} />
        {t("news:admin.saveChanges")}
      </Button>
    );
  const choose = (outcome: Outcome, at?: string) => {
    setOpen(false);
    setScheduling(false);
    onChoose(outcome, at);
  };
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <Button
          disabled={busy}
          onClick={(event) => {
            const form = (event.currentTarget as HTMLButtonElement).form;
            if (form && !form.reportValidity()) event.preventDefault();
          }}
        >
          <Icon name="check" size={16} />
          {t("news:admin.validate")}
          <Icon name="chevron-down" size={16} />
        </Button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content className="ds-popover news-validate" align="end" sideOffset={6}>
          <p className="news-validate__title">{t("news:admin.validateTitle")}</p>
          <button type="button" className="news-validate__option" onClick={() => choose("draft")}>
            <Icon name="feather" size={18} />
            <span>
              <strong>{t("news:admin.asDraft")}</strong>
              <span>{t("news:admin.asDraftHint")}</span>
            </span>
          </button>
          <button type="button" className="news-validate__option" onClick={() => choose("publish")}>
            <Icon name="rocket" size={18} />
            <span>
              <strong>{t("news:admin.publishNow")}</strong>
              <span>{t("news:admin.publishNowHint")}</span>
            </span>
          </button>
          <button
            type="button"
            className="news-validate__option"
            aria-expanded={scheduling}
            onClick={() => setScheduling(!scheduling)}
          >
            <Icon name="calendar" size={18} />
            <span>
              <strong>{t("news:admin.scheduleIt")}</strong>
              <span>{t("news:admin.scheduleItHint")}</span>
            </span>
          </button>
          {scheduling ? (
            <div className="news-validate__when">
              <TextField
                label={t("news:publishAt")}
                type="datetime-local"
                value={when}
                onChange={(e) => setWhen(e.target.value)}
              />
              <Button disabled={!when} onClick={() => choose("schedule", new Date(when).toISOString())}>
                {t("news:schedule")}
              </Button>
            </div>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}

function Editor({ article, onDone }: { article: NewsEditor | null; onDone: () => void }) {
  const t = useT();
  const { save, publish, schedule, feature } = useNewsActions();
  const [title, setTitle] = useState(article?.title ?? "");
  const [summary, setSummary] = useState(article?.summary ?? "");
  const [body, setBody] = useState(article?.body_md ?? "");
  const [notify, setNotify] = useState(article?.notify_on_publish ?? false);
  const channels = useChannels();
  const [category, setCategory] = useState(article?.category_id ?? "");
  const [email, setEmail] = useState(article?.email_on_publish ?? false);
  const [featured, setFeatured] = useState(Boolean(article?.featured_from));
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const chosen = (channels.data ?? []).find((c) => c.id === category);
  const published = article?.status === "published";
  const run = async (outcome: Outcome, at?: string) => {
    setBusy(true);
    setFailed(false);
    try {
      const saved = await save.mutateAsync({
        ...(article ? { id: article.id } : {}),
        body: {
          title,
          summary,
          body_md: body,
          notify_on_publish: notify,
          category_id: category || null,
          email_on_publish: Boolean(chosen?.newsletter) && email,
          language: documentLanguage(),
          ...(article ? { base_version: article.version } : {}),
        },
      });
      const id = saved?.id ?? article?.id;
      if (id && featured !== Boolean(article?.featured_from)) await feature.mutateAsync({ id, on: featured });
      if (id && outcome === "publish") await publish.mutateAsync(id);
      if (id && outcome === "schedule" && at) await schedule.mutateAsync({ id, at });
      onDone();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void run("draft");
  };
  return (
    <Card
      className="news-editor-card"
      title={article ? t("news:admin.editTitle", { title: article.title }) : t("news:admin.editorTitle")}
      icon="newspaper"
      actions={
        <Button variant="ghost" size="icon" aria-label={t("news:admin.close")} onClick={onDone}>
          <Icon name="close" size={18} />
        </Button>
      }
    >
      <form onSubmit={submit} className="news-editor">
        <TextField
          label={t("news:field.title")}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <TextField
          label={t("news:field.summary")}
          value={summary}
          onChange={(e) => setSummary(e.target.value)}
        />
        <MarkdownEditor
          label={t("news:field.body")}
          value={body}
          onChange={setBody}
          ownerRef={article ? `portalab://news/${article.id}` : undefined}
        />
        <div className="news-editor__options">
          <SelectField
            label={t("news:field.channel")}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">{t("news:field.noChannel")}</option>
            {(channels.data ?? [])
              .filter((c) => c.enabled)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                  {c.newsletter ? ` · ${t("news:channels.byEmail")}` : ""}
                </option>
              ))}
          </SelectField>
          <div className="news-editor__switches">
            <Switch
              label={t("news:field.featured")}
              checked={featured}
              onChange={(e) => setFeatured(e.target.checked)}
            />
            <Switch
              label={t("news:field.notify")}
              checked={notify}
              onChange={(e) => setNotify(e.target.checked)}
            />
            <Switch
              label={t("news:field.email")}
              checked={Boolean(chosen?.newsletter) && email}
              disabled={!chosen?.newsletter || Boolean(article?.emailed_at)}
              onChange={(e) => setEmail(e.target.checked)}
            />
            <p className="settings-muted">
              {article?.emailed_at
                ? t("news:field.emailed")
                : chosen?.newsletter
                  ? t("news:field.emailHint", { channel: chosen.name })
                  : t("news:field.emailNeedsChannel")}
            </p>
          </div>
        </div>
        <div className="news-admin__actions news-editor__submit">
          <Button variant="ghost" onClick={onDone}>
            {t("news:admin.close")}
          </Button>
          <ValidateMenu published={published} busy={busy} onChoose={(outcome, at) => void run(outcome, at)} />
        </div>
        {failed ? <p role="alert">{t("news:saveFailed")}</p> : null}
      </form>
    </Card>
  );
}

function ScheduleButton({ article }: { article: NewsEditor }) {
  const t = useT();
  const { schedule } = useNewsActions();
  const [when, setWhen] = useState("");
  return (
    <Popover
      label={t("news:admin.scheduleTitle")}
      trigger={
        <Button variant="ghost">
          <Icon name="calendar" size={16} />
          {t("news:schedule")}
          <span className="visually-hidden">: {article.title}</span>
        </Button>
      }
    >
      <div className="news-admin__schedule">
        <TextField
          label={t("news:publishAt")}
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
        <Button
          disabled={!when || schedule.isPending}
          onClick={() => schedule.mutate({ id: article.id, at: new Date(when).toISOString() })}
        >
          {t("news:schedule")}
        </Button>
      </div>
    </Popover>
  );
}

/** #48: who read the article (and when), and who has not yet. */
function ReadersButton({ article }: { article: NewsEditor }) {
  const t = useT();
  const format = useFormat();
  const [open, setOpen] = useState(false);
  const readers = useReaders(article.id, open);
  const data = readers.data;
  return (
    <Dialog
      open={open}
      onOpenChange={setOpen}
      title={t("news:readers.title", { title: article.title })}
      closeLabel={t("news:readers.close")}
      trigger={
        <Button variant="ghost" title={t("news:readers.open")}>
          <Icon name="eye" size={16} />
          {t("news:readers.count", { count: article.reads ?? 0 })}
          <span className="visually-hidden">: {article.title}</span>
        </Button>
      }
    >
      {readers.isPending ? <FunctionalState state="loading" /> : null}
      {data ? (
        <div className="news-readers">
          <p className="news-readers__summary">
            <strong>{t("news:readers.ratio", { read: data.read.length, total: data.members })}</strong>
            <span className="news-readers__bar" aria-hidden="true">
              <span style={{ width: `${data.members ? (100 * data.read.length) / data.members : 0}%` }} />
            </span>
          </p>
          <section aria-labelledby="readers-read">
            <h3 id="readers-read">{t("news:readers.read", { count: data.read.length })}</h3>
            <ul>
              {data.read.map((r) => (
                <li key={r.user_id}>
                  <Avatar
                    name={r.name ?? "?"}
                    userId={r.user_id}
                    src={`/api/v1/users/${r.user_id}/avatar`}
                    size="sm"
                    decorative
                  />
                  <span className="news-readers__name">{r.name ?? t("news:readers.someone")}</span>
                  {r.read_at ? <time dateTime={r.read_at}>{format.dateTime(r.read_at)}</time> : null}
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="readers-unread">
            <h3 id="readers-unread">{t("news:readers.unread", { count: data.unread.length })}</h3>
            <ul>
              {data.unread.map((r) => (
                <li key={r.user_id} data-unread="true">
                  <Avatar
                    name={r.name ?? "?"}
                    userId={r.user_id}
                    src={`/api/v1/users/${r.user_id}/avatar`}
                    size="sm"
                    decorative
                  />
                  <span className="news-readers__name">{r.name ?? t("news:readers.someone")}</span>
                </li>
              ))}
            </ul>
          </section>
        </div>
      ) : null}
    </Dialog>
  );
}

/** Issue 597: delete an article — confirmed here; a published one is archived first, by the same click. */
function DeleteButton({ article }: { article: NewsEditor }) {
  const t = useT();
  const { remove } = useNewsActions();
  const [open, setOpen] = useState(false);
  const [withLetter, setWithLetter] = useState(false);
  const why =
    article.status === "published"
      ? "news:admin.delete.published"
      : article.status === "archived"
        ? "news:admin.delete.archived"
        : "news:admin.delete.draft";
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) {
          remove.reset();
          setWithLetter(false);
        }
      }}
      trigger={
        <Button variant="ghost">
          <Icon name="trash" size={16} />
          {t("news:delete")}
          <span className="visually-hidden">: {article.title}</span>
        </Button>
      }
      title={t("news:admin.delete.title", { title: article.title })}
      description={t(why)}
      closeLabel={t("core:cancel")}
    >
      {article.edition_id ? (
        <CheckboxField
          label={t("news:admin.delete.withLetter")}
          hint={t("news:admin.delete.withLetterHint")}
          checked={withLetter}
          onChange={(event) => setWithLetter(event.target.checked)}
        />
      ) : null}
      {remove.isError ? (
        <p role="alert" className="ds-field__error">
          {t("news:admin.delete.failed")}
        </p>
      ) : null}
      <DialogActions>
        <Button
          variant="danger"
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(
              { id: article.id, status: article.status, withLetter },
              { onSuccess: () => setOpen(false) },
            )
          }
        >
          {t("news:admin.delete.confirm")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ArticleBadges({ article }: { article: NewsEditor }) {
  const t = useT();
  return (
    <>
      {article.edition_id ? (
        <span className="ds-badge" title={t("news:admin.letterHint")}>
          <Icon name="newspaper" size={12} />
          {t("news:admin.letter")}
        </span>
      ) : null}
      {article.emailed_at ? (
        <span className="ds-badge" title={t("news:field.emailed")}>
          <Icon name="mail" size={12} />
          {t("news:admin.emailed")}
        </span>
      ) : null}
      {article.featured_from ? (
        <span className="ds-badge news-admin__featured">
          <Icon name="star" size={12} />
          {t("news:isFeatured")}
        </span>
      ) : null}
    </>
  );
}

function useDates(article: NewsEditor): string[] {
  const t = useT();
  const format = useFormat();
  return [
    article.published_at ? format.dateTime(article.published_at) : null,
    article.publish_at ? t("news:scheduledFor", { when: format.dateTime(article.publish_at) }) : null,
  ].filter((d): d is string => Boolean(d));
}

function ArticleRow({ article, onEdit }: { article: NewsEditor; onEdit: () => void }) {
  const t = useT();
  const dates = useDates(article);
  return (
    <li className="news-admin__row" data-status={article.status}>
      <Cover seed={article.category_id ?? article.slug} />
      <div className="news-admin__main">
        <span className="news-admin__title">
          <strong>{article.title}</strong>
          <ArticleBadges article={article} />
        </span>
        <span className="news-meta">
          <span className="ds-badge news-admin__status">{t(`news:status.${article.status}`)}</span>
          {dates.length ? ` ${dates.join(" · ")}` : null}
        </span>
      </div>
      <div className="news-admin__actions">
        <ArticleActions article={article} onEdit={onEdit} />
      </div>
    </li>
  );
}

function ArticleActions({ article, onEdit }: { article: NewsEditor; onEdit: () => void }) {
  const t = useT();
  const { publish, lifecycle, feature } = useNewsActions();
  const featured = Boolean(article.featured_from);
  return (
    <>
      <Button variant="secondary" onClick={onEdit}>
        <Icon name="settings" size={16} />
        {t("news:edit")}
        <span className="visually-hidden">: {article.title}</span>
      </Button>
      {article.status === "draft" || article.status === "scheduled" ? (
        <>
          <Button onClick={() => publish.mutate(article.id)}>{t("news:publish")}</Button>
          <ScheduleButton article={article} />
          <Button variant="ghost" onClick={() => feature.mutate({ id: article.id, on: !featured })}>
            <Icon name="star" size={16} />
            {featured ? t("news:unfeature") : t("news:feature")}
          </Button>
        </>
      ) : null}
      {article.status === "published" ? (
        <>
          <ReadersButton article={article} />
          <Link className="ds-button ds-button--ghost" to={`/news/${article.slug}`}>
            {t("news:admin.view")}
            <span className="visually-hidden">: {article.title}</span>
          </Link>
          <Button variant="ghost" onClick={() => feature.mutate({ id: article.id, on: !featured })}>
            <Icon name="star" size={16} />
            {featured ? t("news:unfeature") : t("news:feature")}
          </Button>
          <Button variant="ghost" onClick={() => lifecycle.mutate({ id: article.id, action: "archive" })}>
            {t("news:archive")}
          </Button>
        </>
      ) : null}
      {article.status === "archived" ? (
        <Button variant="ghost" onClick={() => lifecycle.mutate({ id: article.id, action: "restore" })}>
          {t("news:restore")}
        </Button>
      ) : null}
      <DeleteButton article={article} />
    </>
  );
}

/** Issue 600/601: the compact list — one line per article, a box to tick on each, actions on the ticked ones. */
function ArticleTable({ articles, onEdit }: { articles: NewsEditor[]; onEdit: (a: NewsEditor) => void }) {
  const t = useT();
  const client = useQueryClient();
  const selection = useSelection(articles, articleKey);
  const action = (key: BulkActionKey, icon: string): BulkAction<NewsEditor> => ({
    key,
    icon,
    label: t(`news:admin.bulk.${key}`),
    applies: (a) => bulkApplies(key, a),
    run: (a) => runNewsAction(key, a),
    done: (count) => t(`news:admin.bulk.done.${key}`, { count }),
  });
  const actions: BulkAction<NewsEditor>[] = [
    action("publish", "send"),
    action("feature", "star"),
    action("unfeature", "star"),
    action("archive", "inbox"),
    action("restore", "undo"),
    {
      ...action("delete", "trash"),
      label: t("news:delete"),
      confirm: {
        title: (count) => t("news:admin.bulk.deleteTitle", { count }),
        description: t("news:admin.bulk.deleteHint"),
        action: t("news:admin.delete.confirm"),
        // issue 605: a newsletter's article — its letter deleted too, when asked
        option: {
          label: t("news:admin.bulk.withLetter"),
          hint: t("news:admin.delete.withLetterHint"),
          shown: (rows) => rows.some((a) => Boolean(a.edition_id)),
        },
      },
      run: (a, _reason, withLetter) => runNewsAction("delete", a, withLetter),
    },
  ];
  return (
    <div className="admin-list">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("news:admin.bulk.none")}
        onSettled={() => client.invalidateQueries({ queryKey: EDITORIAL_KEY })}
      />
      <AdminTable
        label={t("news:admin.title")}
        rows={articles}
        rowKey={articleKey}
        selection={selection}
        pickLabel={(a) => t("news:admin.bulk.pick", { title: a.title })}
        dense
        columns={[
          {
            key: "title",
            header: t("news:admin.column.title"),
            primary: true,
            render: (a) => (
              <span className="news-table__title">
                <span>{a.title}</span>
                {a.featured_from ? <Icon name="star" size={14} label={t("news:isFeatured")} /> : null}
                {a.emailed_at ? <Icon name="mail" size={14} label={t("news:admin.emailed")} /> : null}
                {a.edition_id ? <Icon name="newspaper" size={14} label={t("news:admin.letter")} /> : null}
              </span>
            ),
          },
          {
            key: "status",
            header: t("news:admin.column.status"),
            meta: true,
            render: (a) => (
              <span className="ds-badge news-admin__status" data-status={a.status}>
                {t(`news:status.${a.status}`)}
              </span>
            ),
          },
          {
            key: "date",
            header: t("news:admin.column.date"),
            meta: true,
            render: (a) => <ShortDate article={a} />,
          },
          {
            key: "reads",
            header: t("news:admin.column.reads"),
            align: "end",
            phone: "hide",
            render: (a) => (a.status === "published" || a.status === "archived" ? (a.reads ?? 0) : "—"),
          },
        ]}
        actions={(a) => (
          <>
            {a.status === "published" ? (
              <Link className="ds-button ds-button--ghost" to={`/news/${a.slug}`}>
                <Icon name="external" size={16} />
                <span className="visually-hidden">
                  {t("news:admin.view")}: {a.title}
                </span>
              </Link>
            ) : null}
            <Button variant="ghost" onClick={() => onEdit(a)}>
              <Icon name="settings" size={16} />
              <span className="visually-hidden">
                {t("news:edit")}: {a.title}
              </span>
            </Button>
          </>
        )}
      />
    </div>
  );
}

const articleKey = (a: NewsEditor) => a.id;

/** The compact list's date: the day only (the time in its tooltip); a scheduled one says so. */
function ShortDate({ article }: { article: NewsEditor }) {
  const t = useT();
  const format = useFormat();
  const when = article.published_at ?? article.publish_at;
  if (!when) return null;
  const day = format.date(when, "medium");
  return (
    <time className="news-table__date" dateTime={when} title={format.dateTime(when)}>
      {article.published_at ? day : t("news:scheduledFor", { when: day })}
    </time>
  );
}

// the newsletters moved to « Newsletters & e-mail » (admin reorganisation, trial)
const TABS = ["articles", "channels", "sources"] as const; // issue 299: news from elsewhere

export function NewsAdmin() {
  const inApp = useInApp(); // issue 640: inside the phone app, its screen
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? params.get("tab") : "articles";
  const editorial = useEditorial();
  const [editing, setEditing] = useState<NewsEditor | "new" | null>(null);
  const [status, setStatus] = useState<string>("");
  const [layout, setLayout] = useLayoutPreference("news.admin");
  const articles = editorial.data ?? [];
  // issue 671: « /admin/news?edit=<id> » (or « new ») opens the editor, from the administrators' dashboard
  const asked = params.get("edit");
  const opened = editing ?? (asked === "new" ? "new" : (articles.find((a) => a.id === asked) ?? null));
  const shown = articles.filter((a) => !status || a.status === status);
  const count = (s: string) => articles.filter((a) => a.status === s).length;
  if (params.get("tab") === "newsletters") return <Navigate to={inApp("/admin/newsletters")} replace />;
  return (
    <AdminPage
      icon="newspaper"
      title={t("news:admin.title")}
      description={t("news:admin.subtitle")}
      primary={
        tab === "articles" ? (
          <Button onClick={() => setEditing("new")}>
            <Icon name="plus" size={16} />
            {t("news:admin.new")}
          </Button>
        ) : undefined
      }
      tabs={
        <AdminTabs
          label={t("news:admin.title")}
          current={tab ?? "articles"}
          onChange={(next) => setParams(next === "articles" ? {} : { tab: next }, { replace: true })}
          tabs={TABS.map((key) => ({ key, label: t(`news:admin.tabs.${key}`) }))}
        />
      }
    >
      {tab === "channels" ? <ChannelsPanel /> : null}
      {tab === "sources" ? <SourcesPanel /> : null}
      {tab === "articles" ? (
        <>
          {opened ? (
            <Editor
              key={opened === "new" ? "new" : opened.id}
              article={opened === "new" ? null : opened}
              onDone={() => {
                setEditing(null);
                if (asked) setParams({}, { replace: true });
              }}
            />
          ) : null}
          {editorial.isPending ? <FunctionalState state="loading" /> : null}
          {editorial.isError ? <FunctionalState state="unauthorized" /> : null}
          {editorial.data ? (
            <fieldset className="ds-subnav" aria-label={t("news:admin.title")}>
              <button type="button" aria-pressed={!status} onClick={() => setStatus("")}>
                {t("news:admin.filter.all")} · {articles.length}
              </button>
              {STATUSES.map((s) => (
                <button key={s} type="button" aria-pressed={status === s} onClick={() => setStatus(s)}>
                  {t(`news:status.${s}`)} · {count(s)}
                </button>
              ))}
            </fieldset>
          ) : null}
          {editorial.data ? <LayoutSwitch value={layout} onChange={setLayout} /> : null}
          {editorial.data && shown.length === 0 ? (
            <EmptyState
              icon="newspaper"
              title={t("news:admin.empty")}
              action={{ label: t("news:admin.new"), onSelect: () => setEditing("new") }}
            />
          ) : null}
          {shown.length && layout === "list" ? (
            <ArticleTable articles={shown} onEdit={(a) => setEditing(a)} />
          ) : null}
          {shown.length && layout === "cards" ? (
            <ul className="news-admin__list">
              {shown.map((a) => (
                <ArticleRow key={a.id} article={a} onEdit={() => setEditing(a)} />
              ))}
            </ul>
          ) : null}
        </>
      ) : null}
    </AdminPage>
  );
}

export default NewsAdmin;
