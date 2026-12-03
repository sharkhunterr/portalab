import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CoinBadge } from "../../../design-system/components/Badges";
import { Button } from "../../../design-system/components/Button";
import { Icon } from "../../../design-system/components/Icon";
import { Dialog, Drawer } from "../../../design-system/components/Overlays";
import { PageHeader } from "../../../design-system/components/PageHeader";
import { EmptyState, Skeleton } from "../../../design-system/components/Placeholders";
import { FunctionalState } from "../../../design-system/state/FunctionalState";
import { useFormat } from "../../../i18n/format/useFormat";
import { useT } from "../../../i18n/hooks/useT";
import { Switch } from "../../account/SettingsKit";
import { HdTag, isHdProduct } from "../../appearance/Rarity";
import { useCollectsCards } from "../../cards/collects";
import { useProgression } from "../../gamification/api";
import { BoostTag } from "../../gamification/boost";
import { type Product, useDescribe, useProduct, useProducts } from "../api";
import { BOOSTER_EVENT } from "../boosters/api";
import { BoosterHistory } from "../boosters/Boosters";
import {
  DEPARTMENTS,
  type Department,
  departmentOf,
  departmentOfProduct,
  onShelf,
  shelfLabel,
  usePluginShelves,
  withPluginShelves,
} from "../catalog/departments";
import { LazyArt } from "../catalog/LazyArt";
import { Price, priceOf } from "../catalog/Price";
import { setStillPreviews, useStillPreviews } from "../catalog/stillPreviews";
import { useEquipment } from "../equip";
import { ProductSheet, PurchaseBar, TryOn } from "../product/ProductSheet";
import { productTypeLabel } from "../typeLabel";
import "../marketplace.css";
import "./vitrine.css";

/**
 * ``/marketplace`` — the shop, as a showcase (issue 244: the trial became the shop, the classic one is
 * gone): a rail of departments and their shelves with the member's balance, a spotlight of the featured
 * products, picks made for the member (within reach, on sale, nearly sold out, boosters, free), a grid that
 * sorts and filters, and a product opened in a side panel so the browsing stays in view. Bought with Coins
 * earned on the portal, never real money.
 *
 * Links from elsewhere land on a department (``?d=``, or ``?department=`` as before), one kind of product
 * (``?type=``, an « in the shop » link) or a product's sheet (``?product=``).
 */

const RARITIES = ["common", "rare", "epic", "legendary"] as const;
const RANK: Record<string, number> = { legendary: 0, epic: 1, rare: 2, common: 3 };
const SORTS = ["recommended", "priceAsc", "priceDesc", "rarity", "name"] as const;
const ONLY = ["afford", "unowned", "deal"] as const;
const RENDERS = ["hd", "standard"] as const; // drawn by the graphics chip (HD) or not
const PAGE = 24;
const RAIL = 12;

type Pick = "afford" | "deal" | "soon" | "boosters" | "mediacards" | "free";

const owned = (p: Product) => Boolean(p.owned && !p.repeatable);
const soldOut = (p: Product) => p.remaining === 0 && !owned(p);
const price = (p: Product) => priceOf(p) ?? 0;

const ORDER: Record<(typeof SORTS)[number], (a: Product, b: Product) => number> = {
  recommended: (a, b) =>
    Number(soldOut(a)) - Number(soldOut(b)) ||
    Number(b.featured) - Number(a.featured) ||
    Number(Boolean(b.discount)) - Number(Boolean(a.discount)) ||
    price(a) - price(b),
  priceAsc: (a, b) => price(a) - price(b),
  priceDesc: (a, b) => price(b) - price(a),
  rarity: (a, b) => (RANK[a.rarity] ?? 3) - (RANK[b.rarity] ?? 3) || price(b) - price(a),
  name: (a, b) => a.name.localeCompare(b.name),
};

/** The picks made for the member: each a rule over the shop. */
function picks(coins: number): Record<Pick, (p: Product) => boolean> {
  const buyable = (p: Product) => !owned(p) && !soldOut(p);
  return {
    afford: (p) => buyable(p) && price(p) > 0 && price(p) <= coins,
    deal: (p) => buyable(p) && Boolean(p.discount),
    soon: (p) => buyable(p) && p.remaining != null && p.remaining > 0 && p.remaining <= 5,
    boosters: (p) => buyable(p) && p.type === "booster",
    mediacards: (p) => buyable(p) && p.type === "card_booster", // issue 243: apart from the looks' boosters
    free: (p) => buyable(p) && !p.price_coins,
  };
}

/** A product as a tile: its art (which tells its kind, stock and level), a ribbon when on sale, rarity, kind,
 * price or owned. */
function Tile({ product, onOpen }: { product: Product; onOpen: (p: Product) => void }) {
  const t = useT();
  const gear = useEquipment();
  const mine = owned(product);
  const worn = mine && gear.equipped(product);
  const rarity = product.rarity ?? "common";
  return (
    <li
      className="vitrine-tile"
      data-rarity={rarity}
      data-owned={mine || undefined}
      data-soldout={soldOut(product) || undefined}
      data-deal={product.discount && !mine ? "true" : undefined}
    >
      <Link
        to={`/marketplace/products/${product.key}`}
        className="vitrine-tile__open"
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          onOpen(product);
        }}
      >
        <span className="vitrine-tile__art">
          <LazyArt product={product} />
          {product.discount && !mine && !soldOut(product) ? (
            <span className="vitrine-deal" title={product.discount.name}>
              <Icon name="flame" size={12} />
              {t("marketplace:deal.percent", { percent: product.discount.percent })}
            </span>
          ) : product.lent && !mine ? (
            <span className="vitrine-deal" data-lent>
              <Icon name="gift" size={12} />
              {t("marketplace:lent.free")}
            </span>
          ) : null}
        </span>
        {soldOut(product) ? (
          <span className="vitrine-tile__flags">
            <span className="vitrine-flag">{t("marketplace:stock.soldOut")}</span>
          </span>
        ) : null}
        <span className="vitrine-tile__meta">
          <span className="vitrine-tile__kind">
            <span className="vitrine-tile__gem" aria-hidden="true" />
            {isHdProduct(product) ? <HdTag /> : null}
            <span className="vitrine-tile__kindtext">
              {t(`marketplace:rarity.${rarity}`)} · {productTypeLabel(t, product.type)}
            </span>
          </span>
          <strong className="vitrine-tile__name">{product.name}</strong>
          <span className="vitrine-tile__price">
            {mine ? (
              <span className="vitrine-tile__mine">
                <Icon name="check" size={14} />
                {t(worn ? "marketplace:equip.equipped" : "marketplace:product.owned")}
              </span>
            ) : product.price_coins ? (
              <Price product={product} compact />
            ) : (
              <span className="ds-badge">{t("marketplace:purchase.free")}</span>
            )}
          </span>
        </span>
      </Link>
    </li>
  );
}

/** The featured products, one large at a time, turning by themselves (not while pointed at or focused). */
function Spotlight({ items, onOpen }: { items: Product[]; onOpen: (p: Product) => void }) {
  const t = useT();
  const describe = useDescribe();
  const [index, setIndex] = useState(0);
  const [held, setHeld] = useState(false);
  useEffect(() => {
    const still =
      held ||
      items.length < 2 ||
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ||
      document.documentElement.dataset.motion === "none";
    if (still) return;
    const timer = window.setInterval(() => setIndex((i) => (i + 1) % items.length), 8000);
    return () => window.clearInterval(timer);
  }, [held, items.length]);
  const current = items[index % Math.max(1, items.length)];
  if (!current) return null;
  return (
    <section
      className="vitrine-spotlight"
      data-rarity={current.rarity ?? "common"}
      aria-label={t("marketplace:vitrine.spotlight")}
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      onFocus={() => setHeld(true)}
      onBlur={() => setHeld(false)}
    >
      <div key={current.key} className="vitrine-spotlight__slide">
        <span className="vitrine-spotlight__art">
          <LazyArt product={current} size="sheet" />
        </span>
        <div className="vitrine-spotlight__text">
          <span className="vitrine-spotlight__eyebrow">
            <Icon name="star" size={14} />
            {t("marketplace:vitrine.spotlight")} · {t(`marketplace:rarity.${current.rarity ?? "common"}`)}
            <span className="visually-hidden">
              {t("marketplace:vitrine.slide", { index: index + 1, total: items.length })}
            </span>
          </span>
          <h2>{current.name}</h2>
          {describe(current) ? <p>{describe(current)}</p> : null}
          <div className="vitrine-spotlight__actions">
            {owned(current) ? (
              <span className="vitrine-tile__mine">
                <Icon name="check" size={16} /> {t("marketplace:product.owned")}
              </span>
            ) : current.price_coins ? (
              <Price product={current} />
            ) : null}
            <Button variant="primary" onClick={() => onOpen(current)}>
              {t("marketplace:vitrine.see")}
              <Icon name="chevron-right" size={16} />
            </Button>
          </div>
        </div>
      </div>
      {items.length > 1 ? (
        <div className="vitrine-spotlight__thumbs">
          {items.map((p, i) => (
            <button
              key={p.key}
              type="button"
              className="vitrine-spotlight__thumb"
              data-rarity={p.rarity ?? "common"}
              aria-pressed={i === index}
              aria-label={p.name}
              title={p.name}
              onClick={() => setIndex(i)}
            >
              <LazyArt product={p} size="mini" />
            </button>
          ))}
        </div>
      ) : null}
    </section>
  );
}

/** A row of picks that scrolls sideways, with its arrows and « See all ». */
function Rail({
  icon,
  title,
  note,
  tone,
  items,
  onAll,
  children,
}: {
  icon: string;
  title: string;
  /** a line under the title (the sale's campaigns and when they end) */
  note?: string | undefined;
  tone?: "deal" | undefined;
  items: Product[];
  onAll: () => void;
  children: (p: Product) => ReactNode;
}) {
  const t = useT();
  const list = useRef<HTMLUListElement>(null);
  const slide = (way: number) =>
    list.current?.scrollBy({ left: way * list.current.clientWidth * 0.85, behavior: "smooth" });
  if (!items.length) return null;
  return (
    <section className="vitrine-rail" data-tone={tone} aria-label={title}>
      <header className="vitrine-rail__head">
        <div className="vitrine-rail__title">
          <h2>
            <Icon name={icon} size={18} />
            {title}
            <span className="vitrine-count">{items.length}</span>
          </h2>
          {note ? <p>{note}</p> : null}
        </div>
        <span className="vitrine-rail__nav">
          <button
            type="button"
            className="vitrine-rail__arrow"
            onClick={() => slide(-1)}
            aria-label={t("marketplace:vitrine.prev")}
          >
            <Icon name="chevron-left" size={16} />
          </button>
          <button
            type="button"
            className="vitrine-rail__arrow"
            onClick={() => slide(1)}
            aria-label={t("marketplace:vitrine.next")}
          >
            <Icon name="chevron-right" size={16} />
          </button>
          <Button variant="ghost" onClick={onAll}>
            {t("marketplace:vitrine.seeAll")}
          </Button>
        </span>
      </header>
      <ul ref={list} className="vitrine-rail__list">
        {items.slice(0, RAIL).map(children)}
      </ul>
    </section>
  );
}

/** The pages shown around the current one: the first, the last, its neighbours; « … » between. */
function around(page: number, pages: number): (number | null)[] {
  const wanted = [...new Set([1, page - 1, page, page + 1, pages])]
    .filter((n) => n >= 1 && n <= pages)
    .sort((a, b) => a - b);
  const out: (number | null)[] = [];
  for (const n of wanted) {
    const last = out[out.length - 1];
    if (typeof last === "number" && n - last > 1) out.push(null);
    out.push(n);
  }
  return out;
}

/** Issue 382: the products a page at a time — fewer previews drawn at once than an ever longer list. */
function Pager({ page, pages, onPage }: { page: number; pages: number; onPage: (page: number) => void }) {
  const t = useT();
  return (
    <nav className="vitrine-pager" aria-label={t("marketplace:vitrine.pages")}>
      <button
        type="button"
        className="vitrine-pager__step"
        disabled={page <= 1}
        aria-label={t("marketplace:vitrine.pagePrev")}
        onClick={() => onPage(page - 1)}
      >
        <Icon name="chevron-left" size={16} />
      </button>
      {around(page, pages).map((n, index) =>
        n === null ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: a gap has no identity of its own
          <span key={`gap-${index}`} className="vitrine-pager__gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            className="vitrine-pager__page"
            aria-current={n === page ? "page" : undefined}
            aria-label={t("marketplace:vitrine.pageNumber", { page: n })}
            onClick={() => onPage(n)}
          >
            {n}
          </button>
        ),
      )}
      <button
        type="button"
        className="vitrine-pager__step"
        disabled={page >= pages}
        aria-label={t("marketplace:vitrine.pageNext")}
        onClick={() => onPage(page + 1)}
      >
        <Icon name="chevron-right" size={16} />
      </button>
    </nav>
  );
}

/** A phone's width: a product opens in a modal there, a side panel would be cramped. */
function useNarrow(query = "(max-width: 40rem)"): boolean {
  const [narrow, setNarrow] = useState(() => window.matchMedia?.(query).matches ?? false);
  useEffect(() => {
    const list = window.matchMedia?.(query);
    if (!list) return;
    const change = () => setNarrow(list.matches);
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return narrow;
}

/** A product opened in a side panel (a modal on a phone): its sheet and purchase, the browsing kept. */
function ProductPanel({ product, onClose }: { product: Product; onClose: () => void }) {
  const t = useT();
  const full = useProduct(product.key);
  const data = full.data ?? product;
  const narrow = useNarrow();
  useEffect(() => {
    window.addEventListener(BOOSTER_EVENT, onClose);
    return () => window.removeEventListener(BOOSTER_EVENT, onClose);
  }, [onClose]);
  const Panel = narrow ? Dialog : Drawer;
  return (
    <Panel
      open
      size="lg"
      onOpenChange={(open) => (open ? undefined : onClose())}
      title={data.name}
      closeLabel={t("marketplace:purchase.close")}
      trigger={<span hidden />}
      footer={
        <>
          <TryOn product={data} />
          <div data-protected="">
            <PurchaseBar product={data} />
          </div>
        </>
      }
    >
      <div className="vitrine-sheet" data-deal={data.discount && !owned(data) ? "true" : undefined}>
        {data.discount && !owned(data) && !soldOut(data) ? (
          <span className="vitrine-deal" title={data.discount.name}>
            <Icon name="flame" size={14} />
            {t("marketplace:deal.percent", { percent: data.discount.percent })}
          </span>
        ) : null}
        <ProductSheet product={data} />
      </div>
    </Panel>
  );
}

export default function VitrinePage() {
  const t = useT();
  const format = useFormat();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");
  const [opened, setOpened] = useState<Product | null>(null);
  const progression = useProgression().data;
  const coins = progression?.coins ?? 0;
  const products = useProducts({ category: "", q: q.trim() });
  const pluginShelves = usePluginShelves();
  const departments = useMemo(
    () =>
      withPluginShelves(
        DEPARTMENTS,
        pluginShelves,
        (products.data ?? []).map((p) => p.type),
      ),
    [pluginShelves, products.data],
  );

  const type = params.get("type") ?? ""; // an « in the shop » link: one kind of product
  const department = departments.find(
    (d) =>
      d.key ===
      (params.get("d") ?? params.get("department") ?? (type ? departmentOf(type, departments) : null)),
  );
  const shelf = department?.shelves.find((s) => s.key === params.get("s"));
  const pick = params.get("pick") as Pick | null;
  const sort = (SORTS as readonly string[]).includes(params.get("sort") ?? "")
    ? (params.get("sort") as (typeof SORTS)[number])
    : "recommended";
  const rarity = params.get("r") ?? "";
  const only = (params.get("only") ?? "").split(",").filter(Boolean);
  const home = !department && !pick && !q.trim();

  // issue 382: any other change goes back to the first page
  const set = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    next.delete("p");
    for (const [name, value] of Object.entries(changes)) {
      if (value) next.set(name, value);
      else next.delete(name);
    }
    setParams(next);
  };
  const go = (d: string | null, s: string | null = null) =>
    set({ d, s, pick: null, type: null, department: null });
  const toggle = (flag: string) =>
    set({ only: (only.includes(flag) ? only.filter((f) => f !== flag) : [...only, flag]).join(",") || null });

  // issue 243: a member who plays without the cards is not offered their boosters
  const collects = useCollectsCards();
  const all = useMemo(
    () => (products.data ?? []).filter((p) => collects || p.type !== "card_booster"),
    [products.data, collects],
  );
  const rule = picks(coins);
  const counts = useMemo(() => {
    const byDepartment: Record<string, number> = {};
    const byShelf: Record<string, number> = {};
    for (const p of all) {
      const key = departmentOfProduct(p, departments);
      byDepartment[key] = (byDepartment[key] ?? 0) + 1;
      for (const s of departments.find((d) => d.key === key)?.shelves ?? []) {
        if (onShelf(s, p)) byShelf[`${key}/${s.key}`] = (byShelf[`${key}/${s.key}`] ?? 0) + 1;
      }
    }
    return { byDepartment, byShelf };
  }, [all, departments]);
  const affordable = all.filter(rule.afford).length;
  const still = useStillPreviews();

  const render = params.get("hd") ?? "";
  const scoped = useMemo(
    () =>
      all
        .filter((p) => !department || departmentOfProduct(p, departments) === department.key)
        .filter((p) => !shelf || onShelf(shelf, p))
        .filter((p) => !type || p.type === type)
        .filter((p) => !pick || rule[pick]?.(p))
        .filter((p) => !rarity || p.rarity === rarity)
        .filter((p) => !only.includes("afford") || rule.afford(p))
        .filter((p) => !only.includes("unowned") || !owned(p))
        .filter((p) => !only.includes("deal") || Boolean(p.discount))
        .sort(ORDER[sort]),
    [all, department, departments, shelf, type, pick, rarity, only, sort, rule],
  );
  const renders = { hd: scoped.filter(isHdProduct), standard: scoped.filter((p) => !isHdProduct(p)) };
  const listed = render === "hd" || render === "standard" ? renders[render] : scoped;
  const pages = Math.max(1, Math.ceil(listed.length / PAGE));
  const page = Math.min(pages, Math.max(1, Number.parseInt(params.get("p") ?? "1", 10) || 1));
  const browse = useRef<HTMLElement>(null);
  const turn = (to: number) => {
    set({ p: to > 1 ? String(to) : null });
    browse.current?.scrollIntoView?.({ block: "start", behavior: "smooth" });
  };

  // a product sheet asked for from elsewhere (« ?product=key »)
  const wanted = params.get("product");
  useEffect(() => {
    if (!wanted || !products.data) return;
    const found = products.data.find((p) => p.key === wanted);
    if (found) setOpened(found);
    const next = new URLSearchParams(params);
    next.delete("product");
    setParams(next, { replace: true });
  }, [wanted, products.data, params, setParams]);

  // the sale: its campaigns and the soonest end
  const discounts = all.filter(rule.deal).flatMap((p) => (p.discount ? [p.discount] : []));
  const ends = discounts
    .map((d) => (d.ends_at ? Date.parse(d.ends_at) : Number.NaN))
    .filter((at) => !Number.isNaN(at))
    .sort((a, b) => a - b)[0];
  const sale = discounts.length
    ? [
        [...new Set(discounts.map((d) => d.name))].join(" · "),
        ends ? t("marketplace:vitrine.dealEnds", { when: format.relative((ends - Date.now()) / 1000) }) : "",
      ]
        .filter(Boolean)
        .join(" — ")
    : undefined;
  const tile = (p: Product) => <Tile key={p.key} product={p} onOpen={setOpened} />;
  const spotlight = all
    .filter((p) => p.featured && !soldOut(p))
    .sort(ORDER.rarity)
    .slice(0, 6);
  const heading = type
    ? productTypeLabel(t, type)
    : shelf
      ? shelfLabel(t, shelf)
      : department
        ? t(`marketplace:department.${department.key}`)
        : pick
          ? t(`marketplace:vitrine.pick.${pick}`)
          : q.trim()
            ? t("marketplace:vitrine.searchResults", { q: q.trim() })
            : t("marketplace:vitrine.everything");

  return (
    <div className="vitrine">
      <PageHeader
        icon="store"
        title={t("marketplace:catalog.title")}
        context={t("marketplace:vitrine.intro")}
      />

      <div className="vitrine__layout">
        <aside
          className="vitrine-side"
          data-browsing={!home || undefined}
          aria-label={t("marketplace:vitrine.nav")}
        >
          <div className="vitrine-wallet">
            <span className="vitrine-wallet__label">
              <Icon name="wallet" size={14} />
              {t("marketplace:vitrine.wallet")}
            </span>
            <CoinBadge amount={coins} label={t("gamification:value.coins")} />
            <button
              type="button"
              className="vitrine-wallet__afford"
              onClick={() => set({ d: null, s: null, pick: "afford" })}
            >
              {t("marketplace:vitrine.affordCount", { count: affordable })}
            </button>
          </div>

          <label className="vitrine-search">
            <Icon name="search" size={16} />
            <span className="visually-hidden">{t("marketplace:catalog.search")}</span>
            <input
              type="search"
              value={q}
              maxLength={64}
              placeholder={t("marketplace:catalog.search")}
              onChange={(e) => {
                setQ(e.target.value);
                if (params.has("p")) set({});
              }}
            />
          </label>
          {/* issue 381: the previews' motion off while browsing — a product opened still moves */}
          <div className="vitrine-motion">
            <Switch
              role="switch"
              aria-checked={!still}
              checked={!still}
              label={t("marketplace:vitrine.animated")}
              onChange={(event) => setStillPreviews(!event.target.checked)}
            />
          </div>

          {/* on a phone: the departments as a grid of tiles on the showcase's home */}
          <h2 className="vitrine-nav__title">{t("marketplace:vitrine.browse")}</h2>
          <nav className="vitrine-nav">
            <button
              type="button"
              className="vitrine-nav__item"
              aria-current={home ? "page" : undefined}
              onClick={() => {
                setQ("");
                setParams({});
              }}
            >
              <Icon name="sparkles" size={16} />
              <span>{t("marketplace:vitrine.home")}</span>
            </button>
            {departments.map((d: Department) => {
              const open = department?.key === d.key;
              return (
                <div key={d.key} className="vitrine-nav__group" data-open={open || undefined}>
                  <button
                    type="button"
                    className="vitrine-nav__item"
                    aria-current={open && !shelf ? "page" : undefined}
                    aria-expanded={open}
                    onClick={() => go(d.key)}
                  >
                    <Icon name={d.icon} size={16} />
                    <span>{t(`marketplace:department.${d.key}`)}</span>
                    <span className="vitrine-count">{counts.byDepartment[d.key] ?? 0}</span>
                  </button>
                  {open && d.shelves.length > 1 ? (
                    <ul className="vitrine-nav__shelves">
                      {d.shelves.map((s) =>
                        counts.byShelf[`${d.key}/${s.key}`] ? (
                          <li key={s.key}>
                            <button
                              type="button"
                              aria-current={shelf?.key === s.key ? "page" : undefined}
                              onClick={() => go(d.key, s.key)}
                            >
                              <span>{shelfLabel(t, s)}</span>
                              <span className="vitrine-count">{counts.byShelf[`${d.key}/${s.key}`]}</span>
                            </button>
                          </li>
                        ) : null,
                      )}
                    </ul>
                  ) : null}
                </div>
              );
            })}
          </nav>

          <footer className="vitrine-side__links">
            <Link to="/marketplace/owned">
              <Icon name="package" size={14} />
              {t("marketplace:vitrine.purchases")}
            </Link>
            <Link to="/marketplace/reserve">
              <Icon name="gift" size={14} />
              {t("marketplace:vitrine.reserve")}
            </Link>
          </footer>
        </aside>

        <main className="vitrine__main">
          {products.isPending ? (
            <Skeleton shape="tile" count={6} label={t("marketplace:catalog.title")} />
          ) : null}
          {products.isError ? (
            <FunctionalState state="unavailable" onRetry={() => products.refetch()} />
          ) : null}

          {products.data && home ? (
            <>
              <Spotlight items={spotlight} onOpen={setOpened} />
              {(
                [
                  ["deal", "flame"],
                  ["afford", "wallet"],
                  ["soon", "hourglass"],
                  ["boosters", "sparkles"],
                  ["mediacards", "layers"],
                  ["free", "gift"],
                ] as const
              ).map(([key, icon]) => (
                <Rail
                  key={key}
                  icon={icon}
                  title={t(`marketplace:vitrine.pick.${key}`)}
                  tone={key === "deal" ? "deal" : undefined}
                  note={key === "deal" ? sale : undefined}
                  items={all.filter(rule[key]).sort(key === "afford" ? ORDER.priceDesc : ORDER.recommended)}
                  onAll={() => set({ pick: key })}
                >
                  {tile}
                </Rail>
              ))}
            </>
          ) : null}

          {products.data && !home ? (
            <section ref={browse} className="vitrine-browse" aria-label={heading}>
              <header className="vitrine-browse__head">
                {/* on a phone: back to the departments' tiles */}
                <button
                  type="button"
                  className="vitrine-back"
                  onClick={() => {
                    setQ("");
                    setParams({});
                  }}
                >
                  <Icon name="chevron-left" size={16} />
                  {t("marketplace:vitrine.departments")}
                </button>
                <h2>
                  {heading}
                  <span className="vitrine-count">
                    {t("marketplace:vitrine.results", { count: listed.length })}
                  </span>
                  {/* #54/#55: the boost in progress (bought now, the next one starts after it) */}
                  {shelf?.key === "perks" && progression?.boost ? (
                    <BoostTag boost={progression.boost} />
                  ) : null}
                </h2>
                {type ? (
                  <fieldset className="vitrine-chips" aria-label={t("marketplace:vitrine.filters")}>
                    <button
                      type="button"
                      aria-pressed
                      onClick={() => set({ type: null, d: department?.key ?? null })}
                    >
                      <Icon name="close" size={14} />
                      {t("marketplace:shop.allTypes")}
                    </button>
                  </fieldset>
                ) : null}
                {department && department.shelves.length > 1 ? (
                  <fieldset
                    className="vitrine-chips vitrine-shelves"
                    aria-label={t("marketplace:shop.byType")}
                  >
                    <button type="button" aria-pressed={!shelf} onClick={() => go(department.key)}>
                      <Icon name={department.icon} size={14} />
                      <span>{t("marketplace:vitrine.all")}</span>
                      <span className="vitrine-count">{counts.byDepartment[department.key] ?? 0}</span>
                    </button>
                    {department.shelves.map((s) =>
                      counts.byShelf[`${department.key}/${s.key}`] ? (
                        <button
                          key={s.key}
                          type="button"
                          aria-pressed={shelf?.key === s.key}
                          onClick={() => go(department.key, s.key)}
                        >
                          <Icon name={s.icon} size={14} />
                          <span>{shelfLabel(t, s)}</span>
                          <span className="vitrine-count">
                            {counts.byShelf[`${department.key}/${s.key}`]}
                          </span>
                        </button>
                      ) : null,
                    )}
                  </fieldset>
                ) : null}
              </header>

              <div className="vitrine-tools">
                <label className="vitrine-sort">
                  <span>{t("marketplace:vitrine.sort")}</span>
                  <select
                    value={sort}
                    onChange={(e) => set({ sort: e.target.value === "recommended" ? null : e.target.value })}
                  >
                    {SORTS.map((s) => (
                      <option key={s} value={s}>
                        {t(`marketplace:vitrine.sortBy.${s}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <fieldset className="vitrine-chips" aria-label={t("marketplace:shop.rarity")}>
                  {RARITIES.map((r) => (
                    <button
                      key={r}
                      type="button"
                      data-rarity={r}
                      aria-pressed={rarity === r}
                      onClick={() => set({ r: rarity === r ? null : r })}
                    >
                      <span className="vitrine-tile__gem" aria-hidden="true" />
                      {t(`marketplace:rarity.${r}`)}
                    </button>
                  ))}
                </fieldset>
                <fieldset className="vitrine-chips" aria-label={t("marketplace:vitrine.render")}>
                  {RENDERS.map((kind) => (
                    <button
                      key={kind}
                      type="button"
                      aria-pressed={render === kind}
                      disabled={!renders[kind].length && render !== kind}
                      onClick={() => set({ hd: render === kind ? null : kind })}
                    >
                      <Icon name={kind === "hd" ? "cpu" : "image"} size={14} />
                      {t(`marketplace:vitrine.renders.${kind}`)}
                      <span className="vitrine-count">{renders[kind].length}</span>
                    </button>
                  ))}
                </fieldset>
                <fieldset className="vitrine-chips" aria-label={t("marketplace:vitrine.filters")}>
                  {ONLY.map((flag) => (
                    <button
                      key={flag}
                      type="button"
                      aria-pressed={only.includes(flag)}
                      onClick={() => toggle(flag)}
                    >
                      {only.includes(flag) ? <Icon name="check" size={14} /> : null}
                      {t(`marketplace:vitrine.only.${flag}`)}
                    </button>
                  ))}
                </fieldset>
              </div>

              {listed.length ? (
                <>
                  <ul className="vitrine-grid">{listed.slice((page - 1) * PAGE, page * PAGE).map(tile)}</ul>
                  {pages > 1 ? <Pager page={page} pages={pages} onPage={turn} /> : null}
                </>
              ) : (
                <EmptyState
                  icon="shop"
                  title={t("marketplace:shop.nothing")}
                  action={
                    <Button
                      variant="secondary"
                      onClick={() => {
                        setQ("");
                        set({ r: null, only: null, pick: null, sort: null, hd: null });
                      }}
                    >
                      {t("marketplace:shop.reset")}
                    </Button>
                  }
                />
              )}
              {department?.key === "boosters" ? <BoosterHistory /> : null}
            </section>
          ) : null}
        </main>
      </div>
      {opened ? <ProductPanel product={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  );
}
