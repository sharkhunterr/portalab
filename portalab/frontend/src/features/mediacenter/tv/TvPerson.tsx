import { useRef, useState } from "react";
import { useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { type MediaCard, usePerson } from "../../media/api";
import { useFollows, useFollowToggle } from "../../media/feed/api";
import { useSpatialNav } from "../spatial";
import { useTvKinds } from "./kinds";
import { useReveal, useTvBack, useTvPlace } from "./nav";
import { Backdrop, Cards, TextDialog } from "./parts";

const LONG_TEXT = 420;

/** A person on the TV (issue 672): their portrait, who they are, and their titles of the library by role. */
export function TvPerson() {
  const t = useT();
  const format = useFormat();
  const { name = "" } = useParams();
  const root = useRef<HTMLDivElement>(null);
  const back = useTvBack();
  const kinds = useTvKinds();
  const person = usePerson(name);
  const follows = useFollows();
  const follow = useFollowToggle();
  const [reading, setReading] = useState(false);
  const reveal = useReveal(root, 0.12);
  useSpatialNav(root, { enabled: !reading, onBack: back, reveal });
  useTvPlace(root, "[data-nav]", reveal);
  const data = person.data;
  if (person.isError)
    return (
      <div ref={root} className="mc tv-page" data-variant="tv">
        <p className="mc-muted">{t("media:center.person.failed")}</p>
        <button type="button" data-nav className="mc-button" onClick={back}>
          {t("media:center.back")}
        </button>
      </div>
    );
  if (!data) return <div ref={root} className="mc tv-page" data-variant="tv" aria-busy="true" />;
  const following = Boolean(follows.data?.some((f) => f.kind === "person" && f.ref === data.name));
  const profile = data.profile;
  const biography = profile?.biography ?? "";
  // a plain day, not a moment: told as written, whatever the time zone
  const day = (iso: string) => format.date(new Date(`${iso.slice(0, 10)}T12:00:00`), "long");
  const facts = [
    profile?.birthday
      ? t("media:person.born", { date: day(profile.birthday), place: profile.place_of_birth || "none" })
      : null,
    profile?.deathday ? t("media:person.died", { date: day(profile.deathday) }) : null,
  ].filter((fact): fact is string => Boolean(fact));
  return (
    <div ref={root} className="mc tv-page tv-who" data-variant="tv">
      <Backdrop src={data.portrait ?? null} blur />
      <header className="tv-who__head" data-block="head" data-row="head">
        <span className="tv-who__portrait" aria-hidden="true">
          {data.portrait ? <img src={data.portrait} alt="" /> : <Icon name="user" size={72} />}
        </span>
        <div>
          <h1 className="tv-page__title">{data.name}</h1>
          <p className="mc-facts">
            {data.roles.map((role) => (
              <span key={role}>{t(`search:role.${role}`)}</span>
            ))}
            <span>{t("media:person.subtitle", { count: data.titles })}</span>
          </p>
          {facts.map((fact) => (
            <p key={fact} className="mc-muted">
              {fact}
            </p>
          ))}
          {biography ? <p className="tv-who__bio">{biography}</p> : null}
          <div className="tv-title__actions">
            {biography.length > LONG_TEXT ? (
              <button
                type="button"
                data-nav
                data-id="bio"
                className="mc-button"
                onClick={() => setReading(true)}
              >
                <Icon name="book-open" size={20} />
                {t("media:person.readMore")}
              </button>
            ) : null}
            <button
              type="button"
              data-nav
              data-id="follow"
              className="mc-button"
              aria-pressed={following}
              onClick={() => follow.mutate({ kind: "person", ref: data.name, on: !following })}
            >
              <Icon name={following ? "bell-ring" : "bell"} size={20} />
              {t(following ? "media:follow.following" : "media:follow.follow")}
            </button>
          </div>
        </div>
      </header>
      {data.credits.map((credit) => (
        <Cards
          key={credit.role}
          title={t(`media:person.section.${credit.role}`)}
          cards={(credit.items as MediaCard[]).filter((card) => kinds.shows(card.kind))}
        />
      ))}
      {reading ? <TextDialog title={data.name} text={biography} onClose={() => setReading(false)} /> : null}
    </div>
  );
}
