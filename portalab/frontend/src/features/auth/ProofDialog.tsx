import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api/client";
import { Button } from "../../design-system/components/Button";
import { TextField } from "../../design-system/components/Field";
import { Dialog, DialogActions } from "../../design-system/components/Overlays";
import { useT } from "../../i18n/hooks/useT";
import { ApiError } from "../../state/regions";
import { FormMessage } from "./FormMessage";
import { setProofHandler } from "./proof";

interface Ways {
  password: boolean;
  code: boolean;
  sso: boolean;
}

/**
 * Issue 280: « Confirm it is you » — asked by a sensitive action (plugins, backups, services, outbound
 * connections) when the session's proof is older than a few minutes. The password, a code of the
 * authenticator app, or the single sign-on (which signs in again and comes back to this page: the action
 * is then done once more by hand).
 */
export function ProofDialog() {
  const t = useT();
  const [open, setOpen] = useState(false);
  const settle = useRef<((proven: boolean) => void) | null>(null);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () =>
      setProofHandler(
        () =>
          new Promise<boolean>((resolve) => {
            settle.current = resolve;
            setPassword("");
            setCode("");
            setError(null);
            setOpen(true);
          }),
      ),
    [],
  );

  const ways = useQuery({
    queryKey: ["identity", "confirm-ways"],
    enabled: open,
    staleTime: 60_000,
    queryFn: async () => (await api.GET("/api/v1/auth/confirm")).data as Ways,
  });

  function finish(proven: boolean) {
    settle.current?.(proven);
    settle.current = null;
    setOpen(false);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.POST("/api/v1/auth/confirm", {
        body: password ? { password } : { code: code.replace(/\s+/g, "") },
      });
      finish(true);
    } catch (problem) {
      setError(
        problem instanceof ApiError && problem.code === "auth.throttled"
          ? t("account:proof.throttled")
          : t("account:proof.wrong"),
      );
    } finally {
      setBusy(false);
    }
  }

  const sso = () => {
    const here = `${globalThis.location.pathname}${globalThis.location.search}`;
    globalThis.location.assign(`/api/v1/auth/oidc/start?confirm=1&next=${encodeURIComponent(here)}`);
  };
  const can = ways.data;
  const ready = Boolean(password || code.trim());
  return (
    <Dialog
      trigger={null}
      open={open}
      onOpenChange={(next) => {
        if (!next) finish(false);
      }}
      title={t("account:proof.title")}
      description={t("account:proof.hint")}
      closeLabel={t("account:proof.cancel")}
    >
      <form onSubmit={(event) => void submit(event)} className="proof-dialog" noValidate>
        {error ? <FormMessage kind="error">{error}</FormMessage> : null}
        {can?.password ? (
          <TextField
            label={t("account:proof.password")}
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        ) : null}
        {can?.code ? (
          <TextField
            label={t("account:proof.code")}
            inputMode="numeric"
            autoComplete="one-time-code"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
        ) : null}
        {can?.sso ? (
          <p>
            <Button type="button" variant="secondary" onClick={sso}>
              {t("account:proof.sso")}
            </Button>
          </p>
        ) : null}
        {can && !can.password && !can.code && !can.sso ? <p>{t("account:proof.none")}</p> : null}
        {can?.password || can?.code ? (
          <DialogActions>
            <Button type="submit" disabled={busy || !ready}>
              {t("account:proof.confirm")}
            </Button>
          </DialogActions>
        ) : null}
      </form>
    </Dialog>
  );
}
