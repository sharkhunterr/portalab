import { type ChangeEvent, type FormEvent, useState } from "react";
import { Button } from "../../design-system/components/Button";
import { TextField } from "../../design-system/components/Field";
import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";
import { SourceCard } from "./ExternalNews";
import {
  problem,
  useFollowSource,
  useImportOpml,
  useMySourceItems,
  useMySources,
  useSourceSuggestions,
  useUnfollowSource,
} from "./mySourcesApi";
import { sourceIcon } from "./sourceKind";
import "./news.css";

/**
 * issue 299: my own sources in « Mon fil » — RSS or Atom feeds (a site's address will do) only I read, their
 * latest items, and my list as OPML to take to another reader or bring from one. Private.
 */
export function MySources({ items: listed = true }: { items?: boolean }) {
  const t = useT();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const sources = useMySources();
  const items = useMySourceItems(20, listed);
  const follow = useFollowSource(() => setUrl(""));
  const unfollow = useUnfollowSource();
  const importing = useImportOpml();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) follow.mutate(url);
  };
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file)
      importing.mutate(await file.text(), {
        onSuccess: (data) => setNote(t("news:mine.imported", { added: data.added, skipped: data.skipped })),
      });
  };
  const mine = sources.data ?? [];
  return (
    <section className="feed-section" aria-labelledby="feed-sources">
      <h2 id="feed-sources">
        <Icon name="rss" size={18} /> {t("news:mine.title")}
      </h2>
      <p className="admin-muted">{t("news:mine.hint")}</p>
      <form className="feed-add" onSubmit={submit}>
        <TextField
          label={t("news:mine.url")}
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
        />
        <Button type="submit" variant="secondary" disabled={!url.trim() || follow.isPending}>
          <Icon name="plus" size={16} />
          {t("news:mine.add")}
        </Button>
      </form>
      {follow.isError ? <p role="alert">{problem(follow.error)}</p> : null}
      {mine.length ? (
        <ul className="feed-follows__list">
          {mine.map((source) => (
            <li
              key={source.id}
              className="feed-chip feed-chip--follow"
              data-failing={source.status === "error" || undefined}
            >
              <span>
                <Icon name={sourceIcon(source.kind)} size={14} />
                {source.name}
              </span>
              <button
                type="button"
                aria-label={t("news:mine.remove", { name: source.name })}
                onClick={() => unfollow.mutate(source.id)}
              >
                <Icon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : sources.isSuccess ? (
        <p className="admin-muted">{t("news:mine.empty")}</p>
      ) : null}
      <div className="news-source__actions">
        {mine.length ? (
          <a
            className="ds-button ds-button--ghost"
            href="/api/v1/me/news/sources/opml"
            download="portalab-sources.opml"
          >
            <Icon name="download" size={16} />
            {t("news:mine.export")}
          </a>
        ) : null}
        <label className="ds-button ds-button--ghost news-opml">
          <Icon name="upload" size={16} />
          {t("news:mine.import")}
          <input
            type="file"
            accept=".opml,.xml,text/xml,text/x-opml"
            className="visually-hidden"
            onChange={pick}
          />
        </label>
      </div>
      {note ? <p role="status">{note}</p> : null}
      {importing.isError ? <p role="alert">{problem(importing.error)}</p> : null}
      {listed && items.data?.length ? (
        <>
          <h3 className="news-page__section">{t("news:mine.items")}</h3>
          <ul className="news-external__list">
            {items.data.map((item) => (
              <SourceCard key={item.id} item={item} />
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/**
 * Issue 349: the sources the administrator suggests for « Mon fil » that I do not read yet — each followed in
 * one click, then gone from here. Nothing shown when there is none.
 */
export function SourceSuggestions() {
  const t = useT();
  const suggestions = useSourceSuggestions();
  const follow = useFollowSource();
  const offered = suggestions.data ?? [];
  if (!offered.length) return null;
  return (
    <section className="feed-section feed-suggestions" aria-labelledby="feed-suggestions">
      <h2 id="feed-suggestions">
        <Icon name="sparkles" size={18} /> {t("news:suggested.title")}
      </h2>
      <p className="admin-muted">{t("news:suggested.hint")}</p>
      <ul className="feed-follows__list">
        {offered.map((source) => (
          <li key={source.url}>
            <button
              type="button"
              className="feed-suggest"
              aria-label={t("news:suggested.add", { name: source.name })}
              disabled={follow.isPending}
              onClick={() => follow.mutate(source.url)}
            >
              <Icon name={sourceIcon(source.kind)} size={14} />
              {source.name}
              <span className="feed-suggest__plus">
                <Icon name="plus" size={14} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      {follow.isError ? <p role="alert">{problem(follow.error)}</p> : null}
    </section>
  );
}
