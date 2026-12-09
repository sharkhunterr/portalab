import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../../api/client";
import type { components } from "../../api/generated/schema";
import { Button } from "../../design-system/components/Button";
import { SelectField, TextField } from "../../design-system/components/Field";
import { useFormat } from "../../i18n/format/useFormat";
import { useT } from "../../i18n/hooks/useT";
import { SettingsCard } from "../account/SettingsKit";
import { useHasPermission } from "../authz/useMyPermissions";

type Token = components["schemas"]["ApiTokenOut"];
type Created = components["schemas"]["ApiTokenCreatedOut"];

const KEY = ["identity", "me", "api-tokens"] as const;
const DAYS = ["7", "30", "90", "365", "never"] as const;

/**
 * Issue 585: an administrator's personal API tokens — a script or a diagnosis calls the API as them with
 * ``Authorization: Bearer``. Read-only or full, an expiry, shown once (only its fingerprint is kept), revoked
 * in one click; the last use is dated.
 */
export function ApiTokensSection() {
  const allowed = useHasPermission("users.manage");
  return allowed ? <ApiTokens /> : null;
}

function ApiTokens() {
  const t = useT();
  const format = useFormat();
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [scope, setScope] = useState<"read" | "full">("read");
  const [days, setDays] = useState<(typeof DAYS)[number]>("30");
  const [shown, setShown] = useState<Created | null>(null);
  const tokens = useQuery({
    queryKey: KEY,
    queryFn: async () => ((await api.GET("/api/v1/me/api-tokens")).data ?? []) as Token[],
  });
  const create = useMutation({
    mutationFn: async () =>
      (
        await api.POST("/api/v1/me/api-tokens", {
          body: { name, scope, days: days === "never" ? null : (Number(days) as 7 | 30 | 90 | 365) },
        })
      ).data as Created,
    onSuccess: (created) => {
      setShown(created);
      setName("");
      void client.invalidateQueries({ queryKey: KEY });
    },
  });
  const revoke = useMutation({
    mutationFn: async (id: string) =>
      api.DELETE("/api/v1/me/api-tokens/{token_id}", { params: { path: { token_id: id } } }),
    onSettled: () => void client.invalidateQueries({ queryKey: KEY }),
  });
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) create.mutate();
  };
  return (
    <SettingsCard icon="key" title={t("account:apiTokens.title")} hint={t("account:apiTokens.hint")}>
      {shown ? (
        <div className="api-token__shown" role="status">
          <p>{t("account:apiTokens.shownOnce")}</p>
          <input
            readOnly
            className="api-token__value"
            aria-label={`${t("account:apiTokens.value")} — ${shown.name}`}
            value={shown.token}
            onFocus={(e) => e.currentTarget.select()}
          />
          <Button variant="secondary" onClick={() => setShown(null)}>
            {t("account:apiTokens.done")}
          </Button>
        </div>
      ) : null}
      <ul className="account-sessions">
        {(tokens.data ?? []).map((token) => (
          <li key={token.id}>
            <div>
              <strong>{token.name}</strong>
              <span className="settings-muted">
                {token.prefix}… · {t(`account:apiTokens.scope.${token.scope}`)} ·{" "}
                {token.expires_at
                  ? t("account:apiTokens.expires", { when: format.dateTime(token.expires_at) })
                  : t("account:apiTokens.noExpiry")}
                {" · "}
                {token.last_used_at
                  ? t("account:apiTokens.lastUsed", { when: format.dateTime(token.last_used_at) })
                  : t("account:apiTokens.neverUsed")}
              </span>
            </div>
            <Button
              variant="danger"
              disabled={revoke.isPending}
              aria-label={`${t("account:apiTokens.revoke")} — ${token.name}`}
              onClick={() => revoke.mutate(token.id)}
            >
              {t("account:apiTokens.revoke")}
            </Button>
          </li>
        ))}
      </ul>
      <form className="api-token__form" onSubmit={submit}>
        <TextField
          label={t("account:apiTokens.name")}
          value={name}
          maxLength={80}
          onChange={(e) => setName(e.currentTarget.value)}
        />
        <SelectField
          label={t("account:apiTokens.scopeLabel")}
          value={scope}
          onChange={(e) => setScope(e.currentTarget.value as "read" | "full")}
        >
          <option value="read">{t("account:apiTokens.scope.read")}</option>
          <option value="full">{t("account:apiTokens.scope.full")}</option>
        </SelectField>
        <SelectField
          label={t("account:apiTokens.daysLabel")}
          value={days}
          onChange={(e) => setDays(e.currentTarget.value as (typeof DAYS)[number])}
        >
          {DAYS.map((d) => (
            <option key={d} value={d}>
              {d === "never"
                ? t("account:apiTokens.noExpiry")
                : t("account:apiTokens.days", { count: Number(d) })}
            </option>
          ))}
        </SelectField>
        <div className="settings-actions">
          <Button type="submit" disabled={!name.trim() || create.isPending}>
            {t("account:apiTokens.create")}
          </Button>
        </div>
        {create.isError ? (
          <p role="alert" className="settings-muted">
            {t("account:apiTokens.refused")}
          </p>
        ) : null}
      </form>
    </SettingsCard>
  );
}
