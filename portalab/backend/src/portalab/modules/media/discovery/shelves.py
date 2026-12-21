"""Discovery (T028; R13, OQ-118): shelves ``new|recent|continue|trending|recommended`` behind a
``RecommendationProvider`` port — issue 190: the viewer's taste (``modules/media/taste``) — plus community
popularity (distinct finishers over 30 days, only counted above the cohort floor). Every shelf is permission-
and privacy-bounded and an empty shelf names a next action."""

from collections.abc import Sequence
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select

from portalab.capabilities.media_core import RECOMMENDATIONS
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.authz_port import Principal
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.discovery.recent import (
    Recent,
    recent_releases,
    recently_added,
    units_of,
    works_of,
)
from portalab.modules.media.history.projection import HistoryProjection
from portalab.modules.media.models import HistoryEntry, MediaObject
from portalab.modules.media.observability import log
from portalab.modules.media.restrictions import excluded

SHELVES = ("new", "released", "recent", "continue", "trending", "recommended")
COHORT = 5
NEXT_ACTION = {
    "new": "browse",
    "released": "browse",
    "recent": "browse",
    "continue": "browse",
    "trending": "browse",
    "recommended": "link_account",
}


class Discovery:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        history: HistoryProjection,
        config: Any,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.history = history
        self.config = config
        self.clock = clock

    async def recent(
        self,
        name: str,
        *,
        limit: int,
        kinds: Sequence[str] | None = None,
        hidden: frozenset[UUID] = frozenset(),
    ) -> list[tuple[MediaObject, Recent]]:
        """027: « new » (added last) or « released » (came out last) works with their date and episode —
        issue 474: past the titles a profile's age rating hides (``hidden``), the next ones filling in."""
        async with self.database.session() as session:
            recents = (
                await recent_releases(
                    session, utc_now(self.clock).date(), limit=limit, kinds=kinds, hidden=hidden
                )
                if name == "released"
                else await recently_added(session, limit=limit, kinds=kinds, hidden=hidden)
            )
            rows = {row.id: row for row in await self._ordered(session, [r.object_id for r in recents])}
        return [(rows[r.object_id], r) for r in recents if r.object_id in rows]

    async def shelf(
        self,
        name: str,
        viewer: Principal,
        hidden: frozenset[UUID] = frozenset(),
        kinds: Sequence[str] | None = None,
    ) -> tuple[list[MediaObject], str | None]:
        """A shelf — issue 474: past the titles a profile's age rating hides (``hidden``), left out by the
        query itself so the next ones fill it; issue 620: « continue » of one kind of media too (``kinds``,
        a series standing for its episodes)."""
        user = viewer.acting_for or viewer.user_id
        size = max(1, min(self.config().discovery_shelf_size, 50))
        now = utc_now(self.clock)
        skip = [excluded(HistoryEntry.object_id, hidden)] if hidden else []
        if name in ("new", "released"):  # 027: the services' own dates, newest first
            found = [row for row, _ in await self.recent(name, limit=size, hidden=hidden)]
            return found, (None if found else NEXT_ACTION[name])
        rows: Sequence[MediaObject]
        async with self.database.session() as session:
            if name == "recent" and user is not None:
                ids = [
                    r[0]
                    for r in await session.execute(
                        select(HistoryEntry.object_id, func.max(HistoryEntry.occurred_at).label("at"))
                        .where(HistoryEntry.user_id == user, *skip)
                        .group_by(HistoryEntry.object_id)
                        .order_by(func.max(HistoryEntry.occurred_at).desc())
                        .limit(size)
                    )
                ]
                rows = await self._ordered(session, ids)
            elif name == "continue" and user is not None:
                going = [
                    o
                    for _, o in await self.history.continue_items(
                        user, limit=size * 4, kinds=units_of(kinds) if kinds else None
                    )
                    if o.id not in hidden
                ]
                works = await works_of(session, [o.id for o in going])
                rows = self._one_per_work(going, works, hidden)[:size]
            elif name == "trending":
                since = now - timedelta(days=30)
                ids = [
                    r[0]
                    for r in await session.execute(
                        select(HistoryEntry.object_id)
                        .where(HistoryEntry.occurred_at >= since, HistoryEntry.completed.is_(True), *skip)
                        .group_by(HistoryEntry.object_id)
                        .having(func.count(func.distinct(HistoryEntry.user_id)) >= COHORT)
                        .order_by(func.count(func.distinct(HistoryEntry.user_id)).desc())
                        .limit(size)
                    )
                ]
                rows = await self._ordered(session, ids)
            elif name == "recommended":
                ids = await self._recommended(viewer, size * (4 if hidden else 1))
                rows = (await self._ordered(session, [i for i in ids if i not in hidden]))[:size]
            else:
                rows = []
        items = list(rows)
        return items, (None if items else NEXT_ACTION.get(name, "browse"))

    @staticmethod
    def _one_per_work(
        going: Sequence[MediaObject],
        works: dict[UUID, tuple[MediaObject, str | None]],
        hidden: frozenset[UUID],
    ) -> list[MediaObject]:
        """Issue 659: a series once in « continue » — its episode touched last, the others left out (several
        begun and not finished made as many cards of one series)."""
        out: list[MediaObject] = []
        seen: set[UUID] = set()
        for row in going:
            work = works[row.id][0].id if row.id in works else row.id
            if work in seen or work in hidden:
                continue
            seen.add(work)
            out.append(row)
        return out

    async def _recommended(self, viewer: Principal, size: int) -> list[UUID]:
        try:
            providers = self.capabilities.system_providers(RECOMMENDATIONS)
        except Exception:
            providers = []
        for registration in providers:
            try:
                ids = list(await registration.provider.recommend(viewer, limit=size))
            except Exception:
                log.info("a recommendation provider failed")
                continue
            if ids:
                return ids
        return []

    @staticmethod
    async def _ordered(session: Any, ids: Sequence[UUID]) -> list[MediaObject]:
        if not ids:
            return []
        rows = {
            r.id: r
            for r in (
                await session.execute(
                    select(MediaObject).where(MediaObject.id.in_(list(ids)), MediaObject.status == "active")
                )
            ).scalars()
        }
        return [rows[i] for i in ids if i in rows]
