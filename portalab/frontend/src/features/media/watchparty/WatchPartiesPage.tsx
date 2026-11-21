import { Link } from "react-router";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { PageHeader } from "../../../design-system/components/PageHeader";
import { Skeleton } from "../../../design-system/components/Placeholders";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type PartySummary, useParties } from "./api";
import "./watchparty.css";

/** One line of « my parties »: what, when, where I am — and what waits for me (an invitation, cards). */
export function PartyLine({ party }: { party: PartySummary }) {
  const t = useT();
  const format = useFormat();
  const waiting =
    party.state === "open" &&
    (party.me.state === "invited" || (party.me.state === "joined" && !party.me.finished));
  return (
    <li className="watchparty-line" data-state={party.state}>
      <Link to={`/media/watch-parties/${party.id}`}>
        <Icon name={party.kind === "series" ? "tv" : "film"} size={20} />
        <span className="watchparty-line__text">
          <b>{party.chosen ? party.chosen.title : t(`media:watchparty.kinds.${party.kind}`)}</b>
          <small>
            {format.dateTime(party.screening_at)} ·{" "}
            {t("media:watchparty.people", { count: party.participants })}
            {party.matches ? ` · ${t("media:watchparty.matches", { count: party.matches })}` : ""}
          </small>
        </span>
        {waiting ? (
          <span className="watchparty-line__badge">
            {party.me.state === "invited"
              ? t("media:watchparty.line.invited")
              : t("media:watchparty.line.left", { count: party.me.total - party.me.answered })}
          </span>
        ) : (
          <span className="watchparty-line__state">{t(`media:watchparty.state.${party.state}`)}</span>
        )}
      </Link>
    </li>
  );
}

/** Spec 033: my parties — the open ones by screening time, then the last ones closed or cancelled. */
export function WatchPartiesPage() {
  const t = useT();
  const parties = useParties();
  return (
    <div className="watchparty-page">
      <PageHeader level={2} title={t("media:watchparty.title")} context={t("media:watchparty.pitch")}>
        <Button asChild>
          <Link to="/media/watch-parties/new">
            <Icon name="plus" size={16} />
            {t("media:watchparty.new.button")}
          </Link>
        </Button>
      </PageHeader>
      {parties.isPending ? (
        <Skeleton shape="list" count={3} label={t("media:watchparty.title")} />
      ) : parties.data?.length ? (
        <ul className="watchparty-lines">
          {parties.data.map((party) => (
            <PartyLine key={party.id} party={party} />
          ))}
        </ul>
      ) : (
        <div className="watchparty-empty">
          <Icon name="popcorn" size={36} />
          <p>{t("media:watchparty.empty")}</p>
        </div>
      )}
    </div>
  );
}

export default WatchPartiesPage;
