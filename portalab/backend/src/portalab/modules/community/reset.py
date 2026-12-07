"""Issue 566 — every member back to zero (issue 557): the community feed's lines that told their progression
go with it — the achievements unlocked, the levels reached, the quests completed — or a profile would still
say « completed a quest » under a level 1 and no achievement. What is not progression stays: the projects
proposed, the votes, the participations."""

from sqlalchemy import delete, distinct, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.modules.community.models import FeedEntry

PROGRESSION_KINDS = ("achievement.unlocked", "user.level_up", "quest.completed")


class CommunityReset:
    async def preview(self, session: AsyncSession) -> ResetPreview:
        told = FeedEntry.kind.in_(PROGRESSION_KINDS)
        count = int(await session.scalar(select(func.count()).select_from(FeedEntry).where(told)) or 0)
        members = (await session.execute(select(distinct(FeedEntry.actor_user_id)).where(told))).scalars()
        return ResetPreview(counts={"feed": count}, members=frozenset(members))

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        result = await session.execute(delete(FeedEntry).where(FeedEntry.kind.in_(PROGRESSION_KINDS)))
        return ResetOutcome(counts={"feed": int(getattr(result, "rowcount", 0) or 0)})
