"""Level-up moment (027): what the member sees when a level is reached — the new level and its rank, the
level rewards of every tier crossed (Coins, Contribution, an offered product), the achievements just
unlocked with what they gave, and the XP to the next level. Read-only, own data only."""

from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select

from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.gamification.models import Balance, LedgerTransaction, UserAchievement
from portalab.modules.gamification.streaks.level_rewards import parse_rewards

RECENT = timedelta(minutes=10)  # achievements unlocked around the level-up
CATCH_UP = timedelta(days=7)  # issue 248: at most this far back when the member was away


def reached_at(entries: list[tuple[datetime, int]], thresholds: dict[int, int]) -> dict[int, datetime]:
    """Issue 538: when each level was reached — the moment the running XP total first met its threshold
    (``entries``: the member's XP movements in order). Level 1 is reached with the first movement."""
    out: dict[int, datetime] = {}
    total = 0
    for at, delta in entries:
        total += delta
        for level, threshold in thresholds.items():
            if level not in out and total >= threshold:
                out[level] = at
        if len(out) == len(thresholds):
            break
    return out


async def level_up_summary(
    database: Database,
    levels: Any,
    achievements: Any,
    config: Any,
    user: UUID,
    level: int,
    since_level: int | None = None,
    *,
    after: datetime | None = None,
    clock: Clock | None = None,
) -> dict[str, Any]:
    """``after``: issue 248 — a level-up celebrated when the member comes back takes the achievements
    unlocked since the last one they saw (a few days, a week at most), not only those of the last minutes."""
    now: datetime = utc_now(clock)
    unlocked_since = max(after, now - CATCH_UP) if after is not None else now - RECENT
    previous = max(1, min(level - 1, since_level if since_level is not None else level - 1))
    tiers = [
        {
            "level": tier.level,
            "coins": tier.coins,
            "contribution": tier.contribution,
            "product": tier.product,
            "label": tier.label,
        }
        for tier in parse_rewards(config.level_rewards)
        if previous < tier.level <= level
    ]
    async with database.session() as session:
        curve = await levels.curve(session)
        balance = await session.get(Balance, (user, "xp"))
        # issue 538: how long this level took, and the one before it (from the XP movements' moments)
        wanted = {lv: curve.threshold(lv) for lv in (level - 2, level - 1, level) if lv >= 1}
        movements = (
            await session.execute(
                select(LedgerTransaction.occurred_at, LedgerTransaction.delta)
                .where(LedgerTransaction.user_id == user, LedgerTransaction.value == "xp")
                .order_by(LedgerTransaction.seq)
            )
        ).all()
        recent = (
            (
                await session.execute(
                    select(UserAchievement).where(
                        UserAchievement.user_id == user, UserAchievement.unlocked_at >= unlocked_since
                    )
                )
            )
            .scalars()
            .all()
        )
    xp = int(balance.amount) if balance else 0
    moments = reached_at([(at, int(delta)) for at, delta in movements], wanted)
    took = (
        int((moments[level] - moments[level - 1]).total_seconds())
        if level in moments and level - 1 in moments
        else None
    )
    took_before = (
        int((moments[level - 1] - moments[level - 2]).total_seconds())
        if level - 1 in moments and level - 2 in moments
        else None
    )
    definitions = {d.key: d.definition for d in await achievements.definitions(now)}
    unlocked = []
    for row in sorted(recent, key=lambda r: r.unlocked_at):
        definition = definitions.get(row.achievement_key)
        if definition is None:
            continue
        unlocked.append(
            {
                "key": row.achievement_key,
                "label": definition.label,
                "description": definition.description,
                "icon": definition.icon,
                "rewards": [{"value": r.value, "amount": r.amount} for r in definition.rewards],
                "unlocks": [u.model_dump() for u in definition.unlocks],
            }
        )
    return {
        "level": level,
        "previous": previous,
        "xp": xp,
        "level_floor": curve.threshold(level),
        "next_level_at": curve.next_threshold(xp),
        "rewards": tiers,
        "achievements": unlocked,
        "took_s": took,  # issue 538: how long this level took
        "previous_took_s": took_before,  # and the level before it
    }
