import { usePacks } from "../../cards/api";
import { useCollectsCards } from "../../cards/collects";
import { usePurchases } from "../../marketplace/api";
import { useReserve } from "../../marketplace/boosters/api";

/**
 * What waits for me in my reserve, counted for « Me »'s pill: the boosters and card packs to open, the
 * purchases to complete, the items ready to use. What waits for a level does not count — nothing to do yet.
 */
export function useReserveWaiting(): number {
  const reserve = useReserve().data ?? [];
  const purchases = usePurchases().data ?? [];
  const collects = useCollectsCards();
  const packs = usePacks().data ?? [];
  const inReserve = reserve.reduce((sum, entry) => sum + entry.quantity, 0);
  const todo = purchases.filter((row) => row.state === "needs_configuration").length;
  return inReserve + todo + (collects ? packs.length : 0);
}
