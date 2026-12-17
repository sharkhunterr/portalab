import { useMemo, useState } from "react";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { type MediaCard, useCatalogPage } from "../../media/api";
import { metadataImage } from "../../media/detail/Enrichment";
import { type ItemOut, kindKey, useSearch } from "../../search/api";
import { rolesOf } from "../../search/presentation";
import { CardView, iconOf } from "../shared";
import { AskSheet, type ChartItem } from "./charts";
import { Empty, Ghosts, Item, useGo } from "./kit";
import { appPersonPath, PersonFace } from "./person";
import { useApp } from "./ui";

/**
 * « All » in the app's search: everything the portal finds for the words, as on the portal's search page but
 * in the app's way — what the server holds first (a row of posters, « see all » for the whole grid), the
 * people (faces in a strip), what can be asked for (Seerr, IGDB, Hardcover… one tap to ask), then the members,
 * the news, the tickets, the wiki, the events, the shop… each a short list opening in the app when it has the
 * screen. A source in trouble never hides the others.
 */
const SHOWN = 6;
// the other sources, in the order they matter on a phone; any source not listed comes after, as it comes
const ORDER = [
  "member",
  "users",
  "news",
  "tickets",
  "wiki",
  "calendar",
  "events",
  "proposals",
  "product",
  "incidents",
  "services",
  "feedback",
  "gamification",
  "statistics",
  "navigation",
];
const PEOPLE = new Set(["member", "users"]);
const ICON_OF: Record<string, string> = {
  member: "user",
  users: "user",
  news: "newspaper",
  tickets: "ticket",
  wiki: "book-open",
  calendar: "calendar",
  events: "calendar",
  proposals: "lightbulb",
  product: "shop",
  incidents: "alert",
  services: "server",
  feedback: "message",
  gamification: "trophy",
  statistics: "chart",
  navigation: "compass",
};

export function SearchAll({
  q,
  onChosen,
  onLibrary,
}: {
  q: string;
  onChosen: () => void;
  onLibrary: () => void;
}) {
  const t = useT();
  const { open, peek } = useApp();
  const found = useCatalogPage({ q });
  const library = ((found.data?.pages[0]?.items ?? []) as MediaCard[]).slice(0, 12);
  const more = (found.data?.pages[0]?.items.length ?? 0) > library.length || Boolean(found.hasNextPage);
  const search = useSearch({ q, mode: "mixed", kinds: [], filters: {} });
  const groups = search.data?.groups ?? [];
  const items = (kind: string) => groups.find((group) => group.kind === kind)?.items ?? [];
  const people = items("person");
  const requests = items("request");
  const others = useMemo(() => {
    const rest = groups.filter(
      (group) =>
        group.items.length && !["media", "person", "request"].includes(group.kind) && !PEOPLE.has(group.kind),
    );
    // the members once, from either source (the community's or the administration's directory)
    const members = groups
      .filter((group) => PEOPLE.has(group.kind))
      .flatMap((group) => group.items)
      .filter((item, index, all) => all.findIndex((other) => other.title === item.title) === index);
    const rank = (kind: string) => (ORDER.includes(kind) ? ORDER.indexOf(kind) : ORDER.length);
    return [
      ...(members.length
        ? [{ kind: "member", label: t("media:center.search.members"), items: members }]
        : []),
      ...rest
        .sort((a, b) => rank(a.kind) - rank(b.kind))
        .map((group) => ({ kind: group.kind, label: t(kindKey(group.label_key)), items: group.items })),
    ];
  }, [groups, t]);

  const nothing =
    !found.isPending &&
    !search.isPending &&
    !library.length &&
    !people.length &&
    !requests.length &&
    !others.length;
  if (nothing)
    return (
      <Empty
        icon="search"
        title={t("media:center.search.nothing")}
        hint={t("media:center.searchNone", { q })}
      />
    );

  return (
    <div className="mc-search-all">
      {found.isPending ? (
        <div className="mc-row__track" aria-busy="true">
          {Array.from({ length: 4 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
            <span key={i} className="mc-card mc-card--ghost" />
          ))}
        </div>
      ) : library.length ? (
        <section className="mc-row" aria-label={t("media:center.search.library")}>
          <div className="mc-row__head">
            <h2 className="mc-row__title">{t("media:center.search.library")}</h2>
            {more ? (
              <button type="button" className="mc-link mc-row__more" onClick={onLibrary}>
                {t("media:center.today.all")}
                <Icon name="chevron-right" size={16} />
              </button>
            ) : null}
          </div>
          <div className="mc-row__track">
            {library.map((card) => (
              <CardView
                key={card.id}
                card={card}
                variant="app"
                onFocus={() => {}}
                onOpen={(c, el) => {
                  onChosen();
                  open(c, el);
                }}
                onPeek={(c) => peek(c)}
              />
            ))}
          </div>
        </section>
      ) : null}

      {search.isPending ? <Ghosts count={4} /> : null}
      {people.length ? <People items={people} onChosen={onChosen} /> : null}
      {requests.length ? <ToAsk items={requests} onChosen={onChosen} /> : null}
      {others.map((group) => (
        <Others
          key={group.kind}
          kind={group.kind}
          label={group.label}
          items={group.items}
          onChosen={onChosen}
        />
      ))}
    </div>
  );
}

/** The people the words name: their faces in a strip, their roles, their page in the app. */
function People({ items, onChosen }: { items: ItemOut[]; onChosen: () => void }) {
  const t = useT();
  const go = useGo();
  return (
    <section className="mc-row mc-search-all__people" aria-label={t("media:center.search.people")}>
      <h2 className="mc-row__title">{t("media:center.search.people")}</h2>
      <div className="mc-cast__row">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            className="mc-person"
            onClick={() => {
              onChosen();
              go(item.url_ref ?? appPersonPath(item.title));
            }}
          >
            <span className="mc-person__face">
              <PersonFace
                name={item.title}
                image={item.facets?.portrait}
                fallback={<Icon name="user" size={22} />}
              />
            </span>
            <strong>{item.title}</strong>
            <small>{rolesOf(t, item)}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

/** A request result's title without its « (year) », which is said under it. */
function bare(title: string, year: string | undefined): string {
  return year ? title.replace(new RegExp(`\\s*\\(${year}\\)$`), "") : title;
}

/** What can be asked for (Seerr, IGDB, Hardcover…): one tap to ask, or to its page when already asked. */
// a title already on the portal (its own page) or already asked for; the rest (Seerr, IGDB, Hardcover…) is to ask
const ON_PORTAL = /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[/?#]|$)/;

function ToAsk({ items, onChosen }: { items: ItemOut[]; onChosen: () => void }) {
  const t = useT();
  const go = useGo();
  const [asking, setAsking] = useState<ChartItem | null>(null);
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className="mc-elsewhere" aria-label={t("media:center.search.toAsk")}>
      <h2 className="mc-row__title">{t("media:center.search.toAsk")}</h2>
      <ul>
        {shown.map((item) => {
          const facets = item.facets ?? {};
          const kind = facets.type ?? "movie";
          const year = facets.year;
          const creators = (facets.creator ?? "")
            .split(",")
            .map((name) => name.trim())
            .filter(Boolean);
          const poster = facets.cover ?? metadataImage(facets.poster, "w185");
          const asked = facets.status === "requested" || ON_PORTAL.test(item.url_ref ?? "");
          const choose = () => {
            onChosen();
            if (asked) go(item.url_ref);
            else
              setAsking({
                kind,
                title: bare(item.title, year),
                year: year ? Number(year) : null,
                creators,
                poster: poster ?? null,
                card: null,
                route: item.url_ref,
              });
          };
          return (
            <li key={item.id}>
              <button type="button" onClick={choose}>
                {poster ? (
                  <img src={poster} alt="" loading="lazy" />
                ) : (
                  <span className="mc-elsewhere__art">
                    <Icon name={iconOf(kind)} size={20} />
                  </span>
                )}
                <span>
                  <strong>{bare(item.title, year)}</strong>
                  <small>{[creators[0], year, t(`media:kind.${kind}`)].filter(Boolean).join(" · ")}</small>
                </span>
                {asked ? (
                  <span className="mc-elsewhere__asked">
                    <Icon name="check" size={14} />
                    {t("media:center.search.asked")}
                  </span>
                ) : (
                  <span className="mc-elsewhere__ask">
                    <Icon name="plus" size={16} />
                    {t("media:center.title.request")}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {items.length > SHOWN && !all ? (
        <button type="button" className="mc-link mc-search-all__more" onClick={() => setAll(true)}>
          {t("media:center.search.more", { count: items.length - SHOWN })}
        </button>
      ) : null}
      {asking ? <AskSheet item={asking} onClose={() => setAsking(null)} /> : null}
    </section>
  );
}

/** Any other source: a short list, « more » for the rest. */
function Others({
  kind,
  label,
  items,
  onChosen,
}: {
  kind: string;
  label: string;
  items: ItemOut[];
  onChosen: () => void;
}) {
  const t = useT();
  const go = useGo();
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className="mc-settings" aria-label={label}>
      <h2 className="mc-row__title">
        {label} <span className="mc-muted">{items.length}</span>
      </h2>
      <ul>
        {shown.map((item) => (
          <Item
            key={`${item.kind}-${item.id}`}
            icon={ICON_OF[kind] ?? "search"}
            title={item.title}
            subtitle={item.snippet.length ? item.snippet.map((s) => s.text).join("") : undefined}
            onClick={() => {
              onChosen();
              go(item.url_ref);
            }}
          />
        ))}
      </ul>
      {items.length > SHOWN && !all ? (
        <button type="button" className="mc-link mc-search-all__more" onClick={() => setAll(true)}>
          {t("media:center.search.more", { count: items.length - SHOWN })}
        </button>
      ) : null}
    </section>
  );
}
