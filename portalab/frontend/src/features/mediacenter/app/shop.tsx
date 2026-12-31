import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useId, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { useCollectsCards } from "../../cards/collects";
import {
  DEPARTMENTS,
  type Department,
  onShelf,
  type Shelf,
  shelfLabel,
  usePluginShelves,
  withPluginShelves,
} from "../../marketplace/catalog/departments";
import { LazyArt } from "../../marketplace/catalog/LazyArt";
import { Pager } from "../../marketplace/catalog/Pager";
import { setStillPreviews, useStillPreviews } from "../../marketplace/catalog/stillPreviews";
import { ProductSheet, TryOn } from "../../marketplace/product/ProductSheet";
import "../../marketplace/marketplace.css";
import { api } from "../../../api/client";
import { Icon } from "../../../design-system/components/Icon";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { useMe } from "../../auth/useAuth";
import { useHasPermission } from "../../authz/useMyPermissions";
import { useProgression } from "../../gamification/api";
import {
  type Product,
  type Project,
  useAcquire,
  useFund,
  useProduct,
  useProject,
  useProjectFunders,
  useProjects,
  usePurchases,
} from "../../marketplace/api";
import { TYPE_ICONS } from "../../marketplace/catalog/ProductPoster";
import { productTypeLabel } from "../../marketplace/typeLabel";
import { Empty, Ghosts, Group, Item, Pill, Screen, Section, Tile, Tiles, useAgo, useGo } from "./kit";
import { BottomSheet, Chips, Progress } from "./ui";
import "./play.css";
import { requestKey as newRequestKey } from "../../../api/requestKey";

/**
 * The shop and the community's projects in the phone app (issue 548): my coins at the top, the departments as
 * chips, a search, the products as cards (their price — the campaign's struck beside the usual one — owned or
 * locked); a product's screen tells what it is and what it asks, then buys it after a confirmation (once only,
 * whatever the network does: an idempotency key per purchase) with a little celebration. What needs settings
 * after purchase is set on the portal's page. My purchases; the projects with how far their funding got, each
 * one funded right there.
 */

function useProductName() {
  const { language } = useLocaleContext();
  return (product: Pick<Product, "name" | "names">) =>
    product.names?.[language] ?? product.names?.[language.split("-")[0] ?? ""] ?? product.name;
}

function priceOf(product: Product): number {
  return product.price_now ?? product.price_coins ?? 0;
}

function Coins({ amount, was }: { amount: number; was?: number | null | undefined }) {
  const t = useT();
  const format = useFormat();
  return (
    <span className="mc-coins">
      {was && was !== amount ? (
        <s className="mc-coins__was">
          <span className="mc-sr">{t("marketplace:deal.was", { price: was })}</span>
          <span aria-hidden="true">{format.number(was)}</span>
        </s>
      ) : null}
      <Icon name="coins" size={14} />
      <span>{format.number(amount)}</span>
      <span className="mc-sr"> {t("gamification:value.coins")}</span>
    </span>
  );
}

/** A product as a card (the shop's grid, the « play » hub's row). */
export function ShopCard({ product }: { product: Product }) {
  const t = useT();
  const navigate = useNavigate();
  const name = useProductName()(product);
  return (
    <button
      type="button"
      className="mc-shop-card"
      data-rarity={product.rarity}
      data-owned={product.owned || undefined}
      data-locked={product.locked || undefined}
      onClick={() =>
        navigate(`/app/shop/product/${encodeURIComponent(product.key)}`, { viewTransition: true })
      }
    >
      <span className="mc-shop-card__art" aria-hidden="true">
        <LazyArt product={product} size="card" />
      </span>
      <span className="mc-shop-card__name">{name}</span>
      <span className="mc-shop-card__type">{productTypeLabel(t, product.type)}</span>
      <span className="mc-shop-card__price">
        {product.owned && !product.repeatable ? (
          <Pill tone="success">
            <Icon name="check" size={12} />
            {t("marketplace:product.owned")}
          </Pill>
        ) : product.locked ? (
          <Pill>
            <Icon name="lock" size={12} />
            {t("marketplace:product.locked")}
          </Pill>
        ) : product.price_coins ? (
          <Coins amount={priceOf(product)} was={product.discount ? product.price_coins : null} />
        ) : (
          <Pill tone="success">{t("marketplace:buy.free")}</Pill>
        )}
      </span>
    </button>
  );
}

function Balance() {
  const t = useT();
  const format = useFormat();
  const coins = useProgression().data?.coins;
  if (typeof coins !== "number") return null;
  return (
    <span className="mc-play__chip" data-kind="coins">
      <Icon name="coins" size={15} />
      {t("media:center.play.coins", { amount: format.number(coins) })}
    </span>
  );
}

// --- issue 548: the shop a page at a time, filtered and sorted by the server (the catalogue is 1.5 MB) ----------
export interface ShopQuery {
  types?: string | undefined;
  q?: string | undefined;
  rarity?: string | undefined;
  only?: string | undefined;
  pick?: string | undefined;
  sort?: string | undefined;
}

const PAGE = 24;
const RAIL = 12;
const SORTS = ["recommended", "priceAsc", "priceDesc", "rarity", "name"] as const;
const RARITIES = ["common", "rare", "epic", "legendary"] as const;
const ONLY = ["afford", "unowned", "deal"] as const;
const PICKS = ["afford", "deal", "soon", "boosters", "mediacards", "free"] as const;

/** A shelf's kinds as the server reads them: a kind within (``@``) or without (``!``) a collection. */
function typesOf(shelves: Shelf[]): string {
  return shelves
    .flatMap((shelf) =>
      shelf.types.map((type) =>
        shelf.category
          ? `${type}@${shelf.category}`
          : shelf.notCategory
            ? `${type}!${shelf.notCategory}`
            : type,
      ),
    )
    .join(",");
}

/** A page of the shop for a query — the member's coins (what is within reach) and whether they collect cards. */
export function useShopPage(query: ShopQuery, limit = PAGE, enabled = true, page = 1) {
  const coins = useProgression().data?.coins ?? 0;
  const cards = useCollectsCards();
  const list = JSON.stringify([query, limit, coins, cards]);
  return useQuery({
    queryKey: ["marketplace", "page", list, page],
    enabled,
    staleTime: 60_000,
    // turning the pages of a same list: the page left stays until the next one is there
    placeholderData: (previous, last) => (last?.queryKey[2] === list ? previous : undefined),
    queryFn: async () => {
      const params = Object.fromEntries(Object.entries(query).filter(([, value]) => value));
      const answer = (
        await api.GET("/api/v1/marketplace/products/page", {
          params: { query: { ...params, coins, cards, offset: (page - 1) * limit, limit } as never },
        })
      ).data as { items?: Product[]; total?: number } | undefined;
      return { items: Array.isArray(answer?.items) ? answer.items : [], total: answer?.total ?? 0 };
    },
  });
}

/** How many products of each kind (and collection) are on offer: the departments' and shelves' counts. */
function useCounts() {
  return useQuery({
    queryKey: ["marketplace", "counts"],
    staleTime: 5 * 60_000,
    queryFn: async () =>
      ((await api.GET("/api/v1/marketplace/products/counts")).data ?? []) as Array<{
        type: string;
        category: string | null;
        count: number;
      }>,
  });
}

function countOn(counts: Array<{ type: string; category: string | null; count: number }>, shelves: Shelf[]) {
  return counts
    .filter((c) => shelves.some((s) => onShelf(s, { type: c.type, category: c.category } as Product)))
    .reduce((sum, c) => sum + c.count, 0);
}

function useDebounced<T>(value: T, ms = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

/**
 * The shop as the portal's showcase (issue 548): its departments as chips, a search, and — on its front — the
 * spotlight, the picks made for me and the departments as tiles with their counts; a department (or a search)
 * its shelves, the filters of the showcase (sort, rarity, « only… ») in a sheet, and a grid turned page by page
 * (issue 676: an endless list of animated previews made a phone lag). Every page is asked of the server: the
 * catalogue is never loaded whole. « See all » on a row of the front opens that pick as a list.
 */
export function ShopView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const id = useId();
  const [params, setParams] = useSearchParams();
  const counts = useCounts().data ?? [];
  const departments = withPluginShelves(DEPARTMENTS, usePluginShelves());
  const department = departments.find((d) => d.key === params.get("d")) ?? null;
  const shelf = department?.shelves.find((s) => s.key === params.get("s")) ?? null;
  const [typed, setTyped] = useState(params.get("q") ?? "");
  const q = useDebounced(typed.trim());
  const sort = (SORTS as readonly string[]).includes(params.get("sort") ?? "")
    ? (params.get("sort") as string)
    : "recommended";
  const rarity = params.get("r") ?? "";
  const only = (params.get("only") ?? "").split(",").filter((f) => (ONLY as readonly string[]).includes(f));
  const pick = (PICKS as readonly string[]).includes(params.get("pick") ?? "") ? params.get("pick") : null;
  // « buy a rescue », « more in the shop »: the products of one kind, asked for from elsewhere
  const type = /^[a-z_]{1,40}$/.test(params.get("type") ?? "") ? params.get("type") : null;
  const page = Math.max(1, Number.parseInt(params.get("p") ?? "1", 10) || 1);
  const still = useStillPreviews();
  const [filtering, setFiltering] = useState(false);
  // any other choice starts its list at the first page
  const set = (changes: Record<string, string | null>, push = false) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const [name, value] of Object.entries({ p: null, ...changes })) {
          if (value) next.set(name, value);
          else next.delete(name);
        }
        return next;
      },
      { replace: !push },
    );
  // biome-ignore lint/correctness/useExhaustiveDependencies: the search in the address, for « back »
  useEffect(() => {
    if ((params.get("q") ?? "") !== q) set({ q: q || null });
  }, [q]);
  const home = !department && !q && !pick && !type;
  const shelves = shelf ? [shelf] : (department?.shelves ?? []);
  const query: ShopQuery = {
    types: shelves.length ? typesOf(shelves) : (type ?? undefined),
    q: q || undefined,
    pick: pick ?? undefined,
    rarity: rarity || undefined,
    only: only.join(",") || undefined,
    sort,
  };
  const filters = (rarity ? 1 : 0) + only.length + (sort !== "recommended" ? 1 : 0);
  return (
    <Screen
      title={t("nav:nav.marketplace")}
      scrolled={scrolled}
      back="/app/play"
      className="mc-shop"
      top={
        <>
          <div className="mc-shop__bar">
            <Balance />
            <button
              type="button"
              className="mc-link mc-section__more"
              onClick={() => navigate("/app/shop/owned")}
            >
              <Icon name="package" size={16} />
              {t("marketplace:owned.title")}
            </button>
          </div>
          <Chips
            label={t("marketplace:vitrine.departments")}
            value={department?.key ?? ""}
            onChange={(key) => set({ d: key || null, s: null, pick: null, type: null })}
            options={[
              { value: "", label: t("marketplace:vitrine.home"), icon: "sparkles" },
              ...departments
                .filter((d) => countOn(counts, d.shelves) > 0 || !counts.length)
                .map((d) => ({ value: d.key, label: t(`marketplace:department.${d.key}`), icon: d.icon })),
            ]}
          />
        </>
      }
    >
      <label className="mc-shop__search mc-field" htmlFor={`${id}-q`}>
        <span className="mc-sr">{t("media:center.shop.search")}</span>
        <Icon name="search" size={18} />
        <input
          id={`${id}-q`}
          type="search"
          value={typed}
          maxLength={64}
          placeholder={t("media:center.shop.search")}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {home ? (
        <ShopFront
          departments={departments}
          counts={counts}
          onDepartment={(key) => set({ d: key, s: null }, true)}
          onPick={(key) => set({ pick: key }, true)}
        />
      ) : (
        <>
          {department && department.shelves.length > 1 ? (
            <div className="mc-shop__shelfchips">
              <Chips
                label={t("marketplace:shop.byType")}
                value={shelf?.key ?? ""}
                onChange={(key) => set({ s: key || null })}
                options={[
                  {
                    value: "",
                    label: `${t("marketplace:vitrine.all")} · ${countOn(counts, department.shelves)}`,
                  },
                  ...department.shelves
                    .filter((s) => countOn(counts, [s]) > 0 || !counts.length)
                    .map((s) => ({ value: s.key, label: `${shelfLabel(t, s)} · ${countOn(counts, [s])}` })),
                ]}
              />
            </div>
          ) : null}
          <ShopGrid
            query={query}
            title={pick ? t(`marketplace:vitrine.pick.${pick}`) : type ? productTypeLabel(t, type) : null}
            page={page}
            onPage={(to) => set({ p: to > 1 ? String(to) : null })}
            filters={filters}
            onFilters={() => setFiltering(true)}
          />
        </>
      )}
      {filtering ? (
        <BottomSheet
          label={t("marketplace:vitrine.filters")}
          title={t("marketplace:vitrine.filters")}
          onClose={() => setFiltering(false)}
        >
          <div className="mc-shop__filters">
            <h3>{t("marketplace:vitrine.sort")}</h3>
            <Chips
              label={t("marketplace:vitrine.sort")}
              wrap
              value={sort}
              onChange={(value) => set({ sort: value === "recommended" ? null : value })}
              options={SORTS.map((s) => ({ value: s, label: t(`marketplace:vitrine.sortBy.${s}`) }))}
            />
            <h3>{t("marketplace:shop.rarity")}</h3>
            <Chips
              label={t("marketplace:shop.rarity")}
              wrap
              value={rarity}
              onChange={(value) => set({ r: value || null })}
              options={[
                { value: "", label: t("marketplace:vitrine.all") },
                ...RARITIES.map((r) => ({ value: r, label: t(`marketplace:rarity.${r}`) })),
              ]}
            />
            <h3>{t("marketplace:vitrine.filters")}</h3>
            <fieldset className="mc-chips" data-wrap>
              <legend className="mc-sr">{t("marketplace:vitrine.filters")}</legend>
              {ONLY.map((flag) => (
                <button
                  key={flag}
                  type="button"
                  className="mc-chip"
                  aria-pressed={only.includes(flag)}
                  onClick={() =>
                    set({
                      only:
                        (only.includes(flag) ? only.filter((f) => f !== flag) : [...only, flag]).join(",") ||
                        null,
                    })
                  }
                >
                  {only.includes(flag) ? <Icon name="check" size={14} /> : null}
                  {t(`marketplace:vitrine.only.${flag}`)}
                </button>
              ))}
            </fieldset>
            <h3>{t("marketplace:vitrine.animated")}</h3>
            <Chips
              label={t("marketplace:vitrine.animated")}
              wrap
              value={still ? "off" : "on"}
              onChange={(value) => setStillPreviews(value === "off")}
              options={[
                { value: "on", label: t("media:center.shop.animatedOn") },
                { value: "off", label: t("media:center.shop.animatedOff") },
              ]}
            />
            {filters ? (
              <button
                type="button"
                className="mc-button"
                onClick={() => set({ sort: null, r: null, only: null })}
              >
                <Icon name="close" size={18} />
                {t("media:center.shop.clearFilters")}
              </button>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

/** The products of a department, a search or a pick: their number, the filters' button, a page of them. */
function ShopGrid({
  query,
  title,
  page,
  onPage,
  filters,
  onFilters,
}: {
  query: ShopQuery;
  title: string | null;
  page: number;
  onPage: (page: number) => void;
  filters: number;
  onFilters: () => void;
}) {
  const t = useT();
  const head = useRef<HTMLDivElement>(null);
  const shown = useShopPage(query, PAGE, true, page);
  const items = shown.data?.items ?? [];
  const total = shown.data?.total ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE));
  const beyond = Boolean(shown.data) && !shown.isPlaceholderData && page > pages;
  // an address kept from a longer list: its last page
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, when the page asked for is past the end
  useEffect(() => {
    if (beyond) onPage(pages);
  }, [beyond]);
  return (
    <>
      <div ref={head} className="mc-shop__head mc-pad">
        {title ? <h2 className="mc-row__title">{title}</h2> : null}
        <div className="mc-shop__count">
          <p className="mc-muted" aria-live="polite">
            {shown.isPending ? "\u00a0" : t("media:center.shop.count", { count: total })}
          </p>
          <button type="button" className="mc-chip" aria-pressed={filters > 0} onClick={onFilters}>
            <Icon name="sliders" size={15} />
            {t("marketplace:vitrine.filters")}
            {filters ? ` · ${filters}` : ""}
          </button>
        </div>
      </div>
      {shown.isPending || beyond ? (
        <Ghosts count={4} />
      ) : !items.length ? (
        <Empty icon="shop" title={t("media:center.shop.nothing")} />
      ) : (
        <>
          <div className="mc-shop__grid" aria-busy={shown.isPlaceholderData}>
            {items.map((product, i) => (
              <span
                key={product.key}
                className="mc-shop__cell"
                style={{ "--i": Math.min(i, 12) } as CSSProperties}
              >
                <ShopCard product={product} />
              </span>
            ))}
          </div>
          {pages > 1 ? (
            <div className="mc-shop__pager mc-pad">
              <Pager
                page={page}
                pages={pages}
                onPage={(to) => {
                  onPage(to);
                  head.current?.scrollIntoView?.({ block: "start" });
                }}
              />
            </div>
          ) : null}
        </>
      )}
    </>
  );
}

/** The shop's front, as the portal's showcase: the spotlight, the picks made for me, then the departments. */
function ShopFront({
  departments,
  counts,
  onDepartment,
  onPick,
}: {
  departments: Department[];
  counts: Array<{ type: string; category: string | null; count: number }>;
  onDepartment: (key: string) => void;
  onPick: (key: string) => void;
}) {
  const t = useT();
  const cards = useCollectsCards();
  const featured = useShopPage({ pick: "featured" }, 8).data?.items ?? [];
  const picks = PICKS.filter((pick) => pick !== "mediacards" || cards);
  return (
    <div className="mc-shop__shelves">
      {featured.length ? <Spotlight items={featured} /> : null}
      {picks.map((pick) => (
        <PickShelf key={pick} pick={pick} onAll={() => onPick(pick)} />
      ))}
      <Section title={t("marketplace:vitrine.browse")}>
        <Tiles label={t("marketplace:vitrine.browse")}>
          {departments.map((d) => {
            const count = countOn(counts, d.shelves);
            if (counts.length && !count) return null;
            return (
              <Tile
                key={d.key}
                icon={d.icon}
                label={t(`marketplace:department.${d.key}`)}
                hint={count ? t("media:center.shop.count", { count }) : undefined}
                tone="shop"
                onClick={() => onDepartment(d.key)}
              />
            );
          })}
        </Tiles>
      </Section>
    </div>
  );
}

/** One of the showcase's picks (within reach, on sale…), a dozen of its products, « see all » for the others. */
function PickShelf({ pick, onAll }: { pick: string; onAll: () => void }) {
  const t = useT();
  const first = useShopPage({ pick }, RAIL).data;
  if (!first?.items.length) return null;
  return (
    <ProductRail
      title={
        pick === "afford"
          ? t("marketplace:vitrine.affordCount", { count: first.total })
          : t(`marketplace:vitrine.pick.${pick}`)
      }
      items={first.items}
      more={t("marketplace:vitrine.seeAll")}
      onMore={onAll}
    />
  );
}

/** The showcase's spotlight: the featured products, one at a time in large, swiped or by their dots. */
function Spotlight({ items }: { items: Product[] }) {
  const t = useT();
  const navigate = useNavigate();
  const nameOf = useProductName();
  const [index, setIndex] = useState(0);
  const start = useRef<number | null>(null);
  const swiped = useRef(false);
  const current = items[index % items.length];
  if (!current) return null;
  // a swipe shows the next (or the one before); a tap opens it
  const onDown = (event: React.PointerEvent) => {
    start.current = event.clientX;
    swiped.current = false;
  };
  const onUp = (event: React.PointerEvent) => {
    const from = start.current;
    start.current = null;
    if (from === null || Math.abs(event.clientX - from) < 40) return;
    swiped.current = true;
    setIndex((i) => (i + (event.clientX < from ? 1 : items.length - 1)) % items.length);
  };
  return (
    <section
      className="mc-spotlight"
      data-rarity={current.rarity}
      aria-label={t("marketplace:vitrine.spotlight")}
    >
      <button
        type="button"
        className="mc-spotlight__slide"
        onPointerDown={onDown}
        onPointerUp={onUp}
        onClick={() => {
          if (swiped.current) return;
          navigate(`/app/shop/product/${encodeURIComponent(current.key)}`, { viewTransition: true });
        }}
      >
        <span className="mc-spotlight__art" aria-hidden="true">
          <LazyArt key={current.key} product={current} size="sheet" />
        </span>
        <span className="mc-spotlight__text">
          <small>
            <Icon name="star" size={13} />
            {t("marketplace:vitrine.spotlight")} · {t(`marketplace:rarity.${current.rarity ?? "common"}`)}
          </small>
          <strong>{nameOf(current)}</strong>
          {current.price_coins ? (
            <Coins amount={priceOf(current)} was={current.discount ? current.price_coins : null} />
          ) : null}
        </span>
      </button>
      {items.length > 1 ? (
        <div className="mc-spotlight__dots">
          {items.map((p, i) => (
            <button
              key={p.key}
              type="button"
              aria-label={t("marketplace:vitrine.slide", { index: i + 1, total: items.length })}
              aria-pressed={i === index % items.length}
              onClick={() => setIndex(i)}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function ProductRail({
  title,
  items,
  more,
  onMore,
}: {
  title: string;
  items: Product[];
  more?: string | undefined;
  onMore?: (() => void) | undefined;
}) {
  return (
    <Section title={title} more={more} onMore={more ? onMore : undefined}>
      <div className="mc-shop__rail">
        {items.map((product) => (
          <ShopCard key={product.key} product={product} />
        ))}
      </div>
    </Section>
  );
}

export function ProductView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const navigate = useNavigate();
  const { key = "" } = useParams();
  const query = useProduct(key);
  const nameOf = useProductName();
  const acquire = useAcquire(key);
  const coins = useProgression().data?.coins;
  const [confirming, setConfirming] = useState(false);
  const [bought, setBought] = useState(false);
  const requestKey = useRef<string>("");
  const product = query.data;

  if (query.isPending)
    return (
      <Screen title={t("nav:nav.marketplace")} scrolled={scrolled} back="/app/shop">
        <Ghosts count={3} />
      </Screen>
    );
  if (!product)
    return (
      <Screen title={t("nav:nav.marketplace")} scrolled={scrolled} back="/app/shop">
        <Empty page icon="shop" title={t("marketplace:product.notFound")} />
      </Screen>
    );

  const name = nameOf(product);
  const price = priceOf(product);
  const checks = (product.eligibility ?? []).filter((c) => c.name !== "stock");
  const unmet = checks.some((c) => !c.met);
  const soldOut = product.remaining === 0;
  const ownedOnce = product.owned && !product.repeatable;
  const short = typeof coins === "number" && price > coins;
  const icon = product.icon ?? TYPE_ICONS[product.type] ?? "shop";
  const startBuying = () => {
    requestKey.current = newRequestKey();
    acquire.reset();
    setConfirming(true);
  };
  const buy = () =>
    acquire.mutate(requestKey.current, {
      onSuccess: () => {
        setConfirming(false);
        setBought(true);
      },
    });

  return (
    <Screen title={name} scrolled={scrolled} back="/app/shop" className="mc-shop">
      {/* the portal's own sheet: its art at full size, what it is, holds and costs, its conditions, a try-on */}
      <div className="mc-product__sheet">
        <ProductSheet product={product} />
        <TryOn product={product} />
      </div>

      <div className="mc-product__actions mc-pad">
        {bought ? (
          <div className="mc-bought" role="status">
            <span className="mc-bought__burst" aria-hidden="true">
              <Icon name="check" size={34} />
            </span>
            <strong>{t("media:center.shop.bought", { name })}</strong>
            {product.config_required ? (
              <button
                type="button"
                className="mc-button mc-button--primary"
                onClick={() => navigate(`/marketplace/products/${encodeURIComponent(product.key)}`)}
              >
                <Icon name="settings" size={18} />
                {t("media:center.shop.configure")}
              </button>
            ) : (
              <button type="button" className="mc-button" onClick={() => navigate("/app/shop/owned")}>
                <Icon name="package" size={18} />
                {t("marketplace:owned.title")}
              </button>
            )}
          </div>
        ) : ownedOnce ? (
          <p className="mc-product__state">
            <Icon name="check" size={18} />
            {t("marketplace:buy.owned")}
          </p>
        ) : soldOut ? (
          <p className="mc-product__state">{t("marketplace:buy.soldOut")}</p>
        ) : product.locked || unmet ? (
          <button type="button" className="mc-button mc-button--block" disabled>
            <Icon name="lock" size={18} />
            {t("marketplace:buy.locked")}
          </button>
        ) : (
          <>
            <button
              type="button"
              className="mc-button mc-button--primary mc-button--block mc-button--big"
              disabled={short}
              onClick={startBuying}
            >
              <Icon name="shop" size={18} />
              {price ? t("marketplace:buy.cta", { price: format.number(price) }) : t("marketplace:buy.free")}
            </button>
            {short ? (
              <p className="mc-muted mc-center">
                {t("media:center.shop.short", { amount: format.number(price - (coins ?? 0)) })}
              </p>
            ) : null}
          </>
        )}
      </div>

      {confirming ? (
        <BottomSheet
          label={t("marketplace:buy.confirm")}
          title={t("marketplace:buy.confirm")}
          onClose={() => setConfirming(false)}
          footer={
            <div className="mc-bsheet__buttons" data-even>
              <button type="button" className="mc-button" onClick={() => setConfirming(false)}>
                {t("marketplace:buy.cancel")}
              </button>
              <button
                type="button"
                className="mc-button mc-button--primary"
                disabled={acquire.isPending}
                onClick={buy}
              >
                <Icon name={acquire.isPending ? "spinner" : "check"} size={18} />
                {t("marketplace:buy.confirm")}
              </button>
            </div>
          }
        >
          <div className="mc-confirm">
            <span className="mc-product__art mc-product__art--small" aria-hidden="true">
              <Icon name={icon} size={30} />
            </span>
            <strong>{name}</strong>
            <p>
              {price
                ? t("marketplace:buy.confirmText", { price: format.number(price) })
                : t("marketplace:buy.free")}
            </p>
            {price && typeof coins === "number" ? (
              <p className="mc-muted">
                {t("media:center.shop.after", { amount: format.number(coins - price) })}
              </p>
            ) : null}
            {acquire.isError ? (
              <p className="mc-error" role="alert">
                {t("media:center.shop.failed")}
              </p>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
    </Screen>
  );
}

export function OwnedView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const go = useGo();
  const purchases = usePurchases();
  const list = purchases.data ?? [];
  return (
    <Screen title={t("marketplace:owned.title")} scrolled={scrolled} back="/app/shop">
      {purchases.isPending ? (
        <Ghosts count={4} />
      ) : !list.length ? (
        <Empty page icon="package" title={t("marketplace:owned.empty")} />
      ) : (
        <Group>
          {list.map((row) => (
            <Item
              key={row.id}
              icon={TYPE_ICONS[row.product_type] ?? "shop"}
              title={row.product_name}
              subtitle={`${productTypeLabel(t, row.product_type)} · ${t("marketplace:owned.boughtOn", {
                date: format.date(row.acquired_at),
              })}`}
              meta={row.price_paid ? <Coins amount={row.price_paid} /> : undefined}
              onClick={() => go(`/marketplace/products/${encodeURIComponent(row.product_key)}`)}
              external
            />
          ))}
        </Group>
      )}
    </Screen>
  );
}

// --- projects ------------------------------------------------------------------------------------------------
function Funding({ project }: { project: Project }) {
  const t = useT();
  const format = useFormat();
  const { goal_amount: goal, reserved, consumed } = project.totals;
  const gathered = reserved + consumed;
  return (
    <span className="mc-funding">
      {goal ? (
        <Progress percent={(gathered / goal) * 100} label={t("marketplace:projects.gathered")} />
      ) : null}
      <small>
        {goal
          ? t("marketplace:projects.goal", { gathered: format.number(gathered), goal: format.number(goal) })
          : `${format.number(gathered)} · ${t("marketplace:projects.gathered")}`}
      </small>
    </span>
  );
}

export function ProjectsView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const projects = useProjects();
  const list = projects.data ?? [];
  return (
    <Screen title={t("marketplace:projects.title")} scrolled={scrolled} back="/app/play">
      {projects.isPending ? (
        <Ghosts count={4} />
      ) : !list.length ? (
        <Empty
          page
          icon="rocket"
          title={t("marketplace:projects.empty")}
          hint={t("marketplace:projects.intro")}
        />
      ) : (
        <ul className="mc-projects">
          {list.map((project) => (
            <li key={project.id}>
              <button
                type="button"
                className="mc-project"
                onClick={() => navigate(`/app/projects/${project.id}`, { viewTransition: true })}
              >
                <span className="mc-project__head">
                  <strong>{project.title}</strong>
                  <Pill tone={project.accepts_funding ? "info" : undefined}>
                    {t(`marketplace:state.${project.state}`)}
                  </Pill>
                </span>
                <Funding project={project} />
                <small className="mc-muted">
                  {t("marketplace:projects.funders", { count: project.totals.funders })}
                </small>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Screen>
  );
}

interface Rules {
  min_funding?: number;
  max_funding_per_user?: number;
}

export function ProjectView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const format = useFormat();
  const ago = useAgo();
  const go = useGo();
  const id = useId();
  const { id: projectId = "" } = useParams();
  const query = useProject(projectId);
  const funders = useProjectFunders(projectId);
  const fund = useFund(projectId);
  const profile = Boolean(useMe().data?.profile_of);
  const canFund = useHasPermission("marketplace.purchase") && !profile;
  const [amount, setAmount] = useState("");
  const [acknowledged, setAcknowledged] = useState(false);
  const [done, setDone] = useState(false);
  const requestKey = useRef(newRequestKey());
  const project = query.data;

  if (query.isPending)
    return (
      <Screen title={t("marketplace:projects.title")} scrolled={scrolled} back="/app/projects">
        <Ghosts count={3} />
      </Screen>
    );
  if (!project)
    return (
      <Screen title={t("marketplace:projects.title")} scrolled={scrolled} back="/app/projects">
        <Empty page icon="rocket" title={t("media:center.shop.noProject")} />
      </Screen>
    );

  const list = funders.data ?? [];
  const mine = list.filter((f) => f.me).reduce((sum, f) => sum + f.amount, 0);
  const rules = (project.funding_rules ?? {}) as Rules;
  const min = rules.min_funding ?? 1;
  const cap = rules.max_funding_per_user ?? 0;
  const room = cap ? Math.max(cap - mine, 0) : 0;
  const quick = [...new Set([50, 100, 250, room].filter((n) => n >= min && n <= room))].sort((a, b) => a - b);
  const value = Number(amount);
  const valid = Number.isInteger(value) && value >= min && value <= room && acknowledged;
  const send = () =>
    fund.mutate(
      { amount: value, requestKey: requestKey.current },
      {
        onSuccess: () => {
          setDone(true);
          setAmount("");
          setAcknowledged(false);
          requestKey.current = newRequestKey();
        },
      },
    );

  return (
    <Screen title={project.title} scrolled={scrolled} back="/app/projects" className="mc-shop">
      <section className="mc-project mc-project--hero">
        <span className="mc-project__head">
          <Pill tone={project.accepts_funding ? "info" : undefined}>
            {t(`marketplace:state.${project.state}`)}
          </Pill>
          <small className="mc-muted">{ago(project.updated_at)}</small>
        </span>
        <Funding project={project} />
        <span className="mc-play__figures">
          <span>
            <strong>{format.number(project.totals.reserved + project.totals.consumed)}</strong>
            <small>{t("marketplace:projects.gathered")}</small>
          </span>
          <span>
            <strong>{format.number(project.totals.funders)}</strong>
            <small>{t("marketplace:funding.backers")}</small>
          </span>
          <span>
            <strong>{format.number(mine)}</strong>
            <small>{t("marketplace:funding.mine")}</small>
          </span>
        </span>
        {project.proposal_ref && !project.proposal_ref.startsWith("purchase:") ? (
          <button
            type="button"
            className="mc-link"
            onClick={() => go(`/community/proposals/${project.proposal_ref}`)}
          >
            {t("marketplace:project.proposal")}
            <Icon name="chevron-right" size={16} />
          </button>
        ) : null}
      </section>

      <Section title={t("marketplace:funding.contribute")}>
        <div className="mc-play__card mc-pad-card mc-fund">
          {done ? (
            <div className="mc-bought" role="status">
              <span className="mc-bought__burst" aria-hidden="true">
                <Icon name="heart" size={30} />
              </span>
              <strong>{t("marketplace:funding.done")}</strong>
            </div>
          ) : null}
          {!project.accepts_funding ? (
            <p className="mc-muted">{t("marketplace:funding.closed")}</p>
          ) : !canFund ? (
            <p className="mc-muted">{t("media:center.shop.cannotFund")}</p>
          ) : room <= 0 ? (
            <p className="mc-muted">
              {cap ? t("marketplace:funding.capped") : t("marketplace:funding.closed")}
            </p>
          ) : (
            <>
              {quick.length ? (
                <fieldset className="mc-chips" data-wrap>
                  <legend className="mc-sr">{t("marketplace:funding.quick")}</legend>
                  {quick.map((n) => (
                    <button
                      key={n}
                      type="button"
                      className="mc-chip"
                      aria-pressed={value === n}
                      onClick={() => setAmount(String(n))}
                    >
                      {n === room
                        ? t("marketplace:funding.max", { amount: format.number(n) })
                        : format.number(n)}
                    </button>
                  ))}
                </fieldset>
              ) : null}
              <label className="mc-field" htmlFor={`${id}-amount`}>
                <span>{t("marketplace:funding.amount")}</span>
                <input
                  id={`${id}-amount`}
                  type="number"
                  inputMode="numeric"
                  min={min}
                  max={room}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                />
                <small className="mc-muted">
                  {t("marketplace:funding.room", { min: format.number(min), max: format.number(room) })}
                </small>
              </label>
              <label className="mc-check" htmlFor={`${id}-ack`}>
                <input
                  id={`${id}-ack`}
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                <span>{t("marketplace:funding.acknowledge")}</span>
              </label>
              <button
                type="button"
                className="mc-button mc-button--primary mc-button--block"
                disabled={!valid || fund.isPending}
                onClick={send}
              >
                <Icon name={fund.isPending ? "spinner" : "heart"} size={18} />
                {t("marketplace:funding.submit")}
              </button>
              {fund.isError ? (
                <p className="mc-error" role="alert">
                  {t("marketplace:funding.error")}
                </p>
              ) : null}
            </>
          )}
        </div>
      </Section>

      <Section title={t("marketplace:funders.title", { count: list.length })}>
        {!list.length ? (
          <Empty icon="users" title={t("marketplace:funders.empty")} />
        ) : (
          <Group>
            {list.map((funder, i) => (
              <Item
                key={funder.user_id ?? `anonymous-${i}`}
                icon={funder.me ? "user" : "users"}
                title={
                  funder.me
                    ? `${funder.name ?? t("marketplace:funders.anonymous")} (${t("marketplace:funders.you")})`
                    : (funder.name ?? t("marketplace:funders.anonymous"))
                }
                subtitle={t("marketplace:funders.since", { date: format.date(funder.since) })}
                meta={<Coins amount={funder.amount} />}
              />
            ))}
          </Group>
        )}
      </Section>
    </Screen>
  );
}
