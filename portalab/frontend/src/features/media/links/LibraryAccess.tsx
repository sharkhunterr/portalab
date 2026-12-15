import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { api } from "../../../api/client";
import type { components } from "../../../api/generated/schema";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { ApiError } from "../../../state/regions";
import { SettingsCard } from "../../account/SettingsKit";
import { LINKS_KEY } from "../api";
import "./library-access.css";

/** Issue 586: the member's own access to each library that offers a sign-in (Grimmory). */
export type LibraryAccess = components["schemas"]["LibraryAccessOut"];
export const LIBRARY_ACCESS_KEY = ["media", "library-access"];

export function useLibraryAccess(enabled = true) {
  return useQuery({
    queryKey: LIBRARY_ACCESS_KEY,
    enabled,
    retry: false, // reading switched off, or not allowed: no card
    staleTime: 30_000,
    queryFn: async () => (await api.GET("/api/v1/media/library-access")).data ?? [],
  });
}

/** Whether the member has something to do for this library: sign in (again), unless it is theirs already. */
export function toSignIn(access: LibraryAccess): boolean {
  return access.state !== "linked" && !access.service_account && (access.required || !!access.linked_account);
}

/**
 * « My library accounts » (issue 586): the member signs in once with their own account on the library; their
 * reading position and their sessions are then theirs there too. The password goes to the library and is
 * never kept by the portal.
 */
export function LibraryAccessCard() {
  const t = useT();
  const access = useLibraryAccess();
  if (!access.data?.length) return null;
  return (
    <SettingsCard icon="book" title={t("media:access.title")} hint={t("media:access.hint")}>
      <LibraryAccessList />
    </SettingsCard>
  );
}

/** The libraries' sign-ins — ``only`` some of them (the welcome: those with something to do). */
export function LibraryAccessList({ only }: { only?: readonly string[] }) {
  const access = useLibraryAccess();
  const shown = (access.data ?? []).filter((a) => !only || only.includes(a.service_id));
  if (!shown.length) return null;
  return (
    <ul className="settings-list">
      {shown.map((item) => (
        <AccessRow key={item.service_id} access={item} />
      ))}
    </ul>
  );
}

function problem(error: unknown, t: ReturnType<typeof useT>, service: string): string {
  if (!(error instanceof ApiError)) return t("media:access.failed");
  if (error.code === "media.access_refused") return t("media:access.refused", { service });
  if (error.code === "media.access_throttled") {
    const seconds = Number(error.extensions.retry_after ?? 0);
    return t("media:access.throttled", { minutes: Math.max(1, Math.ceil(seconds / 60)) });
  }
  if (error.code === "media.access_wrong_account") {
    const linked = error.extensions.linked_username;
    return linked ? t("media:access.wrongAccount", { account: String(linked) }) : t("media:access.taken");
  }
  return t("media:access.failed");
}

function AccessRow({ access }: { access: LibraryAccess }) {
  const t = useT();
  const client = useQueryClient();
  // the account it was signed in with first (issue 631: signing in again is the password alone)
  const [username, setUsername] = useState(access.linked_username ?? access.username ?? "");
  const [password, setPassword] = useState("");
  const row = useRef<HTMLLIElement>(null);
  const [params] = useSearchParams();
  const wanted = params.get("reconnect") === access.service_id && access.state !== "linked";
  useEffect(() => {
    // issue 631: the « access expired » notice opens this library's sign-in, its password at hand
    if (!wanted) return;
    row.current?.scrollIntoView?.({ block: "center" });
    row.current?.querySelector<HTMLInputElement>('input[type="password"]')?.focus();
  }, [wanted]);
  const path = { params: { path: { service_id: access.service_id } } };
  const refresh = () => {
    client.invalidateQueries({ queryKey: LIBRARY_ACCESS_KEY });
    client.invalidateQueries({ queryKey: LINKS_KEY }); // signing in confirms the link to the account
  };
  const signIn = useMutation({
    mutationFn: async () =>
      (
        await api.POST("/api/v1/media/library-access/{service_id}", {
          ...path,
          body: { username: username.trim(), password },
        })
      ).data,
    onSettled: () => setPassword(""), // never kept in the page longer than the request
    onSuccess: refresh,
  });
  const forget = useMutation({
    mutationFn: async () => {
      await api.DELETE("/api/v1/media/library-access/{service_id}", path);
    },
    onSuccess: refresh,
  });
  const name = access.service_name ?? "Grimmory";
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() && password) signIn.mutate();
  };
  const linked = access.state === "linked";
  return (
    <li className="library-access" ref={row}>
      <span className="linked-service" aria-hidden="true">
        <Icon name="book" size={18} />
      </span>
      <span className="settings-list__text">
        <strong>{name}</strong>
        <span>
          {access.service_account
            ? t("media:access.serviceAccount")
            : linked
              ? t("media:access.linked", { username: access.username ?? "?" })
              : access.state === "expired"
                ? t("media:access.expired")
                : access.required
                  ? t("media:access.required")
                  : t("media:access.none")}
        </span>
      </span>
      <span className="settings-pill" data-tone={linked || access.service_account ? "ok" : undefined}>
        <Icon name={linked || access.service_account ? "check" : "lock"} size={12} />
        {t(`media:access.state.${access.service_account ? "linked" : access.state}`)}
      </span>
      {linked ? (
        <Button variant="secondary" onClick={() => forget.mutate()} disabled={forget.isPending}>
          {t("media:access.forget")}
        </Button>
      ) : access.service_account ? null : (
        <form className="library-access__form" onSubmit={submit}>
          <TextField
            label={t("media:access.username")}
            value={username}
            autoComplete="username"
            maxLength={128}
            onChange={(e) => setUsername(e.target.value)}
            required
          />
          <TextField
            label={t("media:access.password")}
            type="password"
            value={password}
            autoComplete="current-password"
            maxLength={512}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <Button type="submit" disabled={signIn.isPending || !username.trim() || !password}>
            <Icon name="lock" size={16} />
            {t("media:access.signIn", { service: name })}
          </Button>
          <p className="settings-muted library-access__note">{t("media:access.note", { service: name })}</p>
          {signIn.isError ? (
            <p className="settings-muted" role="alert">
              {problem(signIn.error, t, name)}
            </p>
          ) : null}
        </form>
      )}
    </li>
  );
}
