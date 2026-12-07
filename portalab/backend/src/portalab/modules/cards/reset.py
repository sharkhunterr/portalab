"""Issue 557 — every member back to zero: the cards' side of the administrators' progression reset. The copies
every member owns and the packs they opened go; the sets and their cards (not personal) stay. The boosters
still sealed are the economy's (a balance) and the shop's (the reserve): they go with theirs."""

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.modules.cards.models import Copy, Pack


class CardsReset:
    async def preview(self, session: AsyncSession) -> ResetPreview:
        members = set((await session.execute(select(Copy.user_id).distinct())).scalars())
        members |= set((await session.execute(select(Pack.user_id).distinct())).scalars())
        return ResetPreview(
            counts={
                "cards": int(await session.scalar(select(func.count()).select_from(Copy)) or 0),
                "packs": int(await session.scalar(select(func.count()).select_from(Pack)) or 0),
            },
            members=frozenset(members),
        )

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        copies = await session.execute(delete(Copy))  # before the packs they came from
        packs = await session.execute(delete(Pack))
        return ResetOutcome(
            counts={
                "copies": int(getattr(copies, "rowcount", 0) or 0),
                "packs": int(getattr(packs, "rowcount", 0) or 0),
            }
        )
