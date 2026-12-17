import { type ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { Icon } from "../../../design-system/components/Icon";
import { useT } from "../../../i18n/hooks/useT";
import { useLocaleContext } from "../../../i18n/provider/I18nProvider";
import { usePacks } from "../../cards/api";
import { useCollectsCards } from "../../cards/collects";
import { type OwnershipRow, type Product, useProducts, usePurchases } from "../../marketplace/api";
import {
  localized,
  openBooster,
  type ReserveEntry,
  requestKey,
  useEarlyUnlock,
  useReserve,
  useReserveSeen,
  useUseReserve,
} from "../../marketplace/boosters/api";
import { ProductArt } from "../../marketplace/catalog/ProductArt";
import { NeedsConfiguration } from "../../marketplace/owned/Configure";
import { Empty, Ghosts, Group, Item, Screen, Section } from "./kit";
import { BottomSheet } from "./ui";
import "../../marketplace/marketplace.css";

/**
 * « My reserve » in the phone app (issue 303 on the portal): what I hold to use whenever I want, by what it
 * waits for — a purchase to complete, boosters to open, items to use (extra requests, streak freezes, boosts,
 * passes), items waiting for my level — each a tile; a tap opens its sheet (a booster opens on the stage).
 */
const NOT_PASSABLE = ["theme", "bundle", "booster", "card_booster", "early_unlock"];

function waitingLevel(row: OwnershipRow): number | null {
  const level = row.conditions_snapshot.find((c) => c.kind === "min_level")?.level;
  return typeof level === "number" ? level : null;
}

type Open =
  | { kind: "todo"; row: OwnershipRow }
  | { kind: "use"; entry: ReserveEntry }
  | { kind: "pass"; entry: ReserveEntry }
  | { kind: "locked"; row: OwnershipRow };

export function ReserveView({ scrolled }: { scrolled: boolean }) {
  const t = useT();
  const navigate = useNavigate();
  const reserve = useReserve();
  const purchases = usePurchases();
  const products = useProducts({ category: "", q: "" });
  const seen = useReserveSeen();
  const collects = useCollectsCards();
  const packs = usePacks().data ?? [];
  const [sheet, setSheet] = useState<Open | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const loaded = reserve.isSuccess;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per visit, when the reserve is shown
  useEffect(() => {
    if (loaded) seen.mutate();
  }, [loaded]);
  const items = reserve.data ?? [];
  const byKey = new Map((products.data ?? []).map((p) => [p.key, p]));
  const rows = purchases.data ?? [];
  const todo = rows.filter((row) => row.state === "needs_configuration");
  const locked = rows.filter((row) => row.state === "locked");
  const boosters = items.filter((entry) => entry.booster);
  const usable = items.filter((entry) => !entry.booster);
  const cardPacks = collects ? packs : [];
  const passKey = items.find((entry) => entry.early_unlock)?.product.key ?? null;
  const empty =
    loaded && purchases.isSuccess && !todo.length && !locked.length && !items.length && !cardPacks.length;
  return (
    <Screen title={t("nav:nav.marketplace_reserve")} scrolled={scrolled} back="/app/me">
      {done ? (
        <p className="mc-reserve__done" role="status">
          <Icon name="check" size={16} />
          {done}
        </p>
      ) : null}
      {!loaded ? <Ghosts count={4} /> : null}
      {empty ? (
        <Empty
          icon="potion"
          title={t("marketplace:reserve.empty")}
          hint={t("marketplace:reserve.emptyHint")}
          action={
            <button
              type="button"
              className="mc-button mc-button--primary"
              onClick={() => navigate("/app/shop", { viewTransition: true })}
            >
              <Icon name="shop" size={18} />
              {t("marketplace:reserve.toBoosters")}
            </button>
          }
        />
      ) : null}
      {todo.length ? (
        <Tiles title={t("marketplace:reserve.section.todo")} hint={t("marketplace:reserve.todoHint")}>
          {todo.map((row) => (
            <Tile
              key={row.id}
              product={byKey.get(row.product_key)}
              name={row.product_name}
              note={t("marketplace:reserve.complete")}
              tone="todo"
              onClick={() => setSheet({ kind: "todo", row })}
            />
          ))}
        </Tiles>
      ) : null}
      {boosters.length ? (
        <Tiles title={t("marketplace:reserve.section.open")}>
          {boosters.map((entry) => (
            <Tile
              key={entry.product.key}
              product={entry.product}
              name={entry.product.name}
              count={entry.quantity}
              note={t("marketplace:reserve.open")}
              onClick={() => openBooster(entry.product.key, true)}
            />
          ))}
        </Tiles>
      ) : null}
      {cardPacks.length ? (
        <Group>
          <Item
            icon="layers"
            title={t("media:center.reserve.cardPacks", { count: cardPacks.length })}
            onClick={() => navigate("/app/play/cards", { viewTransition: true })}
          />
        </Group>
      ) : null}
      {usable.length ? (
        <Tiles title={t("marketplace:reserve.section.use")} hint={t("marketplace:reserve.useSectionHint")}>
          {usable.map((entry) => (
            <Tile
              key={entry.product.key}
              product={entry.product}
              name={entry.product.name}
              count={entry.quantity}
              onClick={() => setSheet({ kind: entry.early_unlock ? "pass" : "use", entry })}
            />
          ))}
        </Tiles>
      ) : null}
      {locked.length ? (
        <Tiles
          title={t("marketplace:reserve.section.waiting")}
          hint={t(passKey ? "marketplace:reserve.waitingUnlock" : "marketplace:reserve.waitingHint")}
        >
          {locked.map((row) => {
            const level = waitingLevel(row);
            return (
              <Tile
                key={row.id}
                product={byKey.get(row.product_key)}
                name={row.product_name}
                note={level ? t("marketplace:reserve.unlockWaits", { level }) : undefined}
                tone="locked"
                onClick={() => setSheet({ kind: "locked", row })}
              />
            );
          })}
        </Tiles>
      ) : null}
      {sheet ? (
        <ReserveSheet
          open={sheet}
          product={"row" in sheet ? byKey.get(sheet.row.product_key) : sheet.entry.product}
          waiting={locked}
          passKey={passKey}
          onClose={() => setSheet(null)}
          onDone={(message) => {
            setSheet(null);
            setDone(message);
          }}
        />
      ) : null}
    </Screen>
  );
}

function Tiles({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <Section title={title}>
      {hint ? <p className="mc-muted mc-reserve__hint">{hint}</p> : null}
      <ul className="mc-reserve__tiles">{children}</ul>
    </Section>
  );
}

function Tile({
  product,
  name,
  count,
  note,
  tone,
  onClick,
}: {
  product: Product | undefined;
  name: string;
  count?: number;
  note?: string | undefined;
  tone?: "todo" | "locked";
  onClick: () => void;
}) {
  const t = useT();
  return (
    <li>
      <button type="button" className="mc-reserve__tile" data-tone={tone} onClick={onClick}>
        <span className="mc-reserve__art">
          {product ? <ProductArt product={product} size="mini" /> : <Icon name="sparkles" size={26} />}
          {count && count > 1 ? (
            <span className="mc-reserve__count">{t("marketplace:reserve.quantity", { count })}</span>
          ) : null}
          {tone === "locked" ? (
            <span className="mc-reserve__lock">
              <Icon name="lock" size={14} />
            </span>
          ) : null}
        </span>
        <span className="mc-reserve__name">{name}</span>
        {note ? <small className="mc-reserve__note">{note}</small> : null}
      </button>
    </li>
  );
}

/** A thing of my reserve in a sheet: what it does and its action (use it, unlock one with it, complete it). */
function ReserveSheet({
  open,
  product,
  waiting,
  passKey,
  onClose,
  onDone,
}: {
  open: Open;
  product: Product | undefined;
  waiting: OwnershipRow[];
  passKey: string | null;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useT();
  const { locale } = useLocaleContext();
  const use = useUseReserve();
  const pass = useEarlyUnlock();
  const name = "row" in open ? open.row.product_name : open.entry.product.name;
  const unlock = (key: string, row: OwnershipRow) =>
    pass.mutate(
      { key, target: row.product_key },
      { onSuccess: () => onDone(t("media:center.reserve.unlocked", { name: row.product_name })) },
    );
  const passable = waiting.filter((row) => !NOT_PASSABLE.includes(row.product_type));
  let body: ReactNode = null;
  let footer: ReactNode;
  if (open.kind === "todo") {
    body = <NeedsConfiguration row={open.row} />;
  } else if (open.kind === "use") {
    const entry = open.entry;
    body = (
      <p className="mc-muted">
        {t(entry.needs_configuration ? "marketplace:reserve.useTicket" : "marketplace:reserve.useHint")}{" "}
        {t("marketplace:reserve.left", { count: entry.quantity })}
      </p>
    );
    footer = (
      <button
        type="button"
        className="mc-button mc-button--primary"
        disabled={use.isPending}
        onClick={() =>
          use.mutate(
            { key: entry.product.key, requestKey: requestKey() },
            {
              onSuccess: (result) =>
                onDone(
                  t(
                    result.state === "needs_configuration"
                      ? "media:center.reserve.usedTicket"
                      : "media:center.reserve.used",
                    { name },
                  ),
                ),
            },
          )
        }
      >
        <Icon name={use.isPending ? "spinner" : "zap"} size={18} />
        {t("marketplace:reserve.confirm")}
      </button>
    );
  } else if (open.kind === "pass") {
    body = passable.length ? (
      <div className="mc-settings mc-reserve__pass">
        <ul>
          {passable.map((row) => (
            <Item
              key={row.id}
              icon="lock"
              title={row.product_name}
              subtitle={
                waitingLevel(row)
                  ? t("marketplace:reserve.unlockWaits", { level: waitingLevel(row) ?? 0 })
                  : undefined
              }
              trailing={
                <button
                  type="button"
                  className="mc-button"
                  disabled={pass.isPending}
                  onClick={() => unlock(open.entry.product.key, row)}
                >
                  {t("marketplace:reserve.unlockPick")}
                </button>
              }
            />
          ))}
        </ul>
      </div>
    ) : (
      <p className="mc-muted">{t("marketplace:reserve.unlockNone")}</p>
    );
  } else {
    const row = open.row;
    const level = waitingLevel(row);
    const can = passKey && !NOT_PASSABLE.includes(row.product_type);
    body = (
      <p className="mc-muted">
        {level ? `${t("marketplace:reserve.unlockWaits", { level })} — ` : ""}
        {t(can ? "marketplace:reserve.waitingUnlock" : "marketplace:reserve.waitingHint")}
      </p>
    );
    footer = can ? (
      <button
        type="button"
        className="mc-button mc-button--primary"
        disabled={pass.isPending}
        onClick={() => unlock(passKey, row)}
      >
        <Icon name="key" size={18} />
        {t("marketplace:reserve.unlockPick")}
      </button>
    ) : undefined;
  }
  const description = open.kind === "use" || open.kind === "pass" ? open.entry.product.descriptions : null;
  return (
    <BottomSheet label={name} title={name} onClose={onClose} footer={footer}>
      <div className="mc-reserve__sheet">
        {product ? <ProductArt product={product} size="card" /> : null}
        {description ? <p>{localized(description, locale)}</p> : null}
        {body}
        {use.isError || pass.isError ? (
          <p role="alert" className="mc-reserve__failed">
            {t("marketplace:reserve.failed")}
          </p>
        ) : null}
      </div>
    </BottomSheet>
  );
}
