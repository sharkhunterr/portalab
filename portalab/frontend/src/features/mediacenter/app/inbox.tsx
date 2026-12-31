import { type PointerEvent as ReactPointerEvent, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import {
  type CenterFilter,
  type NotificationItem,
  useNotificationActions,
  useNotifications,
  useUnreadCount,
} from "../../notifications/api";
import { lookOf } from "../../notifications/presentation";
import { Rewards } from "../../notifications/Rewards";
import { Empty, Ghosts, Screen, useAgo, useGo } from "./kit";
import { BottomSheet, Chips, Sentinel } from "./ui";

/**
 * The bell and my notifications in the phone app (issue 548): the bell in every top bar, the count of what I have
 * not read on it; the list grouped by day, the newest first. A tap opens what a notification is about — in the
 * app when it has the screen — and marks it read; a finger sliding it to the left archives it (its « … » button
 * does the same, and more, for whoever does not swipe); « all read » at once.
 */
export function Bell() {
  const t = useT();
  const navigate = useNavigate();
  const unread = useUnreadCount().data ?? 0;
  return (
    <button
      type="button"
      className="mc-icon-button mc-bell"
      aria-label={
        unread
          ? `${t("notifications:center.title")} — ${t("notifications:center.unread", { count: unread })}`
          : t("notifications:center.title")
      }
      onClick={() => navigate("/app/notifications", { viewTransition: true })}
    >
      <Icon name="bell" size={20} />
      {unread ? (
        <span key={unread} className="mc-bell__count" aria-hidden="true">
          {unread > 99 ? "99+" : unread}
        </span>
      ) : null}
    </button>
  );
}

const FILTERS: Array<{ key: "all" | "unread" | "alerts" | "archived"; filter: CenterFilter }> = [
  { key: "all", filter: {} },
  { key: "unread", filter: { unread: true } },
  { key: "alerts", filter: { kind: "alert" } },
  { key: "archived", filter: { archived: true } },
];
type Day = "today" | "yesterday" | "week" | "earlier";

function dayOf(iso: string): Day {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const time = Date.parse(iso);
  if (time >= start) return "today";
  if (time >= start - 86_400_000) return "yesterday";
  if (time >= start - 6 * 86_400_000) return "week";
  return "earlier";
}

export function NotificationsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const go = useGo();
  const [tab, setTab] = useState<(typeof FILTERS)[number]["key"]>("all");
  const filter = FILTERS.find((f) => f.key === tab)?.filter ?? {};
  const query = useNotifications(filter);
  const actions = useNotificationActions();
  const unread = useUnreadCount().data ?? 0;
  const [menu, setMenu] = useState<NotificationItem | null>(null);
  const items = (query.data?.pages ?? []).flatMap((page) => page?.items ?? []);
  const days: Array<[Day, NotificationItem[]]> = [];
  for (const item of items) {
    const day = dayOf(item.created_at);
    const last = days[days.length - 1];
    if (last && last[0] === day) last[1].push(item);
    else days.push([day, [item]]);
  }
  const open = (item: NotificationItem) => {
    if (!item.read) actions.read.mutate(item.id);
    if (item.action_url) go(item.action_url);
  };

  return (
    <Screen
      title={t("notifications:center.title")}
      scrolled={scrolled}
      back="/app"
      top={
        <div className="mc-inbox__top">
          <Chips
            label={t("notifications:center.title")}
            value={tab}
            onChange={setTab}
            options={FILTERS.map((f) => ({ value: f.key, label: t(`notifications:center.filter.${f.key}`) }))}
          />
          {unread && tab !== "archived" ? (
            <button
              type="button"
              className="mc-icon-button"
              aria-label={t("notifications:center.markAll")}
              disabled={actions.readAll.isPending}
              onClick={() => actions.readAll.mutate()}
            >
              <Icon name="check" size={20} />
            </button>
          ) : null}
        </div>
      }
    >
      {query.isPending ? (
        <Ghosts count={6} />
      ) : !items.length ? (
        <Empty
          page
          icon={tab === "archived" ? "inbox" : "bell"}
          title={
            tab === "unread"
              ? t("notifications:panel.allRead")
              : tab === "archived"
                ? t("notifications:panel.archivedEmpty")
                : t("notifications:center.empty")
          }
        />
      ) : (
        days.map(([day, list]) => (
          <section key={day} className="mc-settings" aria-label={t(`notifications:panel.day.${day}`)}>
            <h2 className="mc-row__title">{t(`notifications:panel.day.${day}`)}</h2>
            <ul>
              {list.map((item) => (
                <Notice
                  key={item.id}
                  item={item}
                  archived={tab === "archived"}
                  onOpen={() => open(item)}
                  onMenu={() => setMenu(item)}
                  onSwipe={() =>
                    tab === "archived"
                      ? actions.bulk.mutate({ ids: [item.id], action: "unarchive" })
                      : actions.archive.mutate(item.id)
                  }
                />
              ))}
            </ul>
          </section>
        ))
      )}
      <Sentinel
        enabled={Boolean(query.hasNextPage) && !query.isFetchingNextPage}
        onVisible={() => void query.fetchNextPage()}
      />
      {menu ? (
        <BottomSheet label={menu.title} title={menu.title} onClose={() => setMenu(null)}>
          <div className="mc-options">
            {menu.action_url ? (
              <button
                type="button"
                className="mc-option mc-option--action"
                onClick={() => {
                  setMenu(null);
                  open(menu);
                }}
              >
                <Icon name="external" size={18} />
                {t("notifications:center.open")}
              </button>
            ) : null}
            {menu.read ? null : (
              <button
                type="button"
                className="mc-option mc-option--action"
                onClick={() => {
                  actions.read.mutate(menu.id);
                  setMenu(null);
                }}
              >
                <Icon name="check" size={18} />
                {t("notifications:center.read")}
              </button>
            )}
            <button
              type="button"
              className="mc-option mc-option--action"
              onClick={() => {
                if (menu.archived) actions.bulk.mutate({ ids: [menu.id], action: "unarchive" });
                else actions.archive.mutate(menu.id);
                setMenu(null);
              }}
            >
              <Icon name="inbox" size={18} />
              {menu.archived ? t("notifications:panel.unarchive") : t("notifications:center.archive")}
            </button>
            <button
              type="button"
              className="mc-option mc-option--action"
              data-tone="danger"
              onClick={() => {
                actions.remove.mutate(menu.id);
                setMenu(null);
              }}
            >
              <Icon name="trash" size={18} />
              {t("notifications:center.delete")}
            </button>
          </div>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

/** One notification: a tap opens it, a slide to the left archives it (or brings it back), « … » for the rest. */
function Notice({
  item,
  archived,
  onOpen,
  onMenu,
  onSwipe,
}: {
  item: NotificationItem;
  archived: boolean;
  onOpen: () => void;
  onMenu: () => void;
  onSwipe: () => void;
}) {
  const t = useT();
  const ago = useAgo();
  const look = lookOf(item);
  const row = useRef<HTMLLIElement>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);
  const [dx, setDx] = useState(0);
  const [gone, setGone] = useState(false);
  const swiped = useRef(false);

  const down = (event: ReactPointerEvent) => {
    if (event.pointerType === "mouse") return;
    start.current = { x: event.clientX, y: event.clientY, id: event.pointerId };
    swiped.current = false;
  };
  const move = (event: ReactPointerEvent) => {
    const from = start.current;
    if (!from || from.id !== event.pointerId) return;
    const x = event.clientX - from.x;
    const y = event.clientY - from.y;
    if (!swiped.current && Math.abs(y) > Math.abs(x)) {
      start.current = null; // the finger scrolls the list
      return;
    }
    if (Math.abs(x) > 8) swiped.current = true;
    setDx(Math.min(0, x));
  };
  const up = () => {
    const width = row.current?.offsetWidth ?? 320;
    if (start.current && dx < -width * 0.35) {
      setGone(true);
      window.setTimeout(onSwipe, 180);
    } else setDx(0);
    start.current = null;
  };

  return (
    <li
      ref={row}
      className="mc-item mc-notice"
      data-unread={item.read ? undefined : true}
      data-tone={look.tone}
      data-gone={gone || undefined}
    >
      <span className="mc-notice__under" aria-hidden="true">
        <Icon name="inbox" size={20} />
        {archived ? t("notifications:panel.unarchive") : t("notifications:center.archive")}
      </span>
      <button
        type="button"
        className="mc-setting mc-item__main mc-notice__face"
        style={dx ? { transform: `translateX(${dx}px)`, transition: "none" } : undefined}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onClick={(event) => {
          if (swiped.current) {
            event.preventDefault();
            swiped.current = false;
            return;
          }
          onOpen();
        }}
      >
        <span className="mc-setting__icon" aria-hidden="true">
          <Icon name={look.icon} size={18} />
        </span>
        <span className="mc-item__text">
          <span className="mc-item__title">
            {item.title}
            {item.count > 1 ? <span className="mc-notice__count"> ×{item.count}</span> : null}
          </span>
          {item.subtitle ? <span className="mc-item__sub">{item.subtitle}</span> : null}
          {item.body && item.body !== item.subtitle ? (
            <span className="mc-item__sub">{item.body}</span>
          ) : null}
          <Rewards item={item} />
          <span className="mc-notice__when">{ago(item.created_at)}</span>
        </span>
        {item.read ? null : <span className="mc-item__dot" aria-hidden="true" />}
      </button>
      <span className="mc-item__trailing">
        <button
          type="button"
          className="mc-icon-button mc-icon-button--small"
          aria-label={`${t("notifications:center.more")} — ${item.title}`}
          onClick={onMenu}
        >
          <Icon name="more" size={18} />
        </button>
      </span>
    </li>
  );
}
