import { useEffect, useId, useRef } from "react";
import { Link, useParams } from "react-router";
import { Icon } from "../../design-system/components/Icon";
import { PageHeader } from "../../design-system/components/PageHeader";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { SafeHtml } from "../content/SafeHtml";
import { useArticle, useCategories, useMarkRead } from "./api";
import { Cover, channelHues, channelStyle, readingMinutes } from "./cover";
import { EditionFrame } from "./editions/EditionsPage";
import "./news.css";

/**
 * One article (spec 011 T020, 027 T095): a cover banner with category, date and reading time, then the
 * sanitized body in a readable column. Archived and untranslated states are said in text.
 */
export function ArticlePage() {
  const t = useT();
  const format = useFormat();
  const headingId = useId();
  const { slug = "" } = useParams();
  const article = useArticle(slug);
  const categories = useCategories();
  // #48: opening a published article counts as reading it (once — the server keeps the first time)
  const markRead = useMarkRead();
  const marked = useRef<string | null>(null);
  const published = article.data?.status === "published";
  useEffect(() => {
    if (!published || marked.current === slug) return;
    marked.current = slug;
    markRead.mutate(slug);
  }, [published, slug, markRead]);
  if (article.isPending) return <FunctionalState state="loading" />;
  if (article.isError || !article.data)
    return <FunctionalState state="unavailable" label={t("news:notFound")} />;
  const data = article.data;
  const category =
    (categories.data ?? []).find((c) => c.id === data.category_id)?.name ?? t("news:uncategorized");
  const text = data.html.replace(/<[^>]+>/g, " ");
  const hue = data.category_id ? channelHues(categories.data ?? []).get(data.category_id) : undefined;
  return (
    <article
      aria-labelledby={headingId}
      className="news-article"
      data-edition={data.edition_id ? true : undefined}
    >
      {/* issue 427: on a wide screen, the cover and the heading beside the text (they stay in view) */}
      <div className="news-article__aside">
        <Link to="/news" className="news-article__back">
          <Icon name="chevron-left" size={16} />
          {t("news:back")}
        </Link>
        <div className="news-article__hero">
          <Cover
            seed={data.category_id ?? data.slug}
            hue={hue}
            size="lg"
            art={data.cover}
            picture={data.picture}
          />
          <div className="news-article__heading">
            <span
              className="news-card__kicker"
              data-channel={hue !== undefined || undefined}
              style={channelStyle(hue)}
            >
              {category}
            </span>
            <PageHeader
              titleId={headingId}
              level={2}
              title={data.title}
              context={[
                data.published_at ? format.dateTime(data.published_at) : null,
                t("news:readingTime", { minutes: readingMinutes(text) }),
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          </div>
        </div>
      </div>
      <div className="news-article__main">
        {data.archived ? <p role="note">{t("news:archived")}</p> : null}
        {data.translation_missing ? <p role="note">{t("news:notTranslated")}</p> : null}
        {data.edition_id ? (
          // issue 335: a newsletter's letter, shown itself — a news as the others
          <EditionFrame src={`/api/v1/news/editions/${data.edition_id}/page`} title={data.title} fit />
        ) : (
          <>
            {data.summary ? <p className="news-article__lead">{data.summary}</p> : null}
            {/* issue 548: its first image is its cover already — not shown twice */}
            <div className="news-article__body" data-pictured={data.picture ? true : undefined}>
              <SafeHtml html={data.html} />
            </div>
          </>
        )}
      </div>
    </article>
  );
}

export default ArticlePage;
