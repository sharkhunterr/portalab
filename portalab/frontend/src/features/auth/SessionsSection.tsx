import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../../api/client";
import type { components } from "../../api/generated/schema";
import { Button } from "../../design-system/components/Button";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { SettingsCard } from "../account/SettingsKit";

type SessionOut = components["schemas"]["SessionOut"];

const KEY = ["identity", "me", "sessions"] as const;

/** Issue 280: where the member is signed in — one session signed out, or every other one. */
export function SessionsSection() {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const sessions = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      const data = (await api.GET("/api/v1/me/sessions")).data;
      return (Array.isArray(data) ? data : []) as SessionOut[];
    },
  });
  const refresh = () => client.invalidateQueries({ queryKey: KEY });
  const one = useMutation({
    mutationFn: async (id: string) => {
      await api.DELETE("/api/v1/me/sessions/{session_id}", { params: { path: { session_id: id } } });
    },
    onSettled: refresh,
  });
  const others = useMutation({
    mutationFn: async () => {
      await api.POST("/api/v1/me/sessions/sign-out-others");
    },
    onSettled: refresh,
  });
  const list = sessions.data ?? [];
  return (
    <SettingsCard icon="monitor" title={t("account:sessions.title")} hint={t("account:sessions.hint")}>
      <ul className="account-sessions">
        {list.map((row) => (
          <li key={row.id} data-current={row.current || undefined}>
            <div>
              <strong>{row.device || t("account:sessions.unknownDevice")}</strong>
              {row.current ? (
                <span className="account-sessions__here">{t("account:sessions.here")}</span>
              ) : null}
              <span className="settings-muted">
                {t("account:sessions.lastSeen", { when: format.dateTime(row.last_seen_at) })}
                {row.network ? ` · ${row.network}` : ""}
              </span>
            </div>
            {row.current ? null : (
              <Button variant="secondary" disabled={one.isPending} onClick={() => one.mutate(row.id)}>
                {t("account:sessions.signOut")}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {list.length > 1 ? (
        <div className="settings-actions">
          <Button variant="danger" disabled={others.isPending} onClick={() => others.mutate()}>
            {t("account:sessions.signOutOthers")}
          </Button>
        </div>
      ) : null}
    </SettingsCard>
  );
}
