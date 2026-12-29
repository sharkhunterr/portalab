import "./mediacenter.css";
import { lazy, Suspense } from "react";
import { Link } from "react-router";
import { FunctionalState } from "../../design-system/state/FunctionalState";
import { useT } from "../../i18n/hooks/useT";
import { AppShell } from "./app/AppShell";
import { useMediaAppsOpen } from "./apps";
import type { Variant } from "./shared";

// a phone never loads the television's screens
const TvApp = lazy(() => import("./tv/TvApp"));

/**
 * POC « Media Center » (issue 548): the library as a living room screen (``tv``: a remote's arrows and OK, see
 * ``tv/TvApp``) or as a phone app (``app``: see ``app/AppShell``). Both read the same shelves; a title opens its
 * page, whose first button plays it the way its kind calls for.
 */
export default function MediaCenter({ variant }: { variant: Variant }) {
  const t = useT();
  // issue 548: the apps are a beta the administrator opens (Settings → Media) — closed, they are not opened
  const open = useMediaAppsOpen();
  if (open === undefined) return <FunctionalState state="loading" />;
  if (!open)
    return (
      <div className="mc-closed">
        <FunctionalState state="unavailable" label={t("shell:beta.closed")} />
        <Link to="/" className="ds-button ds-button--secondary">
          {t("shell:beta.backToPortal")}
        </Link>
      </div>
    );
  if (variant === "app") return <AppShell />;
  return (
    <Suspense fallback={<div className="mc" data-variant="tv" aria-busy="true" />}>
      <TvApp />
    </Suspense>
  );
}
