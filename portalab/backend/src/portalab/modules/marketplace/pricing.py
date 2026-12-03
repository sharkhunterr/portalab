"""Prices (027): a product's price **now** — its Coins price less the best reduction of the campaigns
active at that instant (``campaigns.discounts``) for the product or its category. Without the Campaigns
module, or when it fails, the price is the catalog price (a failure never blocks a purchase)."""

from collections.abc import Sequence
from datetime import datetime
from uuid import UUID

from portalab.capabilities.campaigns import (
    DISCOUNTS,
    LENDS,
    LentTheme,
    ShopDiscount,
    best_discount,
    discounted,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.modules.marketplace.observability import log


async def active_discounts(capabilities: CapabilityRegistry, at: datetime) -> Sequence[ShopDiscount]:
    try:
        providers = capabilities.system_providers(DISCOUNTS)
        if not providers:
            return []
        return list(await providers[0].provider.active_discounts(at))
    except Exception:
        log.warning("campaign discounts unavailable")
        return []


async def lent_themes(capabilities: CapabilityRegistry, user: UUID) -> dict[tuple[str, str], LentTheme]:
    """Issue 525: the looks the campaigns running for this member lend them free, by (kind, look key):
    interface themes and animated backgrounds."""
    try:
        providers = capabilities.system_providers(LENDS)
        if not providers:
            return {}
        return {
            (getattr(lend, "kind", "theme"), lend.theme): lend
            for lend in await providers[0].provider.lent_themes(user)
        }
    except Exception:
        log.warning("campaign lends unavailable")
        return {}


def price_now(
    discounts: Sequence[ShopDiscount],
    product: str,
    category: str | None,
    price: int | None,
    season: str | None = None,
) -> tuple[int | None, ShopDiscount | None]:
    if not price:
        return price, None
    discount = best_discount(discounts, product, category, season)
    return (discounted(price, discount.percent), discount) if discount else (price, None)
