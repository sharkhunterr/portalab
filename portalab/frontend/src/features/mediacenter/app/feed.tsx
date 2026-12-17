import { useEffect, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl } from "../../media/api";
import { metadataImage } from "../../media/detail/Enrichment";
import { type Follow, useFeed, useFollows, useFollowToggle, useMarkSeen } from "../../media/feed/api";
import { iconOf, Track } from "../shared";
import { discoverOf } from "./askTitle";
import { AskSheet, type ChartItem } from "./charts";
import { FEED_SHOWN, FeedSources } from "./feedSources";
import { Empty, Ghosts, Group, Item, Screen, Section, useAgo, useGo } from "./kit";
import { useApp } from "./ui";

/**
 * « My feed » in the phone app (issue 299 on the portal): what is announced for the people I follow (a row of
 * posters), what the library brought lately for what I follow — each saying why, the unread marked —, and what
 * I follow, each to stop with a tap. Opening it reads it (its count leaves « Me »).
 */
const FOLLOW_ICON: Record<Follow["kind"], string> = { person: "user", title: "bookmark", genre: "tag" };

export function FeedView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const ago = useAgo();
  const go = useGo();
  const { open } = useApp();
  const feed = useFeed();
  const follows = useFollows();
  const toggle = useFollowToggle();
  const seen = useMarkSeen();
  const [all, setAll] = useState(false);
  const [asking, setAsking] = useState<ChartItem | null>(null);
  const loaded = feed.isSuccess;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per visit, when the feed is shown
  useEffect(() => {
    if (loaded) seen.mutate();
  }, [loaded]);
  const items = feed.data?.items ?? [];
  const upcoming = feed.data?.upcoming ?? [];
  const mine = follows.data ?? [];
  return (
    <Screen title={t("nav:nav.my_feed")} scrolled={scrolled} back="/app/me" className="mc-feed">
      {feed.isPending ? <Ghosts count={5} /> : null}
      {loaded && !mine.length && !items.length ? (
        <Empty icon="rss" title={t("media:feed.empty")} hint={t("media:feed.howTo")} />
      ) : null}
      {upcoming.length ? (
        <Track title={t("media:feed.upcoming")}>
          {upcoming.map((credit) => {
            const poster = credit.cover ?? metadataImage(credit.poster, "w342");
            return (
              <button
                key={`${credit.kind}:${credit.tmdb_id}`}
                type="button"
                className="mc-request"
                data-state={credit.status === "available" ? "available" : "pending"}
                disabled={!credit.route}
                onClick={() => {
                  if (!credit.route) return;
                  // not on the server: « See » its page or « Request » it, in a sheet; else its page
                  if (credit.status === "missing" && discoverOf(credit.route))
                    setAsking({
                      kind: credit.kind === "tv" ? "series" : credit.kind,
                      title: credit.title,
                      year: credit.year ?? null,
                      creators: credit.person ? [credit.person] : [],
                      poster,
                      card: null,
                      route: credit.route,
                    });
                  else go(credit.route);
                }}
              >
                <span className="mc-request__art">
                  {poster ? (
                    <img src={poster} alt="" loading="lazy" />
                  ) : (
                    <Icon name={iconOf(credit.kind === "tv" ? "series" : credit.kind)} size={26} />
                  )}
                  <span className="mc-request__state">{t(`media:feed.status.${credit.status}`)}</span>
                </span>
                <span className="mc-request__title">{credit.title}</span>
                <small className="mc-feed__why">
                  {[credit.year, credit.person].filter(Boolean).join(" · ")}
                </small>
              </button>
            );
          })}
        </Track>
      ) : null}
      {loaded && (items.length || mine.length) ? (
        items.length ? (
          <>
            <Group title={t("media:feed.arrivals")}>
              {(all ? items : items.slice(0, FEED_SHOWN)).map((item) => (
                <Item
                  key={`${item.object_id}-${item.at}`}
                  art={imageUrl(item.image_id)}
                  icon={iconOf(item.kind)}
                  title={item.title}
                  unread={item.unread}
                  subtitle={[item.because.map((b) => b.label).join(", "), ago(item.at)]
                    .filter(Boolean)
                    .join(" · ")}
                  onClick={() => open({ id: item.object_id })}
                />
              ))}
            </Group>
            {!all && items.length > FEED_SHOWN ? (
              <button type="button" className="mc-link mc-feed__more" onClick={() => setAll(true)}>
                {t("media:center.search.more", { count: items.length - FEED_SHOWN })}
              </button>
            ) : null}
          </>
        ) : (
          <p className="mc-muted mc-feed__none">{t("media:feed.nothingYet")}</p>
        )
      ) : null}
      {/* issue 299: my own sources (RSS, YouTube, podcasts, Reddit) — their latest news, and managing them */}
      <FeedSources />
      {mine.length ? (
        <Section title={t("media:feed.follows", { count: mine.length })}>
          <ul className="mc-feed__follows">
            {mine.map((follow) => (
              <li key={`${follow.kind}:${follow.ref}`}>
                <Icon name={FOLLOW_ICON[follow.kind]} size={14} />
                <span>{follow.label}</span>
                <button
                  type="button"
                  aria-label={t("media:feed.unfollow", { name: follow.label })}
                  disabled={toggle.isPending}
                  onClick={() => toggle.mutate({ kind: follow.kind, ref: follow.ref, on: false })}
                >
                  <Icon name="close" size={14} />
                </button>
              </li>
            ))}
          </ul>
          <p className="mc-muted mc-feed__how">{t("media:feed.howTo")}</p>
        </Section>
      ) : null}
      {asking ? <AskSheet item={asking} onClose={() => setAsking(null)} /> : null}
    </Screen>
  );
}
