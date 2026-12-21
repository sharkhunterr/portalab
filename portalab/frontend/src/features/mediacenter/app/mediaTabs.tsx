import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useRequestActions } from "../../media/api";
import { type RequestQuota, requestsLeft, useRequestQuota } from "../../media/discover/api";
import {
  GROUP_OF,
  posterOf,
  type RequestCard,
  type SoonCard,
  useRequestList,
  useSoon,
} from "../../media/requests/api";
import { KindFilters, useTicked } from "./kindFilters";
import { Empty, Fab, Ghosts, Item, Pill, Screen, useAgo, useAllowed } from "./kit";
import { BottomSheet, Chips, Progress, useApp } from "./ui";

/**
 * My media requests in the phone app (issue 548): what is coming soon (and how far it got), then every request by
 * where it stands — waiting, on its way, there, declined — a pending one cancelled after a word of confirmation;
 * how many I may still ask for; asking for a title is one tap away (the search finds what the library lacks).
 */
type Group = "all" | "soon" | "pending" | "approved" | "available" | "declined";
const GROUPS: Group[] = ["all", "soon", "approved", "pending", "available", "declined"];
const TONE: Record<string, string> = {
  pending: "info",
  approved: "warning",
  available: "success",
  declined: "critical",
};

export function RequestsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const { open } = useApp();
  const ago = useAgo();
  const list = useRequestList();
  const soon = useSoon();
  const quota = useRequestQuota();
  const { cancel } = useRequestActions();
  // the group lives in the address: « Me » opens the requests on their way (?group=approved)
  const [params, setParams] = useSearchParams();
  const askedGroup = params.get("group") as Group | null;
  const group: Group = askedGroup && GROUPS.includes(askedGroup) ? askedGroup : "all";
  const setGroup = (value: Group) => setParams(value === "all" ? {} : { group: value }, { replace: true });
  const [asked, setAsked] = useState<RequestCard | null>(null);
  // issue 659: the kinds ticked above, as on every page of the media tab
  const { kinds, whole } = useTicked();
  const ofKinds = (item: RequestCard) => whole || kinds.includes(item.kind);
  const all = (list.data ?? []).filter(ofKinds);
  const awaited = (soon.data ?? []).filter(ofKinds);
  const items = all.filter((item) => group === "all" || GROUP_OF[item.state] === group);
  const coming = awaited.slice(0, group === "soon" ? 30 : 6);
  // as on the portal's list: how many in each group, on its chip
  const count = (g: Group) =>
    g === "all"
      ? all.length
      : g === "soon"
        ? awaited.length
        : all.filter((item) => GROUP_OF[item.state] === g).length;
  const shown = GROUPS.filter((g) => g === "all" || count(g) > 0 || g === group);
  const go = (item: RequestCard) => {
    if (item.id) open({ id: item.id });
    else if (item.route) navigate(item.route);
  };
  return (
    <Screen
      title={t("media:center.dock.media")}
      scrolled={scrolled}
      top={
        <>
          <MediaTabs />
          <KindFilters />
          <Chips
            label={t("media:requests.title")}
            value={group}
            onChange={setGroup}
            options={shown.map((g) => ({
              value: g,
              label: `${g === "all" ? t("media:center.chip.all") : g === "soon" ? t("media:center.requests.soon") : t(`media:center.requests.group.${g}`)}${list.data ? ` · ${count(g)}` : ""}`,
            }))}
          />
        </>
      }
    >
      <Quota quota={quota.data} />
      {coming.length && (group === "all" || group === "soon") ? (
        <section className="mc-settings" aria-label={t("media:center.requests.soon")}>
          <h2 className="mc-row__title">{t("media:center.requests.soon")}</h2>
          <ul>
            {coming.map((item) => (
              <Item
                key={`soon-${item.request_id}`}
                art={posterOf(item)}
                icon="film"
                title={item.title}
                subtitle={<SoonLine item={item} />}
                onClick={() => go(item)}
              />
            ))}
          </ul>
        </section>
      ) : null}
      {group === "soon" ? (
        coming.length ? null : (
          <Empty icon="clock" title={t("media:center.requests.noneSoon")} />
        )
      ) : list.isPending ? (
        <Ghosts count={5} />
      ) : !items.length ? (
        <Empty
          icon="inbox"
          title={t("media:requests.empty")}
          action={
            <button
              type="button"
              className="mc-button mc-button--primary"
              onClick={() => navigate("/app/search", { viewTransition: true })}
            >
              <Icon name="plus" size={18} />
              {t("media:requests.new")}
            </button>
          }
        />
      ) : (
        <section className="mc-settings" aria-label={t("media:requests.title")}>
          <ul>
            {items.map((item) => (
              <Item
                key={item.request_id}
                art={posterOf(item)}
                icon="film"
                title={item.title}
                subtitle={
                  <span className="mc-request-line">
                    <Pill tone={TONE[GROUP_OF[item.state] ?? "pending"]}>
                      {t(`media:requests.state.${item.state}`)}
                    </Pill>
                    <span>{ago(item.requested_at)}</span>
                    {typeof item.progress === "number" && item.state !== "available" ? (
                      <Progress percent={item.progress > 1 ? item.progress : item.progress * 100} />
                    ) : null}
                  </span>
                }
                onClick={() => go(item)}
                trailing={
                  item.state === "pending" ? (
                    <button
                      type="button"
                      className="mc-icon-button mc-icon-button--small"
                      aria-label={`${t("media:requests.cancel")} — ${item.title}`}
                      onClick={() => setAsked(item)}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  ) : undefined
                }
              />
            ))}
          </ul>
        </section>
      )}
      <Fab
        icon="plus"
        label={t("media:requests.new")}
        onClick={() => navigate("/app/search", { viewTransition: true })}
      />
      {asked ? (
        <BottomSheet
          label={t("media:center.requests.cancelTitle")}
          title={t("media:center.requests.cancelTitle")}
          onClose={() => setAsked(null)}
          footer={
            <div className="mc-bsheet__buttons" data-even>
              <button type="button" className="mc-button" onClick={() => setAsked(null)}>
                {t("media:center.requests.keep")}
              </button>
              <button
                type="button"
                className="mc-button mc-button--primary"
                disabled={cancel.isPending}
                onClick={() =>
                  cancel.mutate(asked.request_id, {
                    onSettled: () => setAsked(null),
                  })
                }
              >
                <Icon name={cancel.isPending ? "spinner" : "close"} size={18} />
                {t("media:requests.cancel")}
              </button>
            </div>
          }
        >
          <p className="mc-muted">{t("media:center.requests.cancelHint", { title: asked.title })}</p>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

function SoonLine({ item }: { item: SoonCard }) {
  const t = useT();
  const ago = useAgo();
  const percent =
    typeof item.progress === "number" ? (item.progress > 1 ? item.progress : item.progress * 100) : 0;
  return (
    <span className="mc-request-line">
      <Pill tone={item.phase === "failed" || item.phase === "warning" ? "critical" : "info"}>
        {t(`media:center.requests.phase.${item.phase}`)}
      </Pill>
      {item.eta ? <span>{ago(item.eta)}</span> : item.release_at ? <span>{ago(item.release_at)}</span> : null}
      {percent ? <Progress percent={percent} /> : null}
    </span>
  );
}

/** How many requests are left (films and series apart when the service tells). */
function Quota({ quota }: { quota: RequestQuota | undefined }) {
  const t = useT();
  const allowed = useAllowed();
  if (!quota || !allowed("media.requests")) return null;
  const movies = requestsLeft(quota, "movie");
  const series = requestsLeft(quota, "series");
  const left =
    movies === null && series === null
      ? t("media:quota.unlimited")
      : movies !== null && series !== null && movies !== series
        ? t("media:quota.both", { movies, series })
        : t("media:requests.quota", { count: movies ?? series ?? 0 });
  return (
    <div className="mc-quota" role="status">
      <Icon name="ticket" size={18} />
      <span>
        <strong>{t("media:quota.title")}</strong>
        <small>{left}</small>
      </span>
    </div>
  );
}

/** The media tab's pages as a segmented choice under its title: the shelves, discover, the library, my requests —
 */
export function MediaTabs() {
  const t = useT();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const allowed = useAllowed();
  const pages = [
    { path: "/app/media", label: t("media:center.media.home") },
    { path: "/app/discover", label: t("media:center.dock.discover") },
    { path: "/app/library", label: t("media:center.dock.library") },
    ...(allowed("media.requests")
      ? [{ path: "/app/requests", label: t("media:center.media.requestsTab") }]
      : []),
  ];
  return (
    <nav className="mc-segments" aria-label={t("media:center.dock.media")}>
      {pages.map((page) => (
        <button
          key={page.path}
          type="button"
          className="mc-segment"
          aria-current={pathname === page.path ? "page" : undefined}
          onClick={() => navigate(page.path, { replace: true, viewTransition: true })}
        >
          {page.label}
        </button>
      ))}
    </nav>
  );
}
