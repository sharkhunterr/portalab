import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "../../../../api/client";
import {
  AdminEmpty,
  AdminSection,
  AdminTable,
  AdminToolbar,
  SearchBox,
} from "../../../../design-system/admin/AdminKit";
import {
  type BulkAction,
  BulkBar,
  LayoutSwitch,
  useLayoutPreference,
  useSelection,
} from "../../../../design-system/admin/Selection";
import { Button } from "../../../../design-system/components/Button";
import { SelectField } from "../../../../design-system/components/Field";
import { Icon } from "../../../../design-system/components/Icon";
import { FunctionalState } from "../../../../design-system/state/FunctionalState";
import { useFormat } from "../../../../i18n/format/useFormat";
import { useT } from "../../../../i18n/hooks/useT";
import type { Category, Product } from "../../api";
import {
  DEPARTMENTS,
  departmentOfProduct,
  shelfLabel,
  usePluginShelves,
  withPluginShelves,
} from "../../catalog/departments";
import { ProductArt } from "../../catalog/ProductArt";
import { productTypeLabel } from "../../typeLabel";
import { withConfirmation } from "../confirm";
import { PresentationDialog } from "../ProductEditor";
import { useCatalogPage } from "./api";

const PAGE = 40;
const STATES = ["available", "unavailable", "draft", "archived"] as const;
type Transition = "publish" | "unavailable" | "archive";

/** One product's move, through its own route (its rights, its audit line); ``confirm``: asked when the
 * server wants a confirmation (publishing). */
function moveProduct(key: string, transition: Transition, confirm: () => boolean) {
  return withConfirmation(
    (confirmation) =>
      api.POST("/api/v1/admin/marketplace/products/{key}/{transition}", {
        params: { path: { key, transition } },
        body: { confirmation: confirmation ?? null },
      }),
    confirm,
  );
}

/** Which products a move applies to — as the card's buttons (an archived product stays archived). */
export const CAN: Record<Transition, (p: Product) => boolean> = {
  publish: (p) => p.state !== "available" && p.state !== "archived",
  unavailable: (p) => p.state === "available",
  archive: (p) => p.state !== "archived",
};

/**
 * #98 — the catalogue a page at a time (the whole shop is over a thousand products: drawing them all made
 * the page crawl), searched by name or key, filtered by type and state; each product's presentation,
 * publication and withdrawal as before.
 */
export function CatalogTab({ categories }: { categories: Category[] }) {
  const t = useT();
  const client = useQueryClient();
  const [q, setQ] = useState("");
  const [type, setType] = useState("");
  const [state, setState] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const page = useCatalogPage({ q: q.trim(), type, state, limit });
  const refresh = () => client.invalidateQueries({ queryKey: ["marketplace"] });
  const [message, setMessage] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: async (action: () => Promise<unknown>) => action(),
    onSuccess: () => {
      setMessage(t("marketplace:admin.done"));
      void refresh();
    },
    onError: () => setMessage(t("marketplace:admin.error")),
  });
  const move = (key: string, transition: Transition) =>
    run.mutate(() => moveProduct(key, transition, () => window.confirm(t("marketplace:admin.confirm"))));
  const [layout, setLayout] = useLayoutPreference("marketplace.catalog");
  const types = Object.entries(page.data?.types ?? {}).sort((a, b) => b[1] - a[1]);
  const items = (page.data?.items ?? []) as Product[];
  // 030: a plugin's product shows where the shop puts it (the department and shelf its manifest names)
  const departments = withPluginShelves(
    DEPARTMENTS,
    usePluginShelves(),
    items.map((p) => p.type),
  );
  const placeOf = (product: Product) => {
    if (!product.type.startsWith("plugin:")) return "";
    const department = departmentOfProduct(product, departments);
    const shelf = departments
      .find((d) => d.key === department)
      ?.shelves.find((s) => s.types.includes(product.type));
    return ` · ${t(`marketplace:department.${department}`)}${shelf ? ` › ${shelfLabel(t, shelf)}` : ""}`;
  };
  return (
    <AdminSection
      title={t("marketplace:admin.products")}
      icon="shop"
      description={
        page.data
          ? t("marketplace:shopadmin.catalogCount", { shown: items.length, total: page.data.total })
          : undefined
      }
    >
      <AdminToolbar>
        <SearchBox
          value={q}
          onChange={(value) => {
            setQ(value);
            setLimit(PAGE);
          }}
          label={t("marketplace:shopadmin.findProduct")}
        />
        <SelectField
          label={t("marketplace:shopadmin.type")}
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setLimit(PAGE);
          }}
        >
          <option value="">{t("marketplace:shopadmin.allTypes")}</option>
          {types.map(([key, count]) => (
            <option key={key} value={key}>
              {productTypeLabel(t, key)} ({count})
            </option>
          ))}
        </SelectField>
        <SelectField
          label={t("marketplace:shopadmin.col.state")}
          value={state}
          onChange={(e) => {
            setState(e.target.value);
            setLimit(PAGE);
          }}
        >
          <option value="">{t("marketplace:shopadmin.allStates")}</option>
          {STATES.map((s) => (
            <option key={s} value={s}>
              {t(`marketplace:productState.${s}`)}
            </option>
          ))}
        </SelectField>
        <LayoutSwitch value={layout} onChange={setLayout} />
      </AdminToolbar>
      {message ? <p role="status">{message}</p> : null}
      {page.isError ? <FunctionalState state="unavailable" onRetry={() => page.refetch()} /> : null}
      {page.isPending ? <FunctionalState state="loading" /> : null}
      {page.data && !items.length ? <AdminEmpty icon="shop" title={t("marketplace:shopadmin.none")} /> : null}
      {items.length && layout === "list" ? (
        <CatalogTable items={items} categories={categories} placeOf={placeOf} onSaved={refresh} />
      ) : null}
      {layout === "cards" ? (
        <ul className="admin-products">
          {items.map((p) => (
            <li key={p.key} className="admin-product" data-rarity={p.rarity ?? "common"}>
              <ProductArt product={p} size="mini" />
              <div className="admin-product__body">
                <strong>{p.name}</strong>
                <span className="widget__meta">
                  {productTypeLabel(t, p.type)} · {t(`marketplace:rarity.${p.rarity ?? "common"}`)} · v
                  {p.version}
                  {placeOf(p)}
                  {p.price_coins ? ` · ${p.price_coins} Coins` : ""}
                  {p.supply ? ` · ${p.remaining ?? 0}/${p.supply}` : ""}
                  {p.min_level ? ` · ${t("marketplace:card.level", { level: p.min_level })}` : ""}
                </span>
                <span className="ds-badge" data-state={p.state}>
                  {t(`marketplace:productState.${p.state}`)}
                  {p.featured ? ` · ${t("marketplace:shop.featured")}` : ""}
                </span>
              </div>
              <div className="admin-product__actions">
                <PresentationDialog product={p} categories={categories} onSaved={refresh} />
                {CAN.publish(p) ? (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("marketplace:admin.publish")}
                    title={t("marketplace:admin.publish")}
                    onClick={() => move(p.key, "publish")}
                  >
                    <Icon name="check" size={18} />
                  </Button>
                ) : null}
                {CAN.unavailable(p) ? (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("marketplace:admin.unavailable")}
                    title={t("marketplace:admin.unavailable")}
                    onClick={() => move(p.key, "unavailable")}
                  >
                    <Icon name="hide" size={18} />
                  </Button>
                ) : null}
                {CAN.archive(p) ? (
                  <Button
                    variant="secondary"
                    size="icon"
                    aria-label={t("marketplace:admin.archive")}
                    title={t("marketplace:admin.archive")}
                    onClick={() => move(p.key, "archive")}
                  >
                    <Icon name="trash" size={18} />
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {page.data && items.length < page.data.total ? (
        <Button variant="secondary" onClick={() => setLimit((n) => n + PAGE)} disabled={page.isFetching}>
          {t("marketplace:shopadmin.more")}
        </Button>
      ) : null}
    </AdminSection>
  );
}

const productKey = (p: Product) => p.key;

/**
 * Issue 601: the compact list — one line per product loaded (the page shown so far, not the whole shop),
 * ticked and published, withdrawn or archived together.
 */
function CatalogTable({
  items,
  categories,
  placeOf,
  onSaved,
}: {
  items: Product[];
  categories: Category[];
  placeOf: (p: Product) => string;
  onSaved: () => unknown;
}) {
  const t = useT();
  const format = useFormat();
  const selection = useSelection(items, productKey);
  const action = (key: Transition, icon: string): BulkAction<Product> => ({
    key,
    icon,
    label: t(`marketplace:admin.${key}`),
    applies: CAN[key],
    // the whole selection was confirmed once: each product's own confirmation is given as it comes
    run: (p) => moveProduct(p.key, key, () => true),
    done: (count) => t(`marketplace:shopadmin.bulk.done.${key}`, { count }),
  });
  const actions: BulkAction<Product>[] = [
    {
      ...action("publish", "check"),
      confirm: {
        title: (count) => t("marketplace:shopadmin.bulk.publishTitle", { count }),
        description: t("marketplace:shopadmin.bulk.publishHint"),
        action: t("marketplace:admin.publish"),
        tone: "primary",
      },
    },
    action("unavailable", "hide"),
    {
      ...action("archive", "trash"),
      confirm: {
        title: (count) => t("marketplace:shopadmin.bulk.archiveTitle", { count }),
        description: t("marketplace:shopadmin.bulk.archiveHint"),
        action: t("marketplace:admin.archive"),
      },
    },
  ];
  return (
    <div className="admin-list catalog-table">
      <BulkBar
        selection={selection}
        actions={actions}
        hint={t("marketplace:shopadmin.bulk.none", { count: items.length })}
        onSettled={onSaved}
      />
      <AdminTable
        label={t("marketplace:admin.products")}
        rows={items}
        rowKey={productKey}
        selection={selection}
        pickLabel={(p) => t("core:bulk.pick", { name: p.name })}
        dense
        columns={[
          {
            key: "name",
            header: t("marketplace:shopadmin.col.product"),
            primary: true,
            render: (p) => (
              <span className="catalog-table__name" data-rarity={p.rarity ?? "common"}>
                <span className="catalog-table__dot" aria-hidden="true" />
                <span>{p.name}</span>
                {p.featured ? <Icon name="star" size={14} label={t("marketplace:shop.featured")} /> : null}
              </span>
            ),
          },
          {
            key: "state",
            header: t("marketplace:shopadmin.col.state"),
            meta: true,
            render: (p) => (
              <span className="ds-badge catalog-table__state" data-state={p.state}>
                {t(`marketplace:productState.${p.state}`)}
              </span>
            ),
          },
          {
            key: "type",
            header: t("marketplace:shopadmin.type"),
            meta: true,
            render: (p) => (
              <span className="catalog-table__type">
                {productTypeLabel(t, p.type)}
                {placeOf(p)}
              </span>
            ),
          },
          {
            key: "rarity",
            header: t("marketplace:admin.rarity"),
            phone: "hide",
            render: (p) => (
              <span className="catalog-table__rarity">{t(`marketplace:rarity.${p.rarity ?? "common"}`)}</span>
            ),
          },
          {
            key: "price",
            header: t("marketplace:shopadmin.col.coins"),
            align: "end",
            phone: "hide",
            render: (p) => (p.price_coins ? format.number(p.price_coins) : "—"),
          },
        ]}
        actions={(p) => <PresentationDialog product={p} categories={categories} onSaved={onSaved} />}
      />
    </div>
  );
}
