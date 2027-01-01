"""Issue 682 — me and the others: a member's figures over a period next to the other members', who stay
unnamed (the middle one, the first one and a rank)."""

from collections.abc import Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import distinct, func, select

from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.insights.stats import CATEGORIES, Whose, window, work_key
from portalab.modules.media.insights.storage import REFUSED, StorageInsights, split, standing
from portalab.modules.media.models import Activity, MediaRequest


class VersusInsights:
    def __init__(self, database: Database, storage: StorageInsights, *, clock: Clock | None = None) -> None:
        self.database = database
        self.storage = storage
        self.clock = clock

    async def overview(self, *, period: str, category: str, me: Whose, requests: bool) -> dict[str, Any]:
        """``requests``: the figures of the requests too (their ranking may be sold in the shop)."""
        win = window(period, utc_now(self.clock))
        kinds = CATEGORIES.get(category, CATEGORIES["all"])
        plays = select(
            Activity.user_id,
            func.coalesce(func.sum(Activity.watched_s), 0.0),
            func.count(),
            func.count(distinct(work_key())),
            func.count(distinct(func.date_trunc("day", Activity.started_at, "UTC"))),
        ).where(
            Activity.counted.is_(True),
            Activity.kind.in_(kinds),
            Activity.user_id.is_not(None),
            Activity.started_at < win.end,
        )
        asked = select(MediaRequest.requester_user_id, func.count()).where(
            MediaRequest.requester_user_id.is_not(None),
            MediaRequest.state.not_in(REFUSED),
            MediaRequest.requested_at < win.end,
        )
        if win.start is not None:
            plays = plays.where(Activity.started_at >= win.start)
            asked = asked.where(MediaRequest.requested_at >= win.start)
        figures: dict[str, dict[UUID, float]] = {k: {} for k in ("seconds", "plays", "titles", "days")}
        async with self.database.session() as session:
            for user, *values in (await session.execute(plays.group_by(Activity.user_id))).all():
                for key, value in zip(figures, values, strict=True):
                    figures[key][user] = float(value)
            # the requests are of every kind: told with « all » only
            if requests and category == "all":
                rows = await session.execute(asked.group_by(MediaRequest.requester_user_id))
                figures["requests"] = {user: float(count) for user, count in rows.all()}
        if requests and category == "all":
            figures["bytes"] = {k: float(v) for k, v in (await self.storage.requested(win)).items()}
        return {"period": {"key": win.key}, "figures": _figures(figures, me)}


def _figures(figures: dict[str, dict[UUID, float]], me: Whose) -> Sequence[dict[str, Any]]:
    out = []
    for key, by_user in figures.items():
        own, others = split(by_user, me)
        # the days and the titles of a household are not a sum: its busiest member's
        mine = (max if key in ("days", "titles") else sum)(own or [0.0])
        if (place := standing(mine, others)) is not None:
            out.append({"key": key, **place})
    return out
