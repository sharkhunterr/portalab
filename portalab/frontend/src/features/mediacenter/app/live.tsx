import { useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import {
  airingName,
  type LiveAiring,
  type LiveChannel,
  onAir,
  useLiveGuide,
  useNow,
} from "../../media/live/api";
import { GuideGrid, LiveCard, LivePicture } from "../../media/live/LivePage";
import { useLength } from "../../media/live/LivePlayer";
import { Track } from "../shared";
import { Empty, Ghosts, Screen } from "./kit";
import { BottomSheet } from "./ui";
import "../../media/live/live.css";

/**
 * Issue 553 — the media server's live TV channels as a row of the phone app's media tab and of the TV's
 * home: each channel with what it shows now; chosen, it plays over the whole screen (``/app/live/<key>``,
 * ``/tv/live/<key>``). Nothing when live TV is not open to the member. Issue 663: small cards on the phone,
 * and the way to the TV guide where the other rows have « See all ».
 */
export function LiveRow({
  variant,
  onFocus,
}: {
  variant: "app" | "tv";
  /** issue 672: the channel in focus and what it shows, for the TV's banner */
  onFocus?: (channel: LiveChannel, airing: LiveAiring | undefined) => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const guide = useLiveGuide().data;
  const now = useNow();
  if (!guide?.enabled || guide.channels.length === 0) return null;
  return (
    <div className="mc-live" data-variant={variant}>
      <Track
        title={t("media:live.title")}
        more={
          variant === "app"
            ? { label: t("media:live.guide"), onMore: () => navigate("/app/live", { viewTransition: true }) }
            : undefined
        }
      >
        {guide.channels.map((channel) => (
          <LiveCard
            key={channel.key}
            channel={channel}
            now={now}
            onOpen={() => navigate(`/${variant}/live/${encodeURIComponent(channel.key)}`)}
            onFocus={onFocus ? () => onFocus(channel, onAir(channel, now).current) : undefined}
          />
        ))}
      </Track>
    </div>
  );
}

/** ``/app/live`` (issue 663): the TV guide in the phone app — the portal's grid, an airing told in a sheet. */
export function GuideView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const guide = useLiveGuide();
  const now = useNow();
  const data = guide.data;
  const [chosen, setChosen] = useState<{ channel: LiveChannel; airing: LiveAiring } | null>(null);
  const watch = (key: string) => navigate(`/app/live/${encodeURIComponent(key)}`);
  return (
    <Screen title={t("media:live.guide")} scrolled={scrolled} back="/app/media" className="mc-guidetv">
      {guide.isPending && guide.isFetching ? (
        <Ghosts count={5} />
      ) : guide.isError ? (
        <FunctionalState state="unavailable" onRetry={() => guide.refetch()} />
      ) : data?.enabled && data.channels.length ? (
        <GuideGrid
          channels={data.channels}
          now={now}
          chosen={chosen?.airing}
          onChoose={(channel, airing) => setChosen({ channel, airing })}
          onWatch={watch}
        />
      ) : (
        <Empty
          page
          icon="tv"
          title={
            data && !data.enabled
              ? t(`media:live.closed.${data.reason ?? "disabled"}`)
              : t("media:live.noChannel")
          }
        />
      )}
      {chosen ? (
        <AiringSheet
          {...chosen}
          now={now}
          onClose={() => setChosen(null)}
          onWatch={() => watch(chosen.channel.key)}
        />
      ) : null}
    </Screen>
  );
}

function AiringSheet({
  channel,
  airing,
  now,
  onClose,
  onWatch,
}: {
  channel: LiveChannel;
  airing: LiveAiring;
  now: number;
  onClose: () => void;
  onWatch: () => void;
}) {
  const t = useT();
  const format = useFormat();
  const length = useLength();
  const name = airingName(airing);
  const on = onAir(channel, now).current === airing;
  return (
    <BottomSheet
      label={name.title}
      title={name.title}
      onClose={onClose}
      footer={
        <button type="button" className="mc-button mc-button--primary" onClick={onWatch}>
          <Icon name="play" size={18} />
          {t("media:live.watchChannel", { name: channel.name })}
        </button>
      }
    >
      <div className="mc-airing">
        <span className="epg-details__picture">
          <LivePicture image={airing.image} />
        </span>
        <p className="mc-airing__when">
          {on ? <span className="live-card__on">{t("media:live.onAir")}</span> : null}
          {channel.number} · {channel.name}
        </p>
        <p className="mc-muted">
          {[
            name.sub,
            `${format.time(airing.begins_at)} – ${format.time(airing.ends_at)}`,
            length(airing),
            airing.rating,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {airing.summary ? <p>{airing.summary}</p> : null}
      </div>
    </BottomSheet>
  );
}
