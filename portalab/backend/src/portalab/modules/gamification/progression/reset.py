"""Issue 557 — every member back to zero: the economy's side of the administrators' progression reset.

Erased, for every member at once: the ledger (its append-only guards set aside inside the reset's transaction,
a household pot's copies with it), the balances (levels and the boosters to open included), reservations,
withheld gains and anomaly flags, unlocked achievements, quest progress, counters and usage windows, what each
gain was about, streak days, freezes and boosts bought, wheel spins and Advent doors, and the leaderboards'
snapshots (computed again on their next read). Kept: the definitions (reward rules, level curves,
achievements, quests), each member's visibility preference, the plays seen (``play_kinds``: a history of the
sittings, their gains read from the ledger — none before the reset), the events already applied (an old event
delivered again never pays twice) and the erased accounts' list."""

from typing import Any

from sqlalchemy import delete, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.core.append_only import erase_all_rows
from portalab.modules.gamification.models import (
    AdventDoor,
    AnomalyFlag,
    Balance,
    Boost,
    Counter,
    FreezeGrant,
    GainContext,
    LeaderboardSnapshot,
    LedgerTransaction,
    QuestProgress,
    Reservation,
    StreakDay,
    UsageWindow,
    UserAchievement,
    WheelSpin,
    Withheld,
    not_erased,
)

# the per-member state erased, in an order the foreign keys accept (the ledger itself after the reservations)
ERASED: tuple[Any, ...] = (
    Reservation,
    Withheld,
    AnomalyFlag,
    Balance,
    UserAchievement,
    QuestProgress,
    Counter,
    UsageWindow,
    GainContext,
    StreakDay,
    FreezeGrant,
    Boost,
    WheelSpin,
    AdventDoor,
    LeaderboardSnapshot,
)


class GamificationReset:
    async def preview(self, session: AsyncSession) -> ResetPreview:
        rows = await session.execute(
            select(Balance.value, func.coalesce(func.sum(Balance.amount), 0))
            .where(not_erased(Balance.user_id))
            .group_by(Balance.value)
        )
        totals: dict[str, int] = {value: int(amount) for value, amount in rows.all()}

        async def count(model: Any, *where: Any) -> int:
            return int(await session.scalar(select(func.count()).select_from(model).where(*where)) or 0)

        members: set[Any] = set()
        for model in (Balance, UserAchievement, QuestProgress, StreakDay, WheelSpin, AdventDoor):
            members |= set(
                (await session.execute(select(model.user_id).where(not_erased(model.user_id)).distinct()))
                .scalars()
                .all()
            )
        return ResetPreview(
            counts={
                "xp": int(totals.get("xp", 0)),
                "contribution": int(totals.get("contribution", 0)),
                "coins": int(totals.get("coins", 0)),
                "boosters": int(totals.get("booster", 0)),
                "transactions": await count(LedgerTransaction),
                "achievements": await count(UserAchievement),
                "quests": await count(QuestProgress, QuestProgress.completed_at.is_not(None)),
                "streak_days": await count(StreakDay),
                "perks": await count(FreezeGrant) + await count(Boost),
                "spins": await count(WheelSpin) + await count(AdventDoor),
            },
            members=frozenset(members),
        )

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        # the ledger taken first, as its guards will be: a gain being recorded commits before, the next waits
        await session.execute(text("LOCK TABLE gamification.transactions IN ACCESS EXCLUSIVE MODE"))
        counts: dict[str, int] = {}
        for model in ERASED:
            result = await session.execute(delete(model))
            counts[model.__tablename__] = int(getattr(result, "rowcount", 0) or 0)
        counts["transactions"] = await erase_all_rows(session, "gamification", "transactions")
        return ResetOutcome(counts=counts)
