"""Issue 557 — every member back to zero: the shop's side of the administrators' progression reset.

Erased, for every member: what they own (bought, offered or won in a booster — a household pot's copies with
them) with its refunds (append-only, their guards set aside inside the reset's transaction) and the requests
their purchases opened, the boosters they opened, their reserve and their fundings of the community projects
(the Coins those held are gone with the ledger; a project's total is computed from them, live). What they wore
on their profile goes when it is sold in the shop (a title, a badge, a design sold, the film backdrop banner
when sold); a free design stays worn. Once committed, each purchase's effect is withdrawn as a revoke would
(a permission granted, a plugin, an assistant's capacity) — but an access to a service of the homelab already
given is not taken back by a game's reset. Kept: the catalog (categories, products and their versions,
rarities), the projects with their history and notes, and when each member last looked at their reserve or
at the projects."""

from typing import Any

from sqlalchemy import delete, func, select, true
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.marketplace import OwnershipView
from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.capabilities.themes import PROFILE_SLOTS
from portalab.core.append_only import erase_all_rows
from portalab.modules.marketplace.activation.service import LIVE, USABLE, Activation
from portalab.modules.marketplace.entitlements.reader import CosmeticsReader
from portalab.modules.marketplace.looks.service import CHOICES
from portalab.modules.marketplace.models import (
    BoosterOpening,
    Equipped,
    MarketRequest,
    Ownership,
    Product,
    ProductVersion,
    ProjectFunding,
    ReserveItem,
)
from portalab.modules.marketplace.requests.service import OPEN

# the types whose purchase reached outside the portal (a request handled by hand, an account on a service):
# their requests go with the reset, what was done for them stays done
KEPT_EFFECTS = frozenset({"special_request", "service_access"})


class MarketplaceReset:
    def __init__(self, activation: Activation, cosmetics: CosmeticsReader) -> None:
        self.activation = activation
        self.cosmetics = cosmetics

    async def preview(self, session: AsyncSession) -> ResetPreview:
        async def count(statement: Any) -> int:
            return int(await session.scalar(statement) or 0)

        members: set[Any] = set()
        for model, where in (
            (Ownership, Ownership.state.in_(LIVE)),
            (ReserveItem, ReserveItem.quantity > 0),
            (ProjectFunding, true()),
            (BoosterOpening, true()),
        ):
            members |= set((await session.execute(select(model.user_id).where(where).distinct())).scalars())
        return ResetPreview(
            counts={
                "items": await count(select(func.count()).where(Ownership.state.in_(LIVE))),
                "reserve": await count(select(func.coalesce(func.sum(ReserveItem.quantity), 0))),
                "boosters_opened": await count(select(func.count()).select_from(BoosterOpening)),
                "fundings": await count(select(func.count()).select_from(ProjectFunding)),
                "requests": await count(select(func.count()).where(MarketRequest.state.in_(OPEN))),
                "worn": len(await self._unworn(session)),
            },
            members=frozenset(members),
        )

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        # what each live purchase did, read before it goes, to withdraw it once the reset is committed
        rows = await session.execute(
            select(
                Ownership.id,
                Ownership.user_id,
                Product.key,
                Product.type,
                ProductVersion.payload,
                Ownership.configuration,
            )
            .join(Product, Product.id == Ownership.product_id)
            .join(
                ProductVersion,
                (ProductVersion.product_id == Ownership.product_id)
                & (ProductVersion.version == Ownership.product_version),
            )
            .where(Ownership.state.in_(USABLE), Product.type.not_in(KEPT_EFFECTS))
        )
        views = [
            OwnershipView(id_, user, key, kind, dict(payload or {}), dict(configuration or {}))
            for id_, user, key, kind, payload, configuration in rows
        ]
        taken = await self._unworn(session)
        for row in taken:
            await session.delete(row)
        await session.flush()
        counts = {"worn": len(taken)}
        counts["requests"] = await self._delete(session, MarketRequest)
        counts["refunds"] = await erase_all_rows(session, "marketplace", "refunds")
        for model in (Ownership, BoosterOpening, ReserveItem, ProjectFunding):
            counts[model.__tablename__] = await self._delete(session, model)

        async def withdraw() -> None:
            for view in views:
                await self.activation.deactivate_view(view)

        return ResetOutcome(counts=counts, after_commit=(withdraw,) if views else ())

    @staticmethod
    async def _delete(session: AsyncSession, model: Any) -> int:
        result = await session.execute(delete(model))
        return int(getattr(result, "rowcount", 0) or 0)

    async def _unworn(self, session: AsyncSession) -> list[Equipped]:
        """What nobody will own any more, to take off: the designs sold in the shop, the titles and badges
        (always products), the film backdrop banner when it is sold; a free design stays worn."""
        sold: dict[str, frozenset[str]] = {}
        for slot in CHOICES:
            designs = await self.cosmetics.sold(*PROFILE_SLOTS[slot])
            if slot == "background":  # #79: an ambience sold is also a profile background
                designs |= await self.cosmetics.sold("ambient", "ambient")
            sold[slot] = designs
        backdrop_sold = bool(await self.cosmetics.sold("profile_backdrop", "feature"))
        taken = []
        for row in (await session.execute(select(Equipped))).scalars().all():
            if row.slot in CHOICES:
                off = str((row.value or {}).get("key")) in sold[row.slot]
            elif row.slot == "backdrop":
                off = backdrop_sold
            else:  # title, badges
                off = True
            if off:
                taken.append(row)
        return taken
