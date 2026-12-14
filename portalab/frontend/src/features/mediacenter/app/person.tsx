import { type CSSProperties, type ReactNode, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { imageUrl, MediaError, type Person, usePerson } from "../../media/api";
import { metadataImage } from "../../media/detail/Enrichment";
import { useFollows, useFollowToggle } from "../../media/feed/api";
import { CardView, iconOf, Track } from "../shared";
import { TitleBackdrop } from "./backdrop";
import { AskSheet, type ChartItem } from "./charts";
import { useBack } from "./kit";
import { Chips, hueOf, useApp } from "./ui";
import "./person.css";

/**
 * A person's page in the phone app (issue 620): an actor's, a director's, a writer's, an author's, a narrator's —
 * their portrait, what they do, when and where they were born, their biography; what they are known for, their
 * titles in the library by role, and their whole filmography (or bibliography), each title told available, asked
 * for or to ask for. A title of the library opens its page in the app; one it lacks opens the sheet to ask for it.
 */
type Credit = Person["filmography"][number];
type Status = "all" | "available" | "missing";
const FIRST = 30;

/** The app's address of a person's page. */
export function appPersonPath(name: string): string {
  return `/app/person/${encodeURIComponent(name)}`;
}

/**
 * A person's face in a strip (issue 620): the picture the metadata provider gives with the credit, else the
 * portrait their page shows (a narrator, whom no provider casts with a picture), else `fallback`.
 */
export function PersonFace({
  name,
  image,
  fallback,
}: {
  name: string;
  image?: string | null | undefined;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState(false);
  const src = image
    ? metadataImage(image, "w185")
    : `/api/v1/media/person/portrait/of?name=${encodeURIComponent(name)}`;
  if (!src || failed) return <>{fallback}</>;
  return <img src={src} alt="" loading="lazy" onError={() => setFailed(true)} />;
}

function day(value: string): string {
  return `${value.slice(0, 10)}T12:00:00`; // a calendar day: noon never crosses a date line
}

/** Their age: today, or when they died. */
function ageOf(birthday: string, deathday: string | null | undefined): number | null {
  const born = new Date(day(birthday));
  const until = deathday ? new Date(day(deathday)) : new Date();
  if (Number.isNaN(born.getTime()) || Number.isNaN(until.getTime())) return null;
  let age = until.getFullYear() - born.getFullYear();
  const before =
    until.getMonth() < born.getMonth() ||
    (until.getMonth() === born.getMonth() && until.getDate() < born.getDate());
  if (before) age -= 1;
  return age >= 0 && age < 130 ? age : null;
}

function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? (words.at(-1)?.[0] ?? "") : "")).toUpperCase();
}

function posterOf(credit: Credit, size: string): string | null {
  if (credit.image_id) return imageUrl(credit.image_id);
  return credit.cover ?? metadataImage(credit.poster, size); // a book's cover, through the portal
}

/** A department in words (« Réalisation »), or as the service names it when unknown. */
function useDepartment() {
  const t = useT();
  return (value: string) => {
    const key = `media:person.department.${value.toLowerCase()}`;
    const label = t(key);
    return label === key || label === key.split(":")[1] ? value : label;
  };
}

export function PersonScreen({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const { name = "" } = useParams();
  const person = usePerson(name);
  const back = useBack("/app/search");
  if (person.isError) {
    const missing = person.error instanceof MediaError && person.error.status === 404;
    return (
      <div className="mc-empty mc-empty--page">
        <Icon name={missing ? "user" : "alert"} size={32} />
        <p>{missing ? t("media:person.notFound") : t("media:center.person.failed")}</p>
        <button type="button" className="mc-button" onClick={back}>
          {t("media:center.back")}
        </button>
      </div>
    );
  }
  if (!person.data) return <div className="mc-title mc-title--loading" aria-busy="true" />;
  return <PersonPage data={person.data} scrolled={scrolled} onBack={back} />;
}

function PersonPage({ data, scrolled, onBack }: { data: Person; scrolled: boolean; onBack: () => void }) {
  const t = useT();
  const { open } = useApp();
  const [asking, setAsking] = useState<ChartItem | null>(null);
  const known = data.known_for ?? [];
  const backdrop = data.portrait ?? (known[0] ? posterOf(known[0], "w780") : null);
  // an author, a narrator: their books first; what the film services know of them after
  const books = data.roles.length > 0 && data.roles.every((role) => role === "author" || role === "narrator");
  const ask = (credit: Credit) =>
    setAsking({
      kind: credit.kind,
      title: credit.title,
      year: credit.year ?? null,
      creators: [data.name],
      poster: posterOf(credit, "w342"),
      card: null,
      route: credit.route ?? null,
    });
  const knownFor = known.length ? (
    <Track title={t("media:person.knownFor")}>
      {known.map((credit) => (
        <CreditCard key={`${credit.kind}:${credit.tmdb_id}`} credit={credit} onAsk={ask} />
      ))}
    </Track>
  ) : null;
  const library = data.credits.map((credit) =>
    credit.items.length ? (
      <Track key={credit.role} title={t(`media:person.section.${credit.role}`)}>
        {credit.items.map((card) => (
          <CardView
            key={card.id}
            card={card}
            variant="app"
            onFocus={() => {}}
            onOpen={(c, el) => open(c, el)}
          />
        ))}
      </Track>
    ) : null,
  );
  return (
    <article className="mc-title mc-who" aria-labelledby="mc-who-name">
      <TitleBackdrop key={data.name} images={backdrop ? [backdrop] : []} blur />
      <div className="mc-title__bar" data-scrolled={scrolled || undefined}>
        <button type="button" className="mc-icon-button" aria-label={t("media:center.back")} onClick={onBack}>
          <Icon name="chevron-left" size={22} />
        </button>
        <span className="mc-title__bar-name" aria-hidden="true">
          {data.name}
        </span>
        <span className="mc-title__bar-end">
          {typeof navigator.share === "function" ? (
            <button
              type="button"
              className="mc-icon-button"
              aria-label={t("media:center.title.share")}
              onClick={() =>
                void navigator.share({ title: data.name, url: window.location.href }).catch(() => {})
              }
            >
              <Icon name="share" size={19} />
            </button>
          ) : null}
        </span>
      </div>
      <Head data={data} />
      <Biography text={data.profile?.biography ?? null} />
      {books ? library : knownFor}
      {books ? knownFor : library}
      {data.filmography?.length ? <Filmography credits={data.filmography} onAsk={ask} /> : null}
      {data.sources?.length ? (
        <p className="mc-who__sources">{t("media:person.sources", { names: data.sources.join(", ") })}</p>
      ) : null}
      {asking ? <AskSheet item={asking} onClose={() => setAsking(null)} /> : null}
    </article>
  );
}

function Head({ data }: { data: Person }) {
  const t = useT();
  const format = useFormat();
  const department = useDepartment();
  const [broken, setBroken] = useState(false);
  const follows = useFollows();
  const follow = useFollowToggle();
  const following = Boolean(follows.data?.some((f) => f.kind === "person" && f.ref === data.name));
  const profile = data.profile;
  const roles = data.roles.length
    ? data.roles.map((role) => t(`search:role.${role}`))
    : profile?.known_for
      ? [department(profile.known_for)]
      : [];
  const age = profile?.birthday ? ageOf(profile.birthday, profile.deathday) : null;
  const facts = [
    profile?.birthday
      ? t("media:person.born", {
          date: format.date(day(profile.birthday), "long"),
          place: profile.place_of_birth || "none",
        })
      : null,
    profile?.deathday ? t("media:person.died", { date: format.date(day(profile.deathday), "long") }) : null,
  ].filter(Boolean) as string[];
  const counts = data.counts ?? {};
  const stats = [
    {
      key: "library",
      value: Math.max(
        data.titles,
        (counts.available ?? 0) + (counts.requested ?? 0) + (counts.unavailable ?? 0),
      ),
    },
    { key: "available", value: counts.available ?? 0 },
    { key: "requested", value: counts.requested ?? 0 },
    { key: "missing", value: (counts.missing ?? 0) + (counts.absent ?? 0) },
  ].filter((stat) => stat.key === "library" || stat.value > 0);
  return (
    <header className="mc-who__head" style={{ "--who-hue": hueOf(data.name) } as CSSProperties}>
      <span className="mc-who__portrait" aria-hidden="true">
        {data.portrait && !broken ? (
          <img src={data.portrait} alt="" onError={() => setBroken(true)} />
        ) : (
          <span className="mc-who__initials">{initials(data.name)}</span>
        )}
      </span>
      <h1 id="mc-who-name">{data.name}</h1>
      {roles.length ? (
        <ul className="mc-who__roles" aria-label={t("search:facet.role")}>
          {roles.map((role) => (
            <li key={role}>{role}</li>
          ))}
        </ul>
      ) : null}
      {facts.length || age !== null ? (
        <p className="mc-who__facts">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
          {age !== null ? <span>{t("media:center.person.age", { age })}</span> : null}
        </p>
      ) : null}
      <ul className="mc-who__stats">
        {stats.map((stat) => (
          <li key={stat.key} data-key={stat.key}>
            <strong>{format.number(stat.value)}</strong>
            <span>{t(`media:person.stat.${stat.key}`, { count: stat.value })}</span>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="mc-who__follow"
        aria-pressed={following}
        disabled={follow.isPending}
        onClick={() => follow.mutate({ kind: "person", ref: data.name, on: !following })}
      >
        <Icon name={following ? "bell-ring" : "bell"} size={18} />
        {following ? t("media:follow.following") : t("media:follow.follow")}
      </button>
      {following ? <p className="mc-who__hint">{t("media:follow.hint", { name: data.name })}</p> : null}
    </header>
  );
}

function Biography({ text }: { text: string | null }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!text) return null;
  return (
    <section className="mc-who__bio" aria-label={t("media:person.biography")}>
      <h2 className="mc-row__title">{t("media:person.biography")}</h2>
      <p data-open={open || undefined}>{text}</p>
      {text.length > 320 ? (
        <button type="button" className="mc-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t(open ? "media:person.readLess" : "media:person.readMore")}
        </button>
      ) : null}
    </section>
  );
}

/** A title they are known for, as a card of the rails: its page in the app when the library has it, the sheet
 * to ask for it otherwise. */
function CreditCard({ credit, onAsk }: { credit: Credit; onAsk: (credit: Credit) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const src = posterOf(credit, "w342");
  const mine = Boolean(credit.object_id);
  const sub = [credit.year ? String(credit.year) : null, credit.role].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      className={mine ? "mc-card" : "mc-card mc-card--outside"}
      data-kind={credit.kind}
      onClick={() =>
        mine ? navigate(`/app/title/${credit.object_id}`, { viewTransition: true }) : onAsk(credit)
      }
    >
      <span className="mc-card__art">
        {src ? (
          <img src={src} alt="" loading="lazy" decoding="async" />
        ) : (
          <span className="mc-card__placeholder">
            <Icon name={iconOf(credit.kind)} size={32} />
          </span>
        )}
        <Badge status={credit.status} />
      </span>
      <span className="mc-card__title">{credit.title}</span>
      <span className="mc-card__sub">{sub || t(`media:kind.${credit.kind}`)}</span>
    </button>
  );
}

/** On a poster: asked for, or to ask for (the library's own titles need nothing). */
function Badge({ status }: { status: string }) {
  const t = useT();
  if (status === "requested")
    return (
      <span className="mc-card__ask" data-status="requested">
        <Icon name="clock" size={12} />
        {t("media:person.status.requested")}
      </span>
    );
  if (status === "missing" || status === "absent")
    return (
      <span className="mc-card__ask">
        <Icon name="plus" size={12} />
        {t("media:center.discover.ask")}
      </span>
    );
  return null;
}

/** Their whole filmography (or bibliography): one line per title, newest first, by standing and by job. */
function Filmography({ credits, onAsk }: { credits: Credit[]; onAsk: (credit: Credit) => void }) {
  const t = useT();
  const navigate = useNavigate();
  const department = useDepartment();
  const [status, setStatus] = useState<Status>("all");
  const [job, setJob] = useState("all");
  const [all, setAll] = useState(false);
  // one line per title — an actor who also produced it reads « Ethan Hunt · Production » once
  const titles = useMemo(() => {
    const merged = new Map<string, Credit & { departments: string[]; roles: string[] }>();
    for (const credit of credits) {
      const key = `${credit.kind}:${credit.tmdb_id}`;
      const known = merged.get(key);
      if (!known) {
        merged.set(key, {
          ...credit,
          departments: [credit.department],
          roles: credit.role ? [credit.role] : [],
        });
      } else {
        if (!known.departments.includes(credit.department)) known.departments.push(credit.department);
        if (credit.role && !known.roles.includes(credit.role)) known.roles.push(credit.role);
      }
    }
    return [...merged.values()];
  }, [credits]);
  const departments = useMemo(() => [...new Set(credits.map((c) => c.department))], [credits]);
  const shown = titles.filter(
    (c) =>
      (status === "all" ||
        (status === "available"
          ? c.status === "available"
          : c.status === "missing" || c.status === "unavailable" || c.status === "absent")) &&
      (job === "all" || c.departments.includes(job)),
  );
  const books = titles.filter((c) => c.kind === "book" || c.kind === "audiobook").length;
  const heading = t(
    books === 0
      ? "media:person.filmography"
      : books === titles.length
        ? "media:person.bibliography"
        : "media:person.works",
  );
  const visible = all ? shown : shown.slice(0, FIRST);
  return (
    <section className="mc-who__films" aria-label={heading}>
      <h2 className="mc-row__title">
        {heading} <span className="mc-who__count">{titles.length}</span>
      </h2>
      <Chips
        label={heading}
        options={(["all", "available", "missing"] as Status[]).map((value) => ({
          value,
          label: t(
            value === "missing" && books === titles.length
              ? "media:person.filter.absent"
              : `media:person.filter.${value}`,
          ),
        }))}
        value={status}
        onChange={setStatus}
      />
      {departments.length > 1 ? (
        <Chips
          label={t("search:facet.role")}
          options={["all", ...departments].map((value) => ({
            value,
            label: value === "all" ? t("media:person.filter.all") : department(value),
          }))}
          value={job}
          onChange={setJob}
        />
      ) : null}
      {visible.length ? (
        <ul className="mc-who__list">
          {visible.map((credit) => {
            const src = posterOf(credit, "w92");
            return (
              <li key={`${credit.kind}:${credit.tmdb_id}`}>
                <button
                  type="button"
                  className="mc-who__row"
                  data-status={credit.status}
                  onClick={() =>
                    credit.object_id
                      ? navigate(`/app/title/${credit.object_id}`, { viewTransition: true })
                      : onAsk(credit)
                  }
                >
                  <span className="mc-who__year">{credit.year ?? "—"}</span>
                  <span className="mc-who__thumb" aria-hidden="true">
                    {src ? (
                      <img src={src} alt="" loading="lazy" />
                    ) : (
                      <Icon name={iconOf(credit.kind)} size={16} />
                    )}
                  </span>
                  <span className="mc-who__line">
                    <strong>{credit.title}</strong>
                    <small>
                      {[
                        t(`media:kind.${credit.kind}`),
                        ...credit.roles,
                        ...credit.departments.filter((d) => d !== "cast").map(department),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                  </span>
                  <span className="mc-who__status" data-status={credit.status}>
                    {t(`media:person.status.${credit.status}`)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="mc-muted">{t("media:center.person.none")}</p>
      )}
      {!all && shown.length > FIRST ? (
        <button type="button" className="mc-button mc-who__all" onClick={() => setAll(true)}>
          {t("media:center.person.all", { count: shown.length })}
        </button>
      ) : null}
    </section>
  );
}
