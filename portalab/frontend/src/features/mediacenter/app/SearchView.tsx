import { type CSSProperties, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { type MediaCard, useCatalogFacets, useCatalogPage, useShelf } from "../../media/api";
import { useDiscoverSearch } from "../../media/discover/api";
import { kindKey, useSearch } from "../../search/api";
import { CardView, useCategories } from "../shared";
import { AppTop } from "./home";
import { Empty, Ghosts, Item, useAllowed, useBack, useGo } from "./kit";
import { Chips, hueOf, Sentinel, useApp } from "./ui";

/**
 * Search in the phone app (issue 548): a field ready for the thumb, the titles found as one types (their kind in
 * chips), the last searches and the genres before one types, and what the request service knows outside the
 * library (to ask for it). The words live in the address: back finds them again.
 */
const RECENT = "portalab.mc.recentSearches";

function recent(): string[] {
  try {
    const raw = window.localStorage.getItem(RECENT);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === "string").slice(0, 8) : [];
  } catch {
    return [];
  }
}

function remember(q: string) {
  try {
    const list = [q, ...recent().filter((x) => x.toLocaleLowerCase() !== q.toLocaleLowerCase())].slice(0, 8);
    window.localStorage.setItem(RECENT, JSON.stringify(list));
  } catch {
    // a private window: nothing remembered, no harm
  }
}

export function SearchView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const categories = useCategories();
  const [params, setParams] = useSearchParams();
  const words = params.get("q") ?? "";
  const kind = params.get("kind") ?? "";
  const [typed, setTyped] = useState(words);
  const field = useRef<HTMLInputElement>(null);
  const [history, setHistory] = useState(recent);
  const allowed = useAllowed();
  const back = useBack("/app");
  const everywhere = allowed("search.page");

  useEffect(() => {
    if (!words) field.current?.focus({ preventScroll: true });
  }, [words]);
  // the address follows the words a moment after the last key
  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (typed.trim() === words) return;
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (typed.trim()) next.set("q", typed.trim());
          else next.delete("q");
          return next;
        },
        { replace: true },
      );
    }, 280);
    return () => window.clearTimeout(timer);
  }, [typed, words, setParams]);

  const q = words.trim();

  return (
    <>
      <AppTop scrolled={scrolled} title={t("media:center.dock.search")} onBack={back}>
        <form
          className="mc-search"
          onSubmit={(event) => {
            event.preventDefault();
            field.current?.blur();
            if (typed.trim()) {
              remember(typed.trim());
              setHistory(recent());
            }
          }}
        >
          <Icon name="search" size={19} />
          <input
            ref={field}
            type="search"
            enterKeyHint="search"
            value={typed}
            aria-label={t("media:center.search")}
            placeholder={t("media:center.searchPlaceholder")}
            onChange={(event) => setTyped(event.target.value)}
          />
          {typed ? (
            <button type="button" aria-label={t("media:center.clear")} onClick={() => setTyped("")}>
              <Icon name="close" size={16} />
            </button>
          ) : null}
        </form>
        {q.length > 1 ? (
          <Chips
            label={t("media:center.sections")}
            value={kind || "home"}
            onChange={(value) =>
              setParams(
                (current) => {
                  const next = new URLSearchParams(current);
                  if (value === "home") next.delete("kind");
                  else next.set("kind", value);
                  return next;
                },
                { replace: true },
              )
            }
            options={[
              ...categories.map((c) => ({
                value: c.key as string,
                label: c.key === "home" ? t("media:center.chip.all") : t(`media:center.tab.${c.key}`),
              })),
              ...(everywhere
                ? [{ value: "everywhere", label: t("media:center.search.everywhere"), icon: "globe" }]
                : []),
            ]}
          />
        ) : null}
      </AppTop>
      <main className="mc-library mc-searching">
        {q.length < 2 ? (
          <Idle
            history={history}
            onPick={(word) => setTyped(word)}
            onForget={() => {
              try {
                window.localStorage.removeItem(RECENT);
              } catch {
                // nothing to forget
              }
              setHistory([]);
            }}
          />
        ) : kind === "everywhere" && everywhere ? (
          <Everywhere q={q} />
        ) : (
          <Results
            q={q}
            kind={kind}
            onChosen={() => {
              remember(q);
              setHistory(recent());
            }}
          />
        )}
      </main>
    </>
  );
}

function Idle({
  history,
  onPick,
  onForget,
}: {
  history: string[];
  onPick: (word: string) => void;
  onForget: () => void;
}) {
  const t = useT();
  const navigate = useNavigate();
  const { open, peek } = useApp();
  const genres = (useCatalogFacets(undefined).data?.genres ?? []).slice(0, 10).map(String);
  const trending = ((useShelf("trending").data?.items ?? []) as MediaCard[]).slice(0, 9);
  return (
    <div className="mc-idle">
      {history.length ? (
        <section>
          <div className="mc-idle__head">
            <h2 className="mc-row__title">{t("media:center.recent")}</h2>
            <button type="button" className="mc-link" onClick={onForget}>
              {t("media:center.forget")}
            </button>
          </div>
          <ul className="mc-recent">
            {history.map((word) => (
              <li key={word}>
                <button type="button" onClick={() => onPick(word)}>
                  <Icon name="clock" size={16} />
                  {word}
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {genres.length ? (
        <section>
          <h2 className="mc-row__title">{t("media:center.discover.genres")}</h2>
          <div className="mc-genres">
            {genres.map((genre) => (
              <button
                key={genre}
                type="button"
                className="mc-genre"
                style={{ "--mc-hue": hueOf(genre) } as CSSProperties}
                onClick={() =>
                  navigate(`/app/library?genre=${encodeURIComponent(genre)}`, { viewTransition: true })
                }
              >
                {genre}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {trending.length ? (
        <section>
          <h2 className="mc-row__title">{t("media:center.discover.trending")}</h2>
          <div className="mc-grid">
            {trending.map((card) => (
              <CardView
                key={card.id}
                card={card}
                variant="app"
                onFocus={() => {}}
                onOpen={(c, el) => open(c, el)}
                onPeek={(c) => peek(c)}
              />
            ))}
          </div>
        </section>
      ) : null}
    </div>
  );
}

function Results({ q, kind, onChosen }: { q: string; kind: string; onChosen: () => void }) {
  const t = useT();
  const navigate = useNavigate();
  const { open, peek } = useApp();
  const found = useCatalogPage({ q, ...(kind ? { kind } : {}) });
  const items = useMemo(() => (found.data?.pages.flatMap((p) => p.items) ?? []) as MediaCard[], [found.data]);
  const outside = useDiscoverSearch(q);
  const elsewhere = (outside.data?.configured ? outside.data.items : [])
    .filter((item) => !item.object_id)
    .slice(0, 10);
  const choose = (card: MediaCard, el: HTMLElement) => {
    onChosen();
    open(card, el);
  };
  if (found.isPending)
    return (
      <div className="mc-grid" aria-busy="true">
        {Array.from({ length: 9 }, (_, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: placeholders
          <span key={i} className="mc-card mc-card--ghost" />
        ))}
      </div>
    );
  return (
    <>
      {items.length ? (
        <div className="mc-grid">
          {items.map((card) => (
            <CardView
              key={card.id}
              card={card}
              variant="app"
              onFocus={() => {}}
              onOpen={choose}
              onPeek={(c) => peek(c)}
            />
          ))}
        </div>
      ) : (
        <div className="mc-empty">
          <Icon name="search" size={30} />
          <p>{t("media:center.searchNone", { q })}</p>
        </div>
      )}
      <Sentinel enabled={Boolean(found.hasNextPage)} onVisible={() => void found.fetchNextPage()} />
      {elsewhere.length ? (
        <section className="mc-elsewhere">
          <h2 className="mc-row__title">{t("media:center.elsewhere")}</h2>
          <ul>
            {elsewhere.map((item) => (
              <li key={`${item.kind}-${item.tmdb_id}`}>
                <button type="button" onClick={() => navigate(item.route)}>
                  {item.poster ? <img src={item.poster} alt="" loading="lazy" /> : <span />}
                  <span>
                    <strong>{item.title}</strong>
                    <small>{[item.year, t(`media:kind.${item.kind}`)].filter(Boolean).join(" · ")}</small>
                  </span>
                  <span className="mc-elsewhere__ask">
                    <Icon name="plus" size={16} />
                    {t("media:center.title.request")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** Everything the portal holds for the words (news, wiki, members, tickets…), by source; a result opens in the app
 * when it has the screen. */
function Everywhere({ q }: { q: string }) {
  const t = useT();
  const go = useGo();
  const search = useSearch({ q, mode: "mixed", kinds: [], filters: {} });
  const groups = (search.data?.groups ?? []).filter((group) => group.items.length);
  if (search.isPending) return <Ghosts count={5} />;
  if (!groups.length)
    return (
      <Empty
        icon="search"
        title={t("media:center.search.nothing")}
        hint={t("media:center.search.nothingHint")}
      />
    );
  return (
    <div className="mc-everywhere">
      {groups.map((group) => (
        <section key={group.kind} className="mc-settings" aria-label={t(kindKey(group.label_key))}>
          <h2 className="mc-row__title">
            {t(kindKey(group.label_key))} <span className="mc-muted">{group.items.length}</span>
          </h2>
          <ul>
            {group.items.slice(0, 8).map((item) => (
              <Item
                key={`${item.kind}-${item.id}`}
                icon={ICON_OF[item.kind] ?? "search"}
                title={item.title}
                subtitle={item.snippet.length ? item.snippet.map((s) => s.text).join("") : undefined}
                onClick={() => go(item.url_ref)}
              />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const ICON_OF: Record<string, string> = {
  media: "film",
  news: "newspaper",
  wiki: "book-open",
  users: "user",
  user: "user",
  tickets: "ticket",
  ticket: "ticket",
  incidents: "alert",
  services: "server",
  products: "shop",
  marketplace: "shop",
  proposals: "lightbulb",
  events: "calendar",
};
