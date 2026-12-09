import { useT } from "../../../i18n/hooks/useT";

/** Issue 583: how the new members are made — simply created (active at once, nothing sent) or invited
 * (an activation link, e-mailed when the portal sends e-mails). */
export function CreationMode({ invite, onChange }: { invite: boolean; onChange: (invite: boolean) => void }) {
  const t = useT();
  return (
    <fieldset className="creation-mode">
      <legend>{t("admin:accounts.mode.legend")}</legend>
      <label>
        <input type="radio" name="creation-mode" checked={!invite} onChange={() => onChange(false)} />
        <span>
          <strong>{t("admin:accounts.mode.create")}</strong>
          <span className="admin-muted">{t("admin:accounts.mode.createHint")}</span>
        </span>
      </label>
      <label>
        <input type="radio" name="creation-mode" checked={invite} onChange={() => onChange(true)} />
        <span>
          <strong>{t("admin:accounts.mode.invite")}</strong>
          <span className="admin-muted">{t("admin:accounts.mode.inviteHint")}</span>
        </span>
      </label>
    </fieldset>
  );
}
