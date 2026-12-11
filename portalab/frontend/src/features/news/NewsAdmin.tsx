import * as PopoverPrimitive from "@radix-ui/react-popover";
import { type FormEvent, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router";
import { AdminPage, AdminTabs } from "../../design-system/admin/AdminKit";
import { Avatar } from "../../design-system/components/Avatar";
import { Button } from "../../design-system/components/Button";
import { Card } from "../../design-system/components/Content";
import { SelectField, TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { Dialog, DialogActions, Popover } from "../../design-system/components/Overlays";
import { EmptyState } from "../../design-system/components/Placeholders";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { Switch } from "../account/SettingsKit";
import { MarkdownEditor } from "../content/MarkdownEditor";
import {
  BULK_ACTIONS,
  type BulkAction,
  bulkApplies,
  type NewsEditor,
  useBulkNews,
  useEditorial,
  useNewsActions,
  useReaders,
} from "./api";
import { Cover } from "./cover";
import { ChannelsPanel, useChannels } from "./NewsChannels";
import { SourcesPanel } from "./NewsSources";
import "./news.css";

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
        if (!next) remove.reset();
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
            remove.mutate({ id: article.id, status: article.status }, { onSuccess: () => setOpen(false) })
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

const LAYOUTS = ["cards", "list"] as const;
type Layout = (typeof LAYOUTS)[number];
const LAYOUT_KEY = "portalab.news.admin.layout";

/** Issue 597: the articles as cards (the cover, the actions beside) or as a compact list — kept per browser. */
function useLayout(): [Layout, (next: Layout) => void] {
  const [layout, setLayout] = useState<Layout>(() => {
    try {
      return window.localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "cards";
    } catch {
      return "cards";
    }
  });
  const choose = (next: Layout) => {
    setLayout(next);
    try {
      window.localStorage.setItem(LAYOUT_KEY, next);
    } catch {
      // private browsing: the choice lasts the visit
    }
  };
  return [layout, choose];
}

/** Issue 600: the compact list — one line per article, a box to tick on each, and actions on the ticked ones. */
function ArticleTable({ articles, onEdit }: { articles: NewsEditor[]; onEdit: (a: NewsEditor) => void }) {
  const t = useT();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const chosen = articles.filter((a) => ticked.has(a.id)); // a filter change keeps only what is still shown
  const all = chosen.length === articles.length;
  const toggle = (id: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  return (
    <div className="news-admin__table">
      <BulkBar chosen={chosen} onDone={(left) => setTicked(new Set(left))} />
      <div className="admin-table-wrap">
        <table className="admin-table news-table" aria-label={t("news:admin.title")}>
          <thead>
            <tr>
              <th scope="col" className="news-table__pick">
                <input
                  type="checkbox"
                  aria-label={t("news:admin.bulk.all")}
                  checked={all}
                  ref={(box) => {
                    if (box) box.indeterminate = chosen.length > 0 && !all;
                  }}
                  onChange={(event) =>
                    setTicked(event.target.checked ? new Set(articles.map((a) => a.id)) : new Set())
                  }
                />
              </th>
              <th scope="col">{t("news:admin.column.title")}</th>
              <th scope="col">{t("news:admin.column.status")}</th>
              <th scope="col">{t("news:admin.column.date")}</th>
              <th scope="col" data-align="end">
                {t("news:admin.column.reads")}
              </th>
              <th scope="col" data-align="end">
                <span className="visually-hidden">{t("news:admin.column.actions")}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {articles.map((a) => (
              <tr key={a.id} data-status={a.status} data-ticked={ticked.has(a.id) || undefined}>
                <td className="news-table__pick">
                  <input
                    type="checkbox"
                    aria-label={t("news:admin.bulk.pick", { title: a.title })}
                    checked={ticked.has(a.id)}
                    onChange={(event) => toggle(a.id, event.target.checked)}
                  />
                </td>
                <td data-primary="" data-label={t("news:admin.column.title")}>
                  <span className="news-table__title">
                    <span>{a.title}</span>
                    {a.featured_from ? <Icon name="star" size={14} label={t("news:isFeatured")} /> : null}
                    {a.emailed_at ? <Icon name="mail" size={14} label={t("news:admin.emailed")} /> : null}
                  </span>
                </td>
                <td data-label={t("news:admin.column.status")}>
                  <span className="ds-badge news-admin__status">{t(`news:status.${a.status}`)}</span>
                </td>
                <td data-label={t("news:admin.column.date")}>
                  <ShortDate article={a} />
                </td>
                <td data-label={t("news:admin.column.reads")} data-align="end">
                  {a.status === "published" || a.status === "archived" ? (a.reads ?? 0) : "—"}
                </td>
                <td data-align="end" className="admin-table__actions">
                  <Button variant="ghost" onClick={() => onEdit(a)}>
                    <Icon name="settings" size={16} />
                    <span className="visually-hidden">
                      {t("news:edit")}: {a.title}
                    </span>
                  </Button>
                  {a.status === "published" ? (
                    <Link className="ds-button ds-button--ghost" to={`/news/${a.slug}`}>
                      <Icon name="external" size={16} />
                      <span className="visually-hidden">
                        {t("news:admin.view")}: {a.title}
                      </span>
                    </Link>
                  ) : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

const BULK_ICONS: Record<BulkAction, string> = {
  publish: "send",
  feature: "star",
  unfeature: "star",
  archive: "inbox",
  restore: "undo",
  delete: "trash",
};

/** Issue 600: the ticked articles' actions — each button says to how many of them it applies. */
function BulkBar({ chosen, onDone }: { chosen: NewsEditor[]; onDone: (left: string[]) => void }) {
  const t = useT();
  const bulk = useBulkNews();
  const [confirming, setConfirming] = useState(false);
  const run = (action: BulkAction) =>
    bulk.mutate(
      { action, articles: chosen },
      {
        onSuccess: (result) => {
          setConfirming(false);
          onDone(result.failed); // what failed stays ticked, to try again
        },
      },
    );
  const result = bulk.data;
  return (
    <div className="news-bulk" data-active={chosen.length > 0 || undefined}>
      <p className="news-bulk__count" aria-live="polite">
        {chosen.length ? t("news:admin.bulk.selected", { count: chosen.length }) : t("news:admin.bulk.none")}
      </p>
      {chosen.length ? (
        <div className="news-bulk__actions">
          {BULK_ACTIONS.filter((a) => a !== "delete").map((action) => {
            const count = chosen.filter((a) => bulkApplies(action, a)).length;
            return (
              <Button
                key={action}
                variant="ghost"
                disabled={count === 0 || bulk.isPending}
                onClick={() => run(action)}
              >
                <Icon name={BULK_ICONS[action]} size={16} />
                {t(`news:admin.bulk.${action}`)} · {count}
              </Button>
            );
          })}
          <Dialog
            open={confirming}
            onOpenChange={setConfirming}
            trigger={
              <Button variant="ghost" disabled={bulk.isPending}>
                <Icon name="trash" size={16} />
                {t("news:delete")} · {chosen.length}
              </Button>
            }
            title={t("news:admin.bulk.deleteTitle", { count: chosen.length })}
            description={t("news:admin.bulk.deleteHint")}
            closeLabel={t("core:cancel")}
          >
            <DialogActions>
              <Button variant="danger" disabled={bulk.isPending} onClick={() => run("delete")}>
                {t("news:admin.delete.confirm")}
              </Button>
            </DialogActions>
          </Dialog>
        </div>
      ) : null}
      <p className="news-bulk__result" role="status">
        {result && !bulk.isPending
          ? [
              t(`news:admin.bulk.done.${result.action}`, { count: result.done.length }),
              result.failed.length ? t("news:admin.bulk.failed", { count: result.failed.length }) : "",
            ]
              .filter(Boolean)
              .join(" · ")
          : ""}
      </p>
    </div>
  );
}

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
  const t = useT();
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get("tab") ?? "") ? params.get("tab") : "articles";
  const editorial = useEditorial();
  const [editing, setEditing] = useState<NewsEditor | "new" | null>(null);
  const [status, setStatus] = useState<string>("");
  const [layout, setLayout] = useLayout();
  const articles = editorial.data ?? [];
  const shown = articles.filter((a) => !status || a.status === status);
  const count = (s: string) => articles.filter((a) => a.status === s).length;
  if (params.get("tab") === "newsletters") return <Navigate to="/admin/newsletters" replace />;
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
          {editing ? (
            <Editor
              key={editing === "new" ? "new" : editing.id}
              article={editing === "new" ? null : editing}
              onDone={() => setEditing(null)}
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
          {editorial.data ? (
            <fieldset className="ds-subnav news-admin__layout" aria-label={t("news:admin.layout.label")}>
              {LAYOUTS.map((key) => (
                <button key={key} type="button" aria-pressed={layout === key} onClick={() => setLayout(key)}>
                  <Icon name={key === "list" ? "list" : "apps"} size={16} />
                  {t(`news:admin.layout.${key}`)}
                </button>
              ))}
            </fieldset>
          ) : null}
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
