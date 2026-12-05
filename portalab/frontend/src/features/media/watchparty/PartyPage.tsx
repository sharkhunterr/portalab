import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Button } from "../../../design-system/components/Button";
import { TextField } from "../../../design-system/components/Field";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog, DialogActions } from "../../../design-system/components/Overlays";
import { PageHeader } from "../../../design-system/components/PageHeader";
import { Skeleton } from "../../../design-system/components/Placeholders";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { chooseProfile, useHouseholdSession, useSwitchProfile } from "../../household/api";
import { imageUrl } from "../api";
import { Poster } from "../MediaGrid";
import {
  type PartyCard,
  type PartyMatch,
  type PartyView,
  useAnswer,
  useCancelParty,
  useChangeParty,
  useCloseParty,
  useLeave,
  useParty,
} from "./api";
import { PartyDeck } from "./PartyDeck";
import { local } from "./presets";
import "./watchparty.css";

function Title({ card, likes, chosen }: { card: PartyCard; likes?: number | undefined; chosen?: boolean }) {
  const t = useT();
  return (
    <li className="watchparty-title" data-chosen={chosen ? "" : undefined}>
      <Link to={`/media/${card.id}`} className="watchparty-title__link">
        <span className="watchparty-title__poster">
          <Poster src={imageUrl(card.image_id)} kind={card.kind} mediaId={card.id} />
        </span>
        <span className="watchparty-title__text">
          <b>{card.title}</b>
          {card.year ? <small>{card.year}</small> : null}
          {likes !== undefined ? <small>{t("media:watchparty.likes", { count: likes })}</small> : null}
          {chosen ? (
            <small className="watchparty-title__one">
              <Icon name="star" size={12} />
              {t("media:watchparty.theOne")}
            </small>
          ) : null}
        </span>
      </Link>
    </li>
  );
}

/** A match just made: shown over the deck a moment, then the swiping goes on. */
function Celebration({ match, onClose }: { match: PartyMatch; onClose: () => void }) {
  const t = useT();
  return (
    <div className="watchparty-celebration" role="alert">
      <Icon name="party" size={36} />
      <p className="watchparty-celebration__title">{t("media:watchparty.match.title")}</p>
      <p>{match.card.title}</p>
      <Button onClick={onClose}>{t("media:watchparty.match.keepGoing")}</Button>
    </div>
  );
}

/** « Pass the phone »: the next person of my household swipes on this device (their PIN when they have one). */
function PassPhone({ party }: { party: PartyView }) {
  const t = useT();
  const session = useHouseholdSession();
  const switchTo = useSwitchProfile();
  const [turn, setTurn] = useState<string | null>(null);
  const people = party.participants_list.filter((p) => party.household.includes(p.id));
  if (!people.length) return null;
  const next = `/media/watch-parties/${party.id}`;
  const go = (id: string) => {
    const tile = session.data?.members.find((m) => m.id === id);
    if (tile?.needs_pin) chooseProfile(id);
    else switchTo.mutate({ user_id: id, next });
  };
  const person = people.find((p) => p.id === turn);
  return (
    <section className="watchparty-pass" aria-labelledby="wp-pass">
      <h3 id="wp-pass">
        <Icon name="smartphone" size={18} />
        {t("media:watchparty.pass.title")}
      </h3>
      <p className="media-muted">{t("media:watchparty.pass.pitch")}</p>
      <div className="watchparty-people">
        {people.map((p) => (
          <button key={p.id} type="button" className="watchparty-person" onClick={() => setTurn(p.id)}>
            <Icon name={p.finished ? "check" : "user"} size={18} />
            {p.display_name}
          </button>
        ))}
      </div>
      <Dialog
        trigger={null}
        open={person !== undefined}
        onOpenChange={(open) => !open && setTurn(null)}
        title={person ? t("media:watchparty.pass.turn", { name: person.display_name }) : ""}
        closeLabel={t("media:watchparty.cancel")}
      >
        <p>{t("media:watchparty.pass.hand")}</p>
        <DialogActions>
          <Button onClick={() => person && go(person.id)} disabled={switchTo.isPending}>
            {t("media:watchparty.pass.go", { name: person?.display_name ?? "" })}
          </Button>
        </DialogActions>
      </Dialog>
    </section>
  );
}

function Manage({ party }: { party: PartyView }) {
  const t = useT();
  const change = useChangeParty(party.id);
  const close = useCloseParty(party.id);
  const cancel = useCancelParty(party.id);
  const [when, setWhen] = useState(() => local(new Date(party.screening_at)));
  const [confirm, setConfirm] = useState(false);
  return (
    <section className="watchparty-manage" aria-labelledby="wp-manage">
      <h3 id="wp-manage">{t("media:watchparty.manage.title")}</h3>
      {party.match_list.length ? (
        <div className="watchparty-people">
          {party.match_list.map((m) => (
            <Button
              key={m.card.id}
              variant="secondary"
              onClick={() => close.mutate(m.card.id)}
              disabled={close.isPending}
            >
              <Icon name="star" size={16} />
              {t("media:watchparty.manage.close", { title: m.card.title })}
            </Button>
          ))}
        </div>
      ) : null}
      <div className="watchparty-grid">
        <TextField
          label={t("media:watchparty.when.screening")}
          type="datetime-local"
          value={when}
          onChange={(e) => setWhen(e.target.value)}
        />
        <Button
          variant="secondary"
          onClick={() => change.mutate({ screening_at: new Date(when).toISOString() })}
          disabled={change.isPending || Number.isNaN(new Date(when).getTime())}
        >
          {t("media:watchparty.manage.move")}
        </Button>
      </div>
      {change.isError ? (
        <p className="ds-field__error" role="alert">
          {t("media:watchparty.when.tooSoon")}
        </p>
      ) : null}
      <Button variant="danger" onClick={() => setConfirm(true)}>
        {t("media:watchparty.manage.cancel")}
      </Button>
      <Dialog
        trigger={null}
        open={confirm}
        onOpenChange={setConfirm}
        title={t("media:watchparty.manage.cancelTitle")}
        closeLabel={t("media:watchparty.back")}
      >
        <p>{t("media:watchparty.manage.cancelText")}</p>
        <DialogActions>
          <Button
            variant="danger"
            onClick={() => cancel.mutate(undefined, { onSuccess: () => setConfirm(false) })}
          >
            {t("media:watchparty.manage.cancel")}
          </Button>
        </DialogActions>
      </Dialog>
    </section>
  );
}

/** Spec 033: one party — the invitation to answer, the deck, the matches, the result, its management. */
export function PartyPage() {
  const t = useT();
  const format = useFormat();
  const { partyId = "" } = useParams();
  const party = useParty(partyId);
  const answer = useAnswer(partyId);
  const leave = useLeave(partyId);
  const navigate = useNavigate();
  // issue 527: declined or left, the party is no longer mine to see — back to my parties
  const gone = () => navigate("/media/watch-parties");
  const [match, setMatch] = useState<PartyMatch | null>(null);
  const [bring, setBring] = useState<string[]>([]);
  const session = useHouseholdSession();
  // a match made by someone else's swipe is celebrated too, as it comes (not the ones there on arrival)
  const known = useRef<Set<string> | null>(null);
  const matches = party.data?.match_list;
  useEffect(() => {
    if (!matches) return;
    const ids = new Set(matches.map((m) => m.card.id));
    if (known.current !== null) {
      const fresh = matches.find((m) => !known.current?.has(m.card.id));
      if (fresh) setMatch(fresh);
    }
    known.current = ids;
  }, [matches]);
  if (party.isPending) return <Skeleton shape="tile" count={1} label={t("media:watchparty.title")} />;
  if (party.isError || !party.data) {
    return (
      <div className="watchparty-page">
        <p className="media-muted">{t("media:watchparty.notFound")}</p>
        <Link to="/media/watch-parties">{t("media:watchparty.all")}</Link>
      </div>
    );
  }
  const p = party.data;
  const open = p.state === "open";
  const mine = p.me;
  const household = (session.data?.members ?? []).filter((m) => m.id !== mine.id);
  const context = t("media:watchparty.header", {
    kind: p.kind,
    at: format.dateTime(p.screening_at),
    name: p.creator.display_name,
  });
  return (
    <div className="watchparty-page">
      <PageHeader level={2} title={t(`media:watchparty.state.${p.state}`)} context={context} />
      <p className="watchparty-meta">
        <span className="watchparty-meta__item">
          <Icon name="users" size={16} />
          {t("media:watchparty.people", { count: p.participants })}
        </span>
        <span className="watchparty-meta__item">
          <Icon name="heart" size={16} />
          {p.rule_min
            ? t("media:watchparty.rule.atLeastShort", { count: p.rule_min })
            : t("media:watchparty.rule.everyone")}
        </span>
      </p>

      {open && mine.state === "invited" ? (
        <section className="watchparty-invite" aria-labelledby="wp-invite">
          <h3 id="wp-invite">{t("media:watchparty.invite.title", { name: p.creator.display_name })}</h3>
          {household.length ? (
            <fieldset className="watchparty-people" aria-label={t("media:watchparty.invite.bring")}>
              <legend>{t("media:watchparty.invite.bring")}</legend>
              {household.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  className="watchparty-person"
                  aria-pressed={bring.includes(m.id)}
                  onClick={() =>
                    setBring(bring.includes(m.id) ? bring.filter((b) => b !== m.id) : [...bring, m.id])
                  }
                >
                  <Icon name={bring.includes(m.id) ? "check" : "user"} size={18} />
                  {m.display_name}
                </button>
              ))}
            </fieldset>
          ) : null}
          <div className="watchparty-nav">
            <Button
              variant="secondary"
              onClick={() => answer.mutate({ accept: false, profiles: [] }, { onSuccess: gone })}
            >
              {t("media:watchparty.invite.decline")}
            </Button>
            <Button
              onClick={() => answer.mutate({ accept: true, profiles: bring })}
              disabled={answer.isPending}
            >
              <Icon name="party" size={16} />
              {t("media:watchparty.invite.join")}
            </Button>
          </div>
        </section>
      ) : null}

      {open && mine.state === "joined" ? (
        <section className="watchparty-swipe" aria-labelledby="wp-deck">
          <h3 id="wp-deck" className="visually-hidden">
            {t("media:watchparty.deck.title")}
          </h3>
          {match ? <Celebration match={match} onClose={() => setMatch(null)} /> : null}
          <PartyDeck
            partyId={p.id}
            onMatch={(made) => {
              known.current?.add(made.card.id);
              setMatch(made);
            }}
          />
        </section>
      ) : null}

      {p.result ? (
        <section className="watchparty-result" aria-labelledby="wp-result">
          <h3 id="wp-result">
            {p.result.matches.length
              ? t("media:watchparty.result.matches")
              : p.result.nobody
                ? t("media:watchparty.result.nobody")
                : t("media:watchparty.result.closest")}
          </h3>
          <ol className="watchparty-titles">
            {(p.result.matches.length ? p.result.matches : p.result.closest).map((x) => (
              <Title key={x.card.id} card={x.card} likes={x.likes} chosen={p.chosen?.id === x.card.id} />
            ))}
          </ol>
        </section>
      ) : p.match_list.length ? (
        <section className="watchparty-result" aria-labelledby="wp-matches">
          <h3 id="wp-matches">{t("media:watchparty.matches", { count: p.match_list.length })}</h3>
          <ol className="watchparty-titles">
            {p.match_list.map((m) => (
              <Title key={m.card.id} card={m.card} likes={m.likes} chosen={p.chosen?.id === m.card.id} />
            ))}
          </ol>
        </section>
      ) : null}

      <section className="watchparty-who" aria-labelledby="wp-who-list">
        <h3 id="wp-who-list">{t("media:watchparty.who.title")}</h3>
        <ul className="watchparty-people">
          {p.participants_list.map((person) => (
            <li key={person.id} className="watchparty-person" data-state={person.state}>
              <Icon
                name={person.finished ? "check" : person.state === "invited" ? "hourglass" : "user"}
                size={18}
              />
              {person.display_name}
              <small>
                {person.finished
                  ? t("media:watchparty.who.finished")
                  : t(`media:watchparty.who.state.${person.state}`)}
              </small>
            </li>
          ))}
        </ul>
      </section>

      {open && mine.state === "joined" ? <PassPhone party={p} /> : null}
      {p.can_manage ? <Manage party={p} /> : null}
      {open && mine.state === "joined" && !p.can_manage && p.creator.id !== mine.id ? (
        <Button variant="ghost" onClick={() => leave.mutate(undefined, { onSuccess: gone })}>
          {t("media:watchparty.leave")}
        </Button>
      ) : null}
    </div>
  );
}

export default PartyPage;
