import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import "./live-channels.css";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";

type Channel = components["schemas"]["LiveChannelAdminOut"];
const KEY = "media.livetv.hiddenChannels";

/**
 * Issue 553 — Settings → Media: which of the media server's live TV channels members are offered. Each
 * channel ticked is shown (in the Media page, the guide, the apps); unticked, it is left out and cannot be
 * tuned in the portal.
 */
export function LiveChannelsSettings() {
  const t = useT();
  const client = useQueryClient();
  const channels = useQuery({
    queryKey: ["admin", "media", "live"],
    queryFn: async () => ((await api.GET("/api/v1/admin/media/live/channels")).data ?? []) as Channel[],
  });
  const save = useMutation({
    mutationFn: async (hidden: string[]) => {
      await api.PUT("/api/v1/admin/config", {
        body: {
          changes: [{ key: KEY, value: hidden, scope: "global", scope_ref: "", unset: false }],
          reason: "",
        },
      });
    },
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["admin", "media", "live"] });
      void client.invalidateQueries({ queryKey: ["admin", "config"] });
      void client.invalidateQueries({ queryKey: ["media", "live"] });
    },
  });
  const list = channels.data ?? [];
  const toggle = (channel: Channel) => {
    const hidden = list.filter((c) => (c.key === channel.key ? c.shown : !c.shown)).map((c) => c.key);
    save.mutate(hidden);
  };
  return (
    <section className="settings-explorer__section live-channels-settings">
      <h3>
        <Icon name="tv" size={18} /> {t("admin:liveChannels.title")}
      </h3>
      <p className="admin-muted">{t("admin:liveChannels.hint")}</p>
      {channels.isSuccess && list.length === 0 ? (
        <p className="admin-muted">{t("admin:liveChannels.none")}</p>
      ) : null}
      {list.length ? (
        <ul className="live-channels-settings__list">
          {list.map((channel) => (
            <li key={channel.key}>
              <label>
                <input
                  type="checkbox"
                  checked={channel.shown}
                  disabled={save.isPending}
                  onChange={() => toggle(channel)}
                />
                {channel.logo ? (
                  <img
                    src={`/api/v1/media/live/image?ref=${encodeURIComponent(channel.logo)}`}
                    alt=""
                    loading="lazy"
                  />
                ) : null}
                <span>
                  <strong>{channel.number}</strong> {channel.name}
                </span>
              </label>
            </li>
          ))}
        </ul>
      ) : null}
      {save.isError ? <p role="alert">{t("admin:config.failed")}</p> : null}
    </section>
  );
}
