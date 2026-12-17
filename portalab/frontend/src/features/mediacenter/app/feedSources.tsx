import { type ChangeEvent, type FormEvent, useId, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import {
  problem,
  useFollowSource,
  useImportOpml,
  useMySourceItems,
  useMySources,
  useSourceSuggestions,
  useUnfollowSource,
} from "../../news/mySourcesApi";
import { sourceIcon } from "../../news/sourceKind";
import { Group, Item, Section, useAgo } from "./kit";
import { BottomSheet } from "./ui";

/** a list's first few — the rest on demand, so what follows (my sources, what I follow) stays in reach */
export const FEED_SHOWN = 6;

/** A feed's link is shown only when it is a web address — never a script or a local scheme. */
const WEB = /^https?:\/\//i;

/**
 * issue 299 in the phone app: what my own sources published lately (each opening the article), then the sources
 * themselves — each to stop with a tap, the portal's suggestions one tap each, and a sheet to add one by its
 * address or to bring a whole list (OPML) from another reader.
 */
export function FeedSources() {
  const t = useT();
  const ago = useAgo();
  const sources = useMySources();
  const items = useMySourceItems(15, (sources.data ?? []).length > 0);
  const suggestions = useSourceSuggestions();
  const unfollow = useUnfollowSource();
  const follow = useFollowSource();
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  const mine = sources.data ?? [];
  const offered = suggestions.data ?? [];
  const latest = (items.data ?? []).filter((item) => WEB.test(item.link));
  return (
    <>
      {latest.length ? (
        <>
          <Group title={t("media:center.feed.latest")}>
            {(all ? latest : latest.slice(0, FEED_SHOWN)).map((item) => (
              <Item
                key={item.id}
                art={item.picture && WEB.test(item.picture) ? item.picture : null}
                icon={sourceIcon(item.source_kind)}
                title={item.title}
                subtitle={[item.source, ago(item.published_at)].filter(Boolean).join(" · ")}
                external
                onClick={() => window.open(item.link, "_blank", "noopener,noreferrer")}
              />
            ))}
          </Group>
          {!all && latest.length > FEED_SHOWN ? (
            <button type="button" className="mc-link mc-feed__more" onClick={() => setAll(true)}>
              {t("media:center.search.more", { count: latest.length - FEED_SHOWN })}
            </button>
          ) : null}
        </>
      ) : null}
      {sources.isSuccess ? (
        <Section title={t("media:center.feed.sources")}>
          <p className="mc-muted mc-feed__how">{t("media:center.feed.sourcesHint")}</p>
          {mine.length ? (
            <ul className="mc-feed__follows">
              {mine.map((source) => (
                <li key={source.id} data-failing={source.status === "error" || undefined}>
                  <Icon name={source.status === "error" ? "alert" : sourceIcon(source.kind)} size={14} />
                  <span>{source.name}</span>
                  <button
                    type="button"
                    aria-label={t("news:mine.remove", { name: source.name })}
                    disabled={unfollow.isPending}
                    onClick={() => unfollow.mutate(source.id)}
                  >
                    <Icon name="close" size={14} />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {offered.length ? (
            <>
              <h3 className="mc-feed__sub">{t("media:center.feed.suggested")}</h3>
              <ul className="mc-feed__follows mc-feed__follows--suggested">
                {offered.map((source) => (
                  <li key={source.url}>
                    <Icon name={sourceIcon(source.kind)} size={14} />
                    <span>{source.name}</span>
                    <button
                      type="button"
                      aria-label={t("news:suggested.add", { name: source.name })}
                      disabled={follow.isPending}
                      onClick={() => follow.mutate(source.url)}
                    >
                      <Icon name="plus" size={14} />
                    </button>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {follow.isError ? (
            <p className="mc-error" role="alert">
              {problem(follow.error)}
            </p>
          ) : null}
          <div className="mc-feed__add">
            <button type="button" className="mc-button" onClick={() => setAdding(true)}>
              <Icon name="plus" size={18} />
              {t("media:center.feed.addSource")}
            </button>
          </div>
        </Section>
      ) : null}
      {adding ? <AddSourceSheet canExport={mine.length > 0} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

function AddSourceSheet({ canExport, onClose }: { canExport: boolean; onClose: () => void }) {
  const t = useT();
  const id = useId();
  const [url, setUrl] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const follow = useFollowSource(onClose);
  const importing = useImportOpml();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (url.trim()) follow.mutate(url.trim());
  };
  const pick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    importing.mutate(await file.text(), {
      onSuccess: (data) => setNote(t("news:mine.imported", { added: data.added, skipped: data.skipped })),
    });
  };
  return (
    <BottomSheet
      label={t("media:center.feed.addSource")}
      title={t("media:center.feed.addSource")}
      onClose={onClose}
      footer={
        <button
          type="submit"
          form={`${id}-form`}
          className="mc-button mc-button--primary mc-button--block"
          disabled={!url.trim() || follow.isPending}
        >
          <Icon name={follow.isPending ? "spinner" : "rss"} size={18} />
          {t("media:center.feed.follow")}
        </button>
      }
    >
      <form id={`${id}-form`} className="mc-feed__form" onSubmit={submit}>
        <label className="mc-field" htmlFor={`${id}-url`}>
          <span>{t("news:mine.url")}</span>
          <input
            id={`${id}-url`}
            type="url"
            inputMode="url"
            autoComplete="off"
            placeholder="https://"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <p className="mc-muted">{t("media:center.feed.urlHint")}</p>
        {follow.isError ? (
          <p className="mc-error" role="alert">
            {problem(follow.error)}
          </p>
        ) : null}
      </form>
      <div className="mc-feed__opml">
        <label className="mc-button">
          <Icon name="upload" size={16} />
          {t("news:mine.import")}
          <input
            type="file"
            accept=".opml,.xml,text/xml,text/x-opml"
            className="visually-hidden"
            onChange={pick}
          />
        </label>
        {canExport ? (
          <a className="mc-button" href="/api/v1/me/news/sources/opml" download="portalab-sources.opml">
            <Icon name="download" size={16} />
            {t("news:mine.export")}
          </a>
        ) : null}
      </div>
      {note ? (
        <p className="mc-muted" role="status">
          {note}
        </p>
      ) : null}
      {importing.isError ? (
        <p className="mc-error" role="alert">
          {problem(importing.error)}
        </p>
      ) : null}
    </BottomSheet>
  );
}
