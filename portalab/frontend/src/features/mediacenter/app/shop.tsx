import { useQuery } from "@tanstack/react-query";
import { type CSSProperties, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { LazyArt } from "../../marketplace/catalog/LazyArt";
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
  useCategories,
  useFund,
  useProduct,
  useProject,
  useProjectFunders,
  useProjects,
  usePurchases,
} from "../../marketplace/api";
import { TYPE_ICONS } from "../../marketplace/catalog/ProductPoster";
import { productTypeLabel } from "../../marketplace/typeLabel";
import { Empty, Ghosts, Group, Item, Pill, Screen, Section, useAgo, useGo } from "./kit";
import { BottomSheet, Chips, Progress, Sentinel } from "./ui";
import "./play.css";

/**
 * The shop and the community's projects in the phone app (issue 548): my coins at the top, the departments as
 * chips, a search, the products as cards (their price — the campaign's struck beside the usual one — owned or
 * locked); a product's screen tells what it is and what it asks, then buys it after a confirmation (once only,
 * whatever the network does: an idempotency key per purchase) with a little celebration. What needs settings
 * after purchase is set on the portal's page. My purchases; the projects with how far their funding got, each
 * one funded right there.
 */

/** A new key for one purchase or one contribution (the server counts it once, however many times it is sent). */
function newRequestKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `req-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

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

/** The shop's whole catalogue, asked once and kept a while (the shop, its shelves, the « play » hub share it):
 * choosing a department or typing filters it in the phone, with no new request. */
export function useCatalogue(enabled = true) {
  return useQuery({
    queryKey: ["marketplace", "products", {}],
    enabled,
    staleTime: 5 * 60_000,
    queryFn: async () =>
      ((await api.GET("/api/v1/marketplace/products", { params: { query: {} } })).data ?? []) as Product[],
  });
}

const PAGE = 30;

function useDebounced<T>(value: T, ms = 220): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase();
}

export function ShopView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const id = useId();
  const nameOf = useProductName();
  const categories = useCategories();
  const [category, setCategory] = useState("");
  const [typed, setTyped] = useState("");
  const q = fold(useDebounced(typed.trim()));
  const catalogue = useCatalogue();
  const all = catalogue.data ?? [];
  const [shown, setShown] = useState(PAGE);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new filter starts from its first cards
  useEffect(() => setShown(PAGE), [category, q]);
  const browsing = !category && !q;
  const list = useMemo(
    () =>
      browsing
        ? []
        : all.filter(
            (p) =>
              (!category || p.category === category) &&
              (!q ||
                fold(nameOf(p)).includes(q) ||
                Object.values(p.names ?? {}).some((n) => fold(String(n)).includes(q)) ||
                fold(productTypeLabel(t, p.type)).includes(q)),
          ),
    [all, category, q, nameOf, t, browsing],
  );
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
          {categories.data?.length ? (
            <Chips
              label={t("marketplace:vitrine.departments")}
              value={category}
              onChange={setCategory}
              options={[
                { value: "", label: t("marketplace:vitrine.everything") },
                ...categories.data.map((c) => ({
                  value: c.key,
                  label: t(c.label_key),
                  icon: c.icon ?? undefined,
                })),
              ]}
            />
          ) : null}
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
          placeholder={t("media:center.shop.search")}
          onChange={(event) => setTyped(event.target.value)}
        />
      </label>
      {catalogue.isPending ? (
        <Ghosts count={4} />
      ) : browsing ? (
        <ShopShelves
          products={all}
          categories={categories.data ?? []}
          onCategory={(key) => setCategory(key)}
        />
      ) : !list.length ? (
        <Empty icon="shop" title={t("media:center.shop.nothing")} />
      ) : (
        <>
          <p className="mc-muted mc-pad">{t("media:center.shop.count", { count: list.length })}</p>
          <div className="mc-shop__grid">
            {list.slice(0, shown).map((product, i) => (
              <span
                key={product.key}
                className="mc-shop__cell"
                style={{ "--i": Math.min(i % PAGE, 12) } as CSSProperties}
              >
                <ShopCard product={product} />
              </span>
            ))}
          </div>
          <Sentinel enabled={shown < list.length} onVisible={() => setShown((n) => n + PAGE)} />
        </>
      )}
    </Screen>
  );
}

/** The shop's front: the deals, what is put forward, then each department as a shelf of a dozen. */
function ShopShelves({
  products,
  categories,
  onCategory,
}: {
  products: Product[];
  categories: Array<{ key: string; label_key: string; icon?: string | null }>;
  onCategory: (key: string) => void;
}) {
  const t = useT();
  const coins = useProgression().data?.coins ?? 0;
  // the portal's showcase picks (vitrine): what is for sale, then what I can afford, the deals, the last copies…
  const forSale = products.filter((p) => !(p.owned && !p.repeatable) && p.remaining !== 0);
  const featured = forSale.filter((p) => p.featured).slice(0, 8);
  const picks: Array<[string, Product[]]> = [
    ["afford", forSale.filter((p) => !p.locked && priceOf(p) > 0 && priceOf(p) <= coins)],
    ["deal", forSale.filter((p) => p.discount)],
    ["soon", forSale.filter((p) => p.remaining != null && p.remaining > 0 && p.remaining <= 5)],
    ["boosters", forSale.filter((p) => p.type === "booster")],
    ["mediacards", forSale.filter((p) => p.type === "card_booster")],
    ["free", forSale.filter((p) => !p.price_coins)],
  ];
  return (
    <div className="mc-shop__shelves">
      {featured.length ? <Spotlight items={featured} /> : null}
      {picks.map(([pick, items]) =>
        items.length ? (
          <Shelf
            key={pick}
            title={
              pick === "afford"
                ? t("marketplace:vitrine.affordCount", { count: items.length })
                : t(`marketplace:vitrine.pick.${pick}`)
            }
            items={items.slice(0, 12)}
          />
        ) : null,
      )}
      {categories.map((c) => {
        const items = forSale.filter((p) => p.category === c.key);
        if (!items.length) return null;
        return (
          <Shelf
            key={c.key}
            title={t(c.label_key)}
            items={items.slice(0, 12)}
            more={items.length > 12 ? t("media:center.shop.all", { count: items.length }) : undefined}
            onMore={() => onCategory(c.key)}
          />
        );
      })}
    </div>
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

function Shelf({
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
