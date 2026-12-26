import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { api } from "../../../api/client";
import { AdminSection, AdminStats, AdminTabs, StatusBadge } from "../../../design-system/admin/AdminKit";
import { BarsChart } from "../../../design-system/charts/Charts";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useAiDashboard } from "../../ai/api";
import { imageUrl, type MediaCard } from "../../media/api";
import { Poster } from "../../media/MediaGrid";
import { type NewsEditor, useEditorial, useNewsActions } from "../../news/api";
import { ActiveBanners } from "../communication/BannersAdmin";
import { useAdditions } from "./api";
import { Actions, Block, Confirmed, More, Quick, QuickLink, useAgo, useNotice } from "./parts";

const TITLES = 12;
const ARTICLES = 5;

/** What the libraries received last. */
export function AdditionsBlock() {
  const t = useT();
  const query = useAdditions();
  return (
    <Block
      id="additions"
      span="full"
      title={t("admin:board.additions.title")}
      icon="plus"
      query={query}
      empty={{ text: t("admin:board.additions.none"), when: (rows) => !rows.length }}
      actions={<More to="/admin/media-overview" label={t("admin:board.additions.all")} />}
    >
      {(rows) => (
        <ul className="board-titles board-titles--wide board__flush">
          {rows.slice(0, TITLES).map((item) => (
            <Addition key={item.id} item={item} />
          ))}
        </ul>
      )}
    </Block>
  );
}

function Addition({ item }: { item: MediaCard }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const refresh = useMutation({
    mutationFn: async () =>
      api.POST("/api/v1/admin/media/objects/{object_id}/metadata/refresh", {
        params: { path: { object_id: item.id } },
      }),
    onSuccess: () => tell({ text: t("admin:board.additions.refreshed", { title: item.title }) }),
    onError: () => tell({ text: t("admin:board.failed"), bad: true }),
  });
  return (
    <li className="board-title">
      <Link to={`/media/${item.id}`} className="board-title__link">
        <span className="board-title__poster">
          <Poster src={item.image_id ? imageUrl(item.image_id) : null} kind={item.kind} />
        </span>
        <span className="board-title__name">{item.title}</span>
      </Link>
      <span className="board-title__meta">
        {[item.episode, item.at ? ago(item.at) : null].filter(Boolean).join(" · ")}
      </span>
      <Actions>
        <Quick
          icon="sync"
          label={t("admin:board.additions.refresh")}
          of={item.title}
          disabled={refresh.isPending}
          onClick={() => refresh.mutate()}
        />
      </Actions>
    </li>
  );
}

const PERIODS = [7, 30, 90] as const;

/** The assistant in a few figures and a chart: its own dashboard says the rest. */
export function AssistantBlock() {
  const t = useT();
  const format = useFormat();
  const [days, setDays] = useState<number>(30);
  const query = useAiDashboard(days);
  return (
    <Block
      id="assistant"
      span="full"
      title={t("admin:board.assistant.title")}
      icon="brain"
      query={query}
      empty={{ text: t("ai:board.none"), when: () => false }}
      actions={
        <>
          <AdminTabs
            label={t("ai:board.period")}
            current={String(days)}
            onChange={(next) => setDays(Number(next))}
            tabs={PERIODS.map((n) => ({ key: String(n), label: t("ai:board.days", { count: n }) }))}
          />
          <More to="/admin/ai/model" label={t("admin:board.assistant.model")} />
          <More to="/admin/ai" label={t("admin:board.all")} />
        </>
      }
    >
      {({ totals, per_day, rated_down }) => {
        const share = (part: number, whole: number) => (whole ? format.percent(part / whole) : "—");
        const rated = totals.rated_up + totals.rated_down;
        const series = per_day.map((day) => {
          const { day: number, month } = format.dayMonth(`${day.day}T12:00:00Z`);
          return {
            day: `${number} ${month}`,
            questions: Math.max(0, day.questions - day.errors),
            errors: day.errors,
          };
        });
        return (
          <div className="board-pad">
            <AdminStats
              label={t("ai:board.figures")}
              stats={[
                {
                  key: "questions",
                  icon: "message",
                  label: t("ai:board.questions"),
                  value: format.number(totals.questions),
                  hint: t("ai:board.members", { count: totals.members }),
                },
                {
                  key: "answered",
                  icon: "check",
                  tone: totals.errors ? "warn" : "ok",
                  label: t("ai:board.answered"),
                  value: share(totals.answered, totals.questions),
                  hint: t("ai:board.errors", { count: totals.errors + totals.unanswered }),
                },
                {
                  key: "latency",
                  icon: "clock",
                  label: t("ai:board.latency"),
                  value:
                    totals.latency_median_ms === null
                      ? "—"
                      : t("ai:board.seconds", {
                          s: format.number(Math.round(totals.latency_median_ms / 100) / 10),
                        }),
                },
                {
                  key: "verdicts",
                  icon: "thumbs-up",
                  tone: rated && totals.rated_down > totals.rated_up ? "bad" : rated ? "ok" : "neutral",
                  label: t("ai:board.verdicts"),
                  value: rated ? share(totals.rated_up, rated) : "—",
                  hint: rated_down.length
                    ? t("ai:board.verdictsHint", { up: totals.rated_up, down: totals.rated_down })
                    : undefined,
                },
              ]}
            />
            {series.length ? (
              <figure className="gam-chart">
                <figcaption>{t("ai:board.perDay")}</figcaption>
                <div>
                  <BarsChart
                    data={series}
                    x="day"
                    stacked
                    height={200}
                    format={format.number}
                    series={[
                      {
                        key: "questions",
                        label: t("ai:board.chart.answered"),
                        color: "var(--color-accent)",
                      },
                      {
                        key: "errors",
                        label: t("ai:board.chart.errors"),
                        color: "var(--state-error-fg)",
                      },
                    ]}
                  />
                </div>
              </figure>
            ) : null}
          </div>
        );
      }}
    </Block>
  );
}

/** The banners across the portal now, drawn as members see them. */
export function BannersBlock() {
  const t = useT();
  return (
    <AdminSection
      id="board-banners"
      span="full"
      title={t("admin:banners.now")}
      icon="megaphone"
      actions={<More to="/admin/announcements" label={t("admin:board.banners.new")} />}
    >
      <ActiveBanners />
    </AdminSection>
  );
}

const when = (a: NewsEditor) => Date.parse(a.published_at ?? a.publish_at ?? "") || Number.MAX_SAFE_INTEGER;

/** The latest news: drafts and scheduled ones first, then what was published. */
export function NewsBlock() {
  const t = useT();
  const query = useEditorial();
  return (
    <Block
      id="news"
      title={t("admin:board.news.title")}
      icon="newspaper"
      query={query}
      empty={{ text: t("admin:board.news.none"), when: (rows) => !rows.some((a) => a.status !== "archived") }}
      actions={
        <>
          <More to="/admin/news?edit=new" label={t("news:admin.new")} />
          <More to="/admin/news" label={t("admin:board.all")} />
        </>
      }
    >
      {(rows) => (
        <ul className="board-list board__flush">
          {rows
            .filter((a) => a.status !== "archived")
            .sort((a, b) => when(b) - when(a))
            .slice(0, ARTICLES)
            .map((article) => (
              <ArticleRow key={article.id} article={article} />
            ))}
        </ul>
      )}
    </Block>
  );
}

function ArticleRow({ article }: { article: NewsEditor }) {
  const t = useT();
  const ago = useAgo();
  const tell = useNotice();
  const client = useQueryClient();
  const { publish, feature, lifecycle } = useNewsActions();
  const featured = Boolean(article.featured_from);
  const published = article.status === "published";
  const said = (key: string) => ({
    onSuccess: () => {
      tell({ text: t(`admin:board.news.${key}`, { title: article.title }) });
      void client.invalidateQueries({ queryKey: ["news"] });
    },
    onError: () => tell({ text: t("admin:board.failed"), bad: true }),
  });
  return (
    <li>
      <span className="board-list__main">
        {published ? (
          <Link to={`/news/${article.slug}`}>{article.title}</Link>
        ) : (
          <Link to={`/admin/news?edit=${article.id}`}>{article.title}</Link>
        )}
        <span className="board-list__badges">
          <StatusBadge tone={published ? "ok" : article.status === "scheduled" ? "info" : "neutral"}>
            {t(`news:status.${article.status}`)}
          </StatusBadge>
          {featured ? <Icon name="star" size={14} label={t("news:isFeatured")} /> : null}
          <span className="board-list__sub">
            {[
              article.published_at
                ? ago(article.published_at)
                : article.publish_at
                  ? ago(article.publish_at)
                  : null,
              published ? t("admin:board.news.reads", { count: article.reads }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </span>
      <Actions>
        {published ? null : (
          <Confirmed
            icon="send"
            label={t("news:publish")}
            of={article.title}
            title={t("admin:board.news.publishTitle", { title: article.title })}
            hint={t("admin:board.news.publishHint")}
            action={t("news:publish")}
            busy={publish.isPending}
            onConfirm={() => publish.mutate(article.id, said("published"))}
          />
        )}
        <QuickLink
          icon="edit"
          label={t("news:edit")}
          of={article.title}
          to={`/admin/news?edit=${article.id}`}
        />
        <Quick
          icon="star"
          label={featured ? t("news:unfeature") : t("news:feature")}
          of={article.title}
          disabled={feature.isPending}
          onClick={() =>
            feature.mutate({ id: article.id, on: !featured }, said(featured ? "unfeatured" : "featured"))
          }
        />
        {published ? (
          <Confirmed
            icon="inbox"
            label={t("news:archive")}
            of={article.title}
            title={t("admin:board.news.archiveTitle", { title: article.title })}
            hint={t("admin:board.news.archiveHint")}
            action={t("news:archive")}
            busy={lifecycle.isPending}
            onConfirm={() => lifecycle.mutate({ id: article.id, action: "archive" }, said("archived"))}
          />
        ) : null}
      </Actions>
    </li>
  );
}
