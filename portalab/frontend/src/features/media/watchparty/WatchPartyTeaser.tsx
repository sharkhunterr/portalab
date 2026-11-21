import { Link } from "react-router";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import { useParties } from "./api";
import { PartyLine } from "./WatchPartiesPage";
import "./watchparty.css";

/**
 * Spec 033: the door to « What are we watching? » — on the Media home and in the Games « Together »
 * section: the pitch, « New », and my open parties (what waits for me first).
 */
export function WatchPartyTeaser({ headingId, compact = false }: { headingId: string; compact?: boolean }) {
  const t = useT();
  const allowed = useHasPermission("media.watchparty.use");
  const parties = useParties(allowed);
  if (!allowed) return null;
  const open = (parties.data ?? []).filter((p) => p.state === "open").slice(0, 3);
  return (
    <section
      className="watchparty-teaser"
      aria-labelledby={headingId}
      data-compact={compact ? "" : undefined}
    >
      <span className="watchparty-teaser__art" aria-hidden="true">
        <Icon name="popcorn" size={compact ? 28 : 36} />
      </span>
      <div className="watchparty-teaser__body">
        <h2 id={headingId}>{t("media:watchparty.title")}</h2>
        <p className="media-muted">{t("media:watchparty.teaser")}</p>
        {open.length ? (
          <ul className="watchparty-lines">
            {open.map((party) => (
              <PartyLine key={party.id} party={party} />
            ))}
          </ul>
        ) : null}
        <div className="watchparty-teaser__actions">
          <Button asChild>
            <Link to="/media/watch-parties/new">
              <Icon name="plus" size={16} />
              {t("media:watchparty.new.button")}
            </Link>
          </Button>
          <Button asChild variant="ghost">
            <Link to="/media/watch-parties">{t("media:watchparty.all")}</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}
