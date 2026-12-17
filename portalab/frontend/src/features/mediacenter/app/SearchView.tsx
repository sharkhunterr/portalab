import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useHasPermission } from "../../authz/useMyPermissions";
import { type MediaCard, useCatalogPage, useShelf } from "../../media/api";
import { metadataImage } from "../../media/detail/Enrichment";
import { useDiscoverSearch } from "../../media/discover/api";
import { CardView, useCategories } from "../shared";
import { GenreTiles } from "./genres";
import { AppTop } from "./home";
import { useBack } from "./kit";
import { SearchAll } from "./searchAll";
import { Chips, Sentinel, useApp } from "./ui";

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
  const back = useBack("/app");
  // the portal's search left the menu (issue 298): the right to search is what opens « All »
  const everywhere = useHasPermission("search.use");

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
  const show = (value: string) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (value) next.set("kind", value);
        else next.delete("kind");
        return next;
      },
      { replace: true },
    );
  const chosen = () => {
    remember(q);
    setHistory(recent());
  };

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
            value={kind && kind !== "library" ? kind : "home"}
            onChange={(value) => show(value === "home" ? "" : value)}
            options={categories.map((c) => ({
              value: c.key as string,
              label: c.key === "home" ? t("media:center.chip.all") : t(`media:center.tab.${c.key}`),
            }))}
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
        ) : !kind && everywhere ? (
          // everything the portal finds: the server's titles, people, what to ask for, members, news, tickets…
          <SearchAll q={q} onChosen={chosen} onLibrary={() => show("library")} />
        ) : (
          <Results q={q} kind={kind === "library" ? "" : kind} onChosen={chosen} />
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
  const { open, peek } = useApp();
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
      <section aria-label={t("media:center.discover.genres")}>
        <h2 className="mc-row__title">{t("media:center.discover.genres")}</h2>
        <GenreTiles first={6} />
      </section>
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
                  {item.poster ? (
                    // a TMDB reference, through the portal (browsers never call TMDB)
                    <img src={metadataImage(item.poster, "w185") ?? ""} alt="" loading="lazy" />
                  ) : (
                    <span />
                  )}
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
