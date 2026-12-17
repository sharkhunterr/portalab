import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../../../api/client";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { PULSE_KEY, type PulseChoice, type ServerPulseData } from "./serverPulse";
import { BottomSheet } from "./ui";

/**
 * Which servers the status sheet shows, for everyone: a switch each (all off: no « Servers » at all — the
 * administrator still finds this button there). Saved at once, for the whole portal.
 */
export default function ServerChooser({ choices, onClose }: { choices: PulseChoice[]; onClose: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (hidden: string[]) =>
      (await api.PUT("/api/v1/infrastructure/pulse/hidden", { body: { hidden } })).data,
    onMutate: (hidden) =>
      // the switch moves at once; the sheet's servers follow when the server answers
      client.setQueryData<ServerPulseData>(PULSE_KEY, (data) =>
        data
          ? {
              ...data,
              servers: (data.servers ?? []).map((s) => ({ ...s, shown: !hidden.includes(s.service_id) })),
            }
          : data,
      ),
    onSettled: () => void client.invalidateQueries({ queryKey: PULSE_KEY }),
  });
  const current = choices; // follows the cache: the section passes its latest
  const toggle = (id: string, shown: boolean) =>
    save.mutate(current.filter((s) => (s.service_id === id ? !shown : !s.shown)).map((s) => s.service_id));
  return (
    <BottomSheet
      label={t("media:center.status.chooseServers")}
      title={t("media:center.status.chooseServers")}
      onClose={onClose}
    >
      <div className="mc-chooser">
        <p className="mc-chooser__hint">{t("media:center.status.chooseServersHint")}</p>
        {current.map((server) => (
          <label key={server.service_id} className="mc-switch">
            <span>
              <strong>{server.name}</strong>
            </span>
            <input
              type="checkbox"
              checked={server.shown}
              disabled={save.isPending}
              onChange={(event) => toggle(server.service_id, event.target.checked)}
            />
          </label>
        ))}
        {save.isError ? (
          <p className="mc-error" role="alert">
            {save.error instanceof ApiError ? save.error.message : t("admin:announce.failed")}
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}
