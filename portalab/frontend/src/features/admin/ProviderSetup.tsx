import { useId, useState } from "react";
import { Button } from "../../design-system/components/Button";
import { Icon } from "../../design-system/components/Icon";
import { useT } from "../../i18n/hooks/useT";

/** The portal's side of the single sign-on, as the provider asks for it (Authentik or another OpenID Connect
 * provider): the way back, the launch address, the client's kind, the scopes, a signing key. The addresses
 * are the ones this browser reaches the portal at. */
export const CALLBACK_PATH = "/api/v1/auth/oidc/callback";
export const START_PATH = "/api/v1/auth/oidc/start";

function CopyLine({ label, value, hint }: { label: string; value: string; hint?: string }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="provider-setup__row">
      <dt>{label}</dt>
      <dd>
        <code className="provider-setup__value">{value}</code>
        <Button variant="secondary" onClick={() => void copy()} aria-label={t("admin:sso.copy", { label })}>
          <Icon name={copied ? "check" : "copy"} size={16} />
          {copied ? t("admin:sso.copied") : t("admin:sso.copyShort")}
        </Button>
        {hint ? <p className="admin-muted">{hint}</p> : null}
      </dd>
    </div>
  );
}

function Line({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="provider-setup__row">
      <dt>{label}</dt>
      <dd>
        <span className="provider-setup__value">{value}</span>
        {hint ? <p className="admin-muted">{hint}</p> : null}
      </dd>
    </div>
  );
}

export function ProviderSetup() {
  const t = useT();
  const title = useId();
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return (
    <section className="provider-setup" aria-labelledby={title}>
      <h4 id={title}>{t("admin:sso.title")}</h4>
      <p className="admin-muted">{t("admin:sso.lead")}</p>
      <dl>
        <CopyLine
          label={t("admin:sso.redirect")}
          value={`${origin}${CALLBACK_PATH}`}
          hint={t("admin:sso.redirectHint")}
        />
        <CopyLine
          label={t("admin:sso.launch")}
          value={`${origin}${START_PATH}`}
          hint={t("admin:sso.launchHint")}
        />
        <Line label={t("admin:sso.clientType")} value={t("admin:sso.clientTypeValue")} />
        <Line label={t("admin:sso.scopes")} value="openid email profile" hint={t("admin:sso.scopesHint")} />
        <Line
          label={t("admin:sso.signingKey")}
          value={t("admin:sso.signingKeyValue")}
          hint={t("admin:sso.signingKeyHint")}
        />
        <Line
          label={t("admin:sso.subject")}
          value={t("admin:sso.subjectValue")}
          hint={t("admin:sso.subjectHint")}
        />
        <Line
          label={t("admin:sso.issuer")}
          value={t("admin:sso.issuerValue")}
          hint={t("admin:sso.issuerHint")}
        />
      </dl>
      <p className="provider-setup__note">
        <Icon name="info" size={16} />
        {t("admin:sso.addressNote")}
      </p>
    </section>
  );
}
