import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { useT } from "../../../i18n/hooks/useT";
import { useLiveGuide } from "../../media/live/api";
import { LiveCard } from "../../media/live/LivePage";
import { Track } from "../shared";
import "../../media/live/live.css";

/**
 * Issue 553 — the media server's live TV channels as a row of the phone app's media tab and of the TV's
 * home: each channel with what it shows now; chosen, it plays over the whole screen (``/app/live/<key>``,
 * ``/tv/live/<key>``). Nothing when live TV is not open to the member.
 */
export function LiveRow({ variant }: { variant: "app" | "tv" }) {
  const t = useT();
  const navigate = useNavigate();
  const guide = useLiveGuide().data;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!guide?.enabled || guide.channels.length === 0) return null;
  return (
    <div className="mc-live" data-variant={variant}>
      <Track title={t("media:live.title")}>
        {guide.channels.map((channel) => (
          <LiveCard
            key={channel.key}
            channel={channel}
            now={now}
            onOpen={() => navigate(`/${variant}/live/${encodeURIComponent(channel.key)}`)}
          />
        ))}
      </Track>
    </div>
  );
}
