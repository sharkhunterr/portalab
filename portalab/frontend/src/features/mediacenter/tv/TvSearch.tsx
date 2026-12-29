import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { type MediaCard, useCatalogPage } from "../../media/api";
import { useChart } from "../app/charts";
import { CardView } from "../shared";
import { useSpatialNav } from "../spatial";
import { useTvKinds } from "./kinds";
import { useReveal, useTvBack, useTvOpen, useTvPlace } from "./nav";

const KEYS = [..."abcdefghijklmnopqrstuvwxyz0123456789"];
const LONGEST = 100;

/**
 * Searching the library from the sofa (issue 672): a keyboard on the screen for the remote, the titles found
 * beside it as one types. A real keyboard types at once; the field itself opens the television's own.
 */
export function TvSearch() {
  const t = useT();
  const open = useTvOpen();
  const root = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLElement>(null);
  const kinds = useTvKinds();
  const [params, setParams] = useSearchParams();
  const asked = params.get("q") ?? "";
  const [typed, setTyped] = useState(asked);
  const [q, setQ] = useState(typed.trim());
  const type = useCallback((letter: string) => setTyped((now) => (now + letter).slice(0, LONGEST)), []);
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = typed.trim();
      setQ(next);
      // in the address: « back » from a title finds the search as it was
      if (next !== asked) setParams(next ? { q: next } : {}, { replace: true });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [typed, asked, setParams]);
  // a real keyboard, wherever the focus is
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key.length !== 1 || (event.key === " " && event.target instanceof HTMLButtonElement)) return;
      event.preventDefault();
      type(event.key);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [type]);
  const reveal = useReveal(results, 0.05);
  useSpatialNav(root, { enabled: true, onBack: useTvBack(), reveal });
  useTvPlace(root, ".tv-keys [data-nav]", reveal);

  const found = useCatalogPage(kinds.asked ? { q, kind: kinds.asked } : { q });
  const trending = useChart("trending", kinds.asked ?? "all");
  const cards = q
    ? ((found.data?.pages[0]?.items ?? []) as MediaCard[])
    : (trending.data ?? []).flatMap((item) => (item.card ? [item.card] : []));
  return (
    <div ref={root} className="mc tv-search" data-variant="tv">
      <section className="tv-search__type" aria-label={t("media:center.search")}>
        <label className="mc-tv-search__field">
          <Icon name="search" size={26} />
          <span className="mc-sr">{t("media:center.search")}</span>
          <input
            data-nav
            data-id="field"
            type="search"
            value={typed}
            maxLength={LONGEST}
            placeholder={t("media:center.searchPlaceholder")}
            onChange={(event) => setTyped(event.target.value)}
          />
        </label>
        <div className="tv-keys">
          {KEYS.map((key) => (
            <button key={key} type="button" data-nav data-id={`key-${key}`} onClick={() => type(key)}>
              {key}
            </button>
          ))}
          <button
            type="button"
            data-nav
            data-id="space"
            data-wide
            aria-label={t("media:center.tv.space")}
            onClick={() => type(" ")}
          >
            ␣
          </button>
          <button
            type="button"
            data-nav
            data-id="erase"
            data-wide
            aria-label={t("media:center.tv.erase")}
            onClick={() => setTyped((now) => now.slice(0, -1))}
          >
            <Icon name="back" size={22} />
          </button>
          <button type="button" data-nav data-id="clear" data-wide onClick={() => setTyped("")}>
            {t("media:center.clear")}
          </button>
        </div>
      </section>
      <section ref={results} className="tv-search__found" aria-live="polite">
        <h1 className="mc-row__title">
          {q ? t("media:center.search.library") : t("media:center.discover.chart.trending")}
        </h1>
        {q && !found.isPending && !cards.length ? (
          <p className="mc-muted">{t("media:center.searchNone", { q })}</p>
        ) : null}
        <div className="tv-grid" data-block data-row="found">
          {cards.map((card) => (
            <CardView
              key={card.id}
              card={card}
              variant="tv"
              onFocus={() => {}}
              onOpen={(c, from) => open(c, from)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
