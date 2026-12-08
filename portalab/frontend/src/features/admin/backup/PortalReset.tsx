import { useMutation } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { api } from "../../../api/client";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useSite } from "../../../shell/site/site";
import { ApiError } from "../../../state/regions";

/**
 * Issue 247 — starting again from scratch: everything erased but the backups, after typing the portal's name
 * and the password; the portal then restarts on its arrival wizard (``/resetting`` follows it, outside the
 * shell — the session goes with the database). Issue 568: shown with the backups, under the data page.
 */
export function PortalReset() {
  const t = useT();
  const site = useSite();
  const [confirm, setConfirm] = useState("");
  const [password, setPassword] = useState("");
  const reset = useMutation({
    mutationFn: async () => api.POST("/api/v1/admin/system/reset", { body: { confirm, password } as never }),
    onSuccess: () => globalThis.location.assign("/resetting"),
  });
  const matches = confirm.trim().toLowerCase() === site.name.trim().toLowerCase();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (matches && password) reset.mutate();
  };
  return (
    <form onSubmit={submit} className="system-reset">
      <p>{t("admin:system.reset.lead")}</p>
      <ul className="system-reset__list">
        <li>{t("admin:system.reset.erased")}</li>
        <li>{t("admin:system.reset.kept")}</li>
        <li>{t("admin:system.reset.after")}</li>
        <li>{t("admin:system.reset.slow")}</li>
      </ul>
      <p className="admin-muted">{t("admin:system.reset.backupFirstHere")}</p>
      <TextField
        label={t("admin:system.reset.confirm", { name: site.name })}
        autoComplete="off"
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
      />
      <TextField
        label={t("admin:system.reset.password")}
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      {reset.isError ? (
        <p role="alert" className="services-admin__ko">
          {reset.error instanceof ApiError ? reset.error.message : t("admin:system.reset.failed")}
        </p>
      ) : null}
      <Button type="submit" variant="danger" disabled={!matches || !password || reset.isPending}>
        <Icon name="trash" size={16} />
        {t("admin:system.reset.go")}
      </Button>
    </form>
  );
}
