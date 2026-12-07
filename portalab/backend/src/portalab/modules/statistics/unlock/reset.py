"""Issue 557 — every member back to zero: the statistics a level or an achievement unlocked for good
(``stats.unlocks``) lock again, to be unlocked anew; the statistics themselves (what the members did) stay."""

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.modules.statistics.models import Unlock


class StatisticsReset:
    async def preview(self, session: AsyncSession) -> ResetPreview:
        members = frozenset((await session.execute(select(Unlock.user_id).distinct())).scalars())
        count = int(await session.scalar(select(func.count()).select_from(Unlock)) or 0)
        return ResetPreview(counts={"unlocks": count}, members=members)

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        result = await session.execute(delete(Unlock))
        return ResetOutcome(counts={"unlocks": int(getattr(result, "rowcount", 0) or 0)})
