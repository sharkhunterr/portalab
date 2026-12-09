import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../api/client";
import { AdminSection, KeyValues, StatusBadge, type Tone } from "../../../design-system/admin/AdminKit";
import { Button } from "../../../design-system/components/Button";
import { SelectField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useT } from "../../../i18n/hooks/useT";
import { Switch } from "../../account/SettingsKit";
import { CHANNELS, GROUPS, groupOfKey } from "../../notifications/preferences/NotificationPreferences";

/**
 * Issue 584: a member's communication as it applies to them, on their admin card — each kind of
 * notification and channel on or off, and why: the portal's default, their own choice, required, forbidden or
 * locked by the portal; their e-mail digest and whether e-mails can reach them at all. The administrator may
 * switch a channel or the digest for them (within the portal's rules; it then counts as the member's own
 * choice, which they may change again) or put the portal's settings back; the rules themselves are set in
 * Settings › Communication.
 */
type Source = "default" | "member" | "mandatory" | "disabled" | "locked";

interface MemberCommunicationData {
  categories: Array<{
    key: string;
    label_key: string;
    channels: Record<string, { enabled: boolean; source: Source }>;
  }>;
  digest: { mode: "off" | "daily" | "weekly"; own: boolean; portal?: "off" | "daily" | "weekly" };
  has_email: boolean;
  email_enabled: boolean;
  changed: number;
}

const SOURCE_TONE: Record<Source, Tone> = {
  default: "neutral",
  member: "info",
  mandatory: "warn",
  disabled: "warn",
  locked: "warn",
};

type Digest = MemberCommunicationData["digest"]["mode"] | "portal";
const FREE: ReadonlySet<Source> = new Set(["default", "member"]);

export function MemberCommunication({ userId }: { userId: string }) {
  const t = useT();
  const client = useQueryClient();
  const [onlyChanged, setOnlyChanged] = useState(false);
  const key = ["admin", "notifications", "member", userId];
  const path = { params: { path: { user_id: userId } } };
  const change = useMutation({
    mutationFn: async (body: { preferences?: Record<string, Record<string, boolean>>; digest?: Digest }) =>
      (await api.PUT("/api/v1/admin/users/{user_id}/notification-preferences", { ...path, body }))
        .data as unknown as MemberCommunicationData,
    onSuccess: (data) => client.setQueryData(key, data),
  });
  const reset = useMutation({
    mutationFn: async () =>
      (await api.DELETE("/api/v1/admin/users/{user_id}/notification-preferences", path))
        .data as unknown as MemberCommunicationData,
    onSuccess: (data) => client.setQueryData(key, data),
  });
  const query = useQuery({
    queryKey: key,
    queryFn: async () =>
      (
        await api.GET("/api/v1/admin/users/{user_id}/notification-preferences", {
          params: { path: { user_id: userId } },
        })
      ).data as unknown as MemberCommunicationData,
  });
  if (query.isPending) return <FunctionalState state="loading" />;
  if (query.isError || !query.data)
    return <FunctionalState state="unavailable" onRetry={() => query.refetch()} />;
  const data = query.data;
  const emailReach = !data.email_enabled ? "portalOff" : data.has_email ? "yes" : "noAddress";
  const groups = [...GROUPS, { key: "other", icon: "bell", prefixes: [] }]
    .map((group) => ({
      ...group,
      items: data.categories.filter(
        (c) =>
          groupOfKey(c.key) === group.key &&
          (!onlyChanged || Object.values(c.channels).some((state) => state.source === "member")),
      ),
    }))
    .filter((group) => group.items.length);
  return (
    <>
      <AdminSection title={t("admin:memberComm.title")} description={t("admin:memberComm.intro")} icon="bell">
        <KeyValues
          items={[
            {
              key: "email",
              label: t("admin:memberComm.emailReach"),
              value: (
                <StatusBadge tone={emailReach === "yes" ? "ok" : "warn"}>
                  {t(`admin:memberComm.reach.${emailReach}`)}
                </StatusBadge>
              ),
            },

            {
              key: "changed",
              label: t("admin:memberComm.changedLabel"),
              value: t("admin:memberComm.changed", { count: data.changed }),
            },
          ]}
        />
        <SelectField
          label={t("admin:memberComm.digest")}
          hint={t(data.digest.own ? "admin:memberComm.source.member" : "admin:memberComm.source.default")}
          value={data.digest.own ? data.digest.mode : "portal"}
          disabled={change.isPending}
          onChange={(event) => change.mutate({ digest: event.currentTarget.value as Digest })}
        >
          <option value="portal">
            {t("admin:memberComm.digestPortal", {
              mode: t(`notifications:preferences.digest.${data.digest.portal ?? data.digest.mode}`),
            })}
          </option>
          {(["off", "daily", "weekly"] as const).map((mode) => (
            <option key={mode} value={mode}>
              {t(`notifications:preferences.digest.${mode}`)}
            </option>
          ))}
        </SelectField>
        <div className="member-comm__actions">
          {data.changed ? (
            <Button variant="secondary" aria-pressed={onlyChanged} onClick={() => setOnlyChanged((v) => !v)}>
              <Icon name="sliders" size={16} />
              {t(onlyChanged ? "admin:memberComm.showAll" : "admin:memberComm.onlyChanged")}
            </Button>
          ) : null}
          {data.changed || data.digest.own ? (
            <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>
              {t("admin:memberComm.reset")}
            </Button>
          ) : null}
        </div>
        {change.isError || reset.isError ? (
          <p role="alert" className="admin-muted">
            {t("admin:memberComm.refused")}
          </p>
        ) : null}
      </AdminSection>
      {groups.map((group) => (
        <AdminSection
          key={group.key}
          title={t(`account:notifications.group.${group.key}`)}
          icon={group.icon}
          flush
        >
          <ul className="admin-list member-comm">
            {group.items.map((category) => {
              const label = t(category.label_key);
              return (
                <li key={category.key}>
                  <span className="admin-list__main">
                    <strong>{label}</strong>
                  </span>
                  <span className="member-comm__channels">
                    {CHANNELS.map((channel) => {
                      const state = category.channels[channel];
                      if (!state) return null;
                      return (
                        <span
                          key={channel}
                          className="member-comm__channel"
                          data-own={state.source === "member"}
                        >
                          <Switch
                            label={`${label} — ${t(`notifications:preferences.${channel}`)}`}
                            hideLabel
                            checked={state.enabled}
                            disabled={!FREE.has(state.source) || change.isPending}
                            onChange={(event) =>
                              change.mutate({
                                preferences: { [category.key]: { [channel]: event.currentTarget.checked } },
                              })
                            }
                          />
                          <span className="admin-muted">{t(`notifications:preferences.${channel}`)}</span>
                          <StatusBadge tone={SOURCE_TONE[state.source]}>
                            {t(`admin:memberComm.source.${state.source}`)}
                          </StatusBadge>
                        </span>
                      );
                    })}
                  </span>
                </li>
              );
            })}
          </ul>
        </AdminSection>
      ))}
    </>
  );
}
