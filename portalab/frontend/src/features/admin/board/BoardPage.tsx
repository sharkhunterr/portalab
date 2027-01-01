import { useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  AdminEmpty,
  AdminGrid,
  AdminPage,
  AdminStats,
  AdminTabs,
  type Stat,
} from "../../../design-system/admin/AdminKit";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission, useMyPermissions } from "../../authz/useMyPermissions";
import { Climb } from "../../gamification/admin/Climb";
import { Evolution, useEvolution, useEvolutionData } from "../../gamification/admin/Evolution";
import "../../gamification/gamification.css";
import { useWatch } from "../../media/connections/api";
import "../../support/support.css";
import { useActiveBanners } from "../communication/BannersAdmin";
import "../admin.css";
import "./board.css";
import { useFeedback, usePlaying, usePresence } from "./api";
import { PlayHistory } from "./History";
import { MembersBlock, UnderWayBlock } from "./Members";
import { PlayingBlock } from "./Playing";
import { AdditionsBlock, AssistantBlock, BannersBlock, NewsBlock } from "./Publications";
import { type Notice, NoticeContext } from "./parts";
import { Surveillance } from "./Surveillance";
import {
  FeedbackBlock,
  RequestsBlock,
  TicketsBlock,
  toHandle,
  useActiveTickets,
  useOpenRequests,
} from "./Waiting";
import { MapBlock, WatchBlock } from "./Watch";

/** Whether Tracearr is connected: the watch is its own. */
function useWatched() {
  return Boolean(useWatch(useHasPermission("media.manage")).data?.tools.length);
}

const NOTICE_MS = 6000;

/**
 * ``/admin/board`` (issue 671): what an administrator wants to see in one place — who is here, what plays,
 * how the members progress, what waits for an answer, what was added and published — each line with the
 * actions one takes on it; and the whole history of the plays. Every block has its own permission and its
 * own state: what a role may not read is not shown, what fails does not hide the rest.
 */
export default function BoardPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const permissions = useMyPermissions();
  const plays = useHasPermission("media.manage");
  const watched = useWatched();
  const asked = params.get("tab");
  const tab = plays && (asked === "history" || asked === "watch") ? asked : "overview";
  const [notice, setNotice] = useState<Notice | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <NoticeContext value={setNotice}>
      <AdminPage
        icon="gauge"
        title={t("admin:board.title")}
        description={t("admin:board.subtitle")}
        wide
        tabs={
          plays ? (
            <AdminTabs
              label={t("admin:board.title")}
              current={tab}
              onChange={(next) => setParams(next === "overview" ? {} : { tab: next })}
              tabs={[
                { key: "overview", label: t("admin:board.tab.overview") },
                { key: "history", label: t("admin:board.tab.history") },
                ...(watched || tab === "watch" ? [{ key: "watch", label: t("admin:board.tab.watch") }] : []),
              ]}
            />
          ) : undefined
        }
      >
        {permissions.isSuccess ? (
          tab === "history" ? (
            <PlayHistory />
          ) : tab === "watch" ? (
            <Surveillance />
          ) : (
            <Overview />
          )
        ) : null}
        <div className="board-notice" role="status" data-bad={notice?.bad || undefined}>
          {notice ? (
            <span>
              <Icon name={notice.bad ? "alert" : "check"} size={16} />
              {notice.text}
            </span>
          ) : null}
        </div>
      </AdminPage>
    </NoticeContext>
  );
}

function Overview() {
  const t = useT();
  const people = useHasPermission("users.manage");
  const watched = useWatched();
  const media = useHasPermission("media.manage");
  const tickets = useHasPermission("tickets.manage");
  const feedback = useHasPermission("feedback.read");
  const gamified = useHasPermission("gamification.manage");
  const assistant = useHasPermission("ai.manage");
  const news = useHasPermission("news.create");
  const tells = useHasPermission("notifications.broadcast");
  if (![people, media, tickets, feedback, gamified, assistant, news, tells].some(Boolean))
    return <AdminEmpty icon="lock" title={t("admin:board.nothing")} />;
  return (
    <>
      <Figures may={{ people, media, tickets, feedback, tells }} />
      <AdminGrid>
        {media ? <PlayingBlock /> : null}
        {media ? <WatchBlock /> : null}
        {people ? <MembersBlock /> : null}
        {gamified ? <EvolutionBlock /> : null}
        {gamified ? <Climb /> : null}
        {media ? <RequestsBlock /> : null}
        {tickets ? <TicketsBlock /> : null}
        {feedback ? <FeedbackBlock /> : null}
        {news ? <NewsBlock /> : null}
        {media ? <UnderWayBlock /> : null}
        {/* with Tracearr, on its own tab */}
        {media && !watched ? <MapBlock /> : null}
        {media ? <AdditionsBlock /> : null}
        {assistant ? <AssistantBlock /> : null}
        {tells ? <BannersBlock /> : null}
      </AdminGrid>
    </>
  );
}

/** The gamification overview's own charts: how XP, Coins and Contribution came, day by day and by member. */
function EvolutionBlock() {
  const choice = useEvolution();
  const data = useEvolutionData(choice);
  return <Evolution choice={choice} data={data} />;
}

/** What there is now, in one line of figures: each leads to its block below. */
function Figures({ may }: { may: Record<"people" | "media" | "tickets" | "feedback" | "tells", boolean> }) {
  const t = useT();
  const format = useFormat();
  const presence = usePresence(may.people);
  const playing = usePlaying(may.media);
  const watch = useWatch(may.media);
  const requests = useOpenRequests(may.media);
  const tickets = useActiveTickets(may.tickets);
  const feedback = useFeedback(may.feedback);
  const banners = useActiveBanners();
  const figure = (
    key: string,
    icon: string,
    count: number | undefined,
    tone: (count: number) => Stat["tone"],
  ): Stat => ({
    key,
    icon,
    label: t(`admin:board.figure.${key}`),
    value: count === undefined ? "—" : format.number(count),
    tone: count === undefined ? "neutral" : tone(count),
    to: `#board-${key}`,
  });
  const here = (count: number) => (count ? ("ok" as const) : ("neutral" as const));
  const wanted = (count: number) => (count ? ("warn" as const) : ("ok" as const));
  const stats: Stat[] = [
    ...(may.people ? [figure("members", "users", presence.data?.filter((p) => p.online).length, here)] : []),
    ...(may.media ? [figure("playing", "circle-play", playing.data?.length, here)] : []),
    ...(may.media && watch.data?.tools.length
      ? [figure("watch", "shield", watch.data?.items.length, wanted)]
      : []),
    ...(may.media
      ? [figure("requests", "inbox", requests.data?.filter((r) => r.decidable).length, wanted)]
      : []),
    ...(may.tickets ? [figure("tickets", "ticket", tickets.data?.length, wanted)] : []),
    ...(may.feedback
      ? [figure("feedback", "message-circle", feedback.data?.filter(toHandle).length, wanted)]
      : []),
    ...(may.tells ? [figure("banners", "megaphone", banners.count, () => "info")] : []),
  ];
  return stats.length ? (
    <div className="board-figures">
      <AdminStats stats={stats} label={t("admin:board.figures")} />
    </div>
  ) : null;
}
