"""Issue 682 — what the library takes on the disk, and the requests' share of it.

A title's size is what its services tell: the download managers' (Radarr, Sonarr — two of them, an HD and a
4K one, add up) or the media servers' (the largest: two servers reading the same files count them once),
whichever is more. A series is the sum of its episodes, an album of its tracks. The server's disks come from
the host connectors (Unraid, Glances)."""

import asyncio
import logging
import time
from collections import defaultdict
from collections.abc import Collection, Iterable, Sequence
from datetime import date, datetime
from statistics import median
from typing import Any
from uuid import UUID

from sqlalchemy import BigInteger, case, cast, func, select
from sqlalchemy.orm import aliased

from portalab.capabilities.health import INFRA_HOST
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.insights.library import LIBRARY_KINDS
from portalab.modules.media.insights.stats import Whose, Window, of_whom, window
from portalab.modules.media.models import Activity, MediaObject, MediaRequest, SourceItem

MANAGERS = ("radarr", "sonarr")
REFUSED = ("declined", "failed", "cancelled")
KEPT_S = 300.0  # the library's sizes change with its syncs, not between two looks
DISK_KEPT_S = 600.0
DISK_WAIT_S = 6.0
BIGGEST = 8
TIMELINE = 120

log = logging.getLogger(__name__)


def standing(mine: float, others: Iterable[float]) -> dict[str, Any] | None:
    """Where a member stands among those who have any: the middle one, the first one and their rank — names
    nobody. ``None`` with fewer than three people, whose figures would be anyone's guess."""
    rest = [value for value in others if value > 0]
    everyone = [*rest, mine] if mine > 0 else rest
    if len(everyone) < 3:
        return None
    return {
        "mine": mine,
        "median": median(everyone),
        "best": max(everyone),
        "rank": 1 + sum(1 for value in rest if value > mine) if mine > 0 else None,
        "members": len(everyone),
    }


def split(by_user: dict[UUID, Any], me: Whose) -> tuple[list[Any], list[Any]]:
    """A member's own values (a household's: all of theirs), and the others'."""
    own = me if isinstance(me, frozenset) else {me}
    return (
        [value for user, value in by_user.items() if user in own],
        [value for user, value in by_user.items() if user not in own],
    )


class StorageInsights:
    def __init__(
        self, database: Database, capabilities: CapabilityRegistry, *, clock: Clock | None = None
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.clock = clock
        self._sizes: tuple[float, dict[UUID, int]] | None = None
        self._disk: tuple[float, dict[str, float] | None] | None = None

    async def sizes(self) -> dict[UUID, int]:
        """What each work takes, in bytes."""
        if self._sizes is not None and time.monotonic() - self._sizes[0] < KEPT_S:
            return self._sizes[1]
        item, parent = aliased(MediaObject), aliased(MediaObject)
        work = case(
            (item.kind == "episode", func.coalesce(parent.parent_id, item.parent_id, item.id)),
            (item.kind.in_(("season", "track")), func.coalesce(item.parent_id, item.id)),
            else_=item.id,
        )
        system = func.split_part(SourceItem.source_system, ":", 1)
        query = (
            select(work, system, func.sum(cast(SourceItem.payload["size"].astext, BigInteger)))
            .select_from(SourceItem)
            .join(item, item.id == SourceItem.object_id)
            .outerjoin(parent, parent.id == item.parent_id)
            .where(SourceItem.active.is_(True), SourceItem.payload.has_key("size"))
            .group_by(work, system, SourceItem.service_id)
        )
        managed: dict[UUID, int] = defaultdict(int)
        served: dict[UUID, int] = defaultdict(int)
        async with self.database.session() as session:
            for object_id, source, size in (await session.execute(query)).all():
                if source in MANAGERS:
                    managed[object_id] += int(size)
                else:
                    served[object_id] = max(served[object_id], int(size))
        found = {key: max(managed.get(key, 0), served.get(key, 0)) for key in managed.keys() | served.keys()}
        self._sizes = (time.monotonic(), found)
        return found

    async def disk(self) -> dict[str, float] | None:
        """The disks of the largest server that tells them."""
        if self._disk is not None and time.monotonic() - self._disk[0] < DISK_KEPT_S:
            return self._disk[1]
        try:
            hosts = [p.provider for p in self.capabilities.system_providers(INFRA_HOST)]
        except Exception:
            hosts = []

        async def read(host: Any) -> Any:
            try:
                report = await asyncio.wait_for(host.report(), timeout=DISK_WAIT_S)
                return getattr(getattr(report, "value", report), "storage", None)
            except Exception as exc:
                log.info("a server's disks could not be read: %s", type(exc).__name__)
                return None

        found = [usage for usage in await asyncio.gather(*(read(h) for h in hosts)) if usage and usage.total]
        largest = max(found, key=lambda usage: usage.total, default=None)
        told = {"used": float(largest.used), "total": float(largest.total)} if largest else None
        if told is not None or not hosts:
            self._disk = (time.monotonic(), told)
        return told

    @staticmethod
    async def _requests(session: Any, win: Window) -> list[Any]:
        query = (
            select(MediaRequest.requester_user_id, MediaRequest.object_id, MediaRequest.requested_at)
            .where(
                MediaRequest.object_id.is_not(None),
                MediaRequest.state.not_in(REFUSED),
                MediaRequest.requested_at < win.end,
            )
            .order_by(MediaRequest.requested_at)
        )
        if win.start is not None:
            query = query.where(MediaRequest.requested_at >= win.start)
        return list((await session.execute(query)).all())

    async def requested(self, win: Window) -> dict[UUID, int]:
        """What each member's requests of the period take."""
        sizes = await self.sizes()
        async with self.database.session() as session:
            rows = await self._requests(session, win)
        titles: dict[UUID, set[UUID]] = defaultdict(set)
        for user, object_id, _ in rows:
            if user is not None:
                titles[user].add(object_id)
        return {user: sum(sizes.get(o, 0) for o in own) for user, own in titles.items()}

    async def overview(self, *, period: str, whose: Whose, ranked: bool) -> dict[str, Any]:
        """The library on the disk, then ``whose`` requests in it (``None``: everybody's)."""
        win = window(period, utc_now(self.clock))
        sizes, disk = await asyncio.gather(self.sizes(), self.disk())
        async with self.database.session() as session:
            library = await self._library(session, sizes)
            rows = await self._requests(session, win)
            own = whose if isinstance(whose, frozenset) else {whose}
            mine: dict[UUID, datetime] = {}
            for user, object_id, at in rows:
                if whose is None or user in own:
                    mine.setdefault(object_id, at)
            works = await self._works(session, mine)
            watched = await self._watched(session, mine, whose)
        held = [(o, sizes[o]) for o in mine if sizes.get(o)]
        by_kind: dict[str, list[int]] = defaultdict(list)
        for object_id, size in held:
            by_kind[works[object_id].kind if object_id in works else "other"].append(size)
        biggest = sorted(held, key=lambda row: -row[1])[:BIGGEST]
        out = {
            "period": {"key": win.key, "start": win.start.isoformat() if win.start else None},
            "disk": disk,
            "library": library,
            "requests": {
                "titles": len(mine),
                "on_disk": len(held),
                "bytes": sum(size for _, size in held),
                "unwatched": sum(size for o, size in held if o not in watched),
                "by_kind": sorted(
                    ({"kind": k, "titles": len(v), "bytes": sum(v)} for k, v in by_kind.items()),
                    key=lambda row: -int(str(row["bytes"])),
                ),
                "biggest": [
                    {
                        "id": str(o),
                        "title": works[o].title,
                        "kind": works[o].kind,
                        "bytes": size,
                        "watched": o in watched,
                    }
                    for o, size in biggest
                    if o in works
                ],
                "growth": _growth([(mine[o], size) for o, size in held]),
            },
            "standing": None,
        }
        if ranked and whose is not None:
            by_user: dict[UUID, set[UUID]] = defaultdict(set)
            for user, object_id, _ in rows:
                if user is not None:
                    by_user[user].add(object_id)
            _, others = split(by_user, whose)
            out["standing"] = standing(
                sum(size for _, size in held), (sum(sizes.get(o, 0) for o in titles) for titles in others)
            )
        return out

    @staticmethod
    async def _library(session: Any, sizes: dict[UUID, int]) -> dict[str, Any]:
        by_kind: dict[str, list[int]] = defaultdict(list)
        rows = await session.execute(
            select(MediaObject.id, MediaObject.kind).where(
                MediaObject.status == "active", MediaObject.kind.in_(LIBRARY_KINDS["all"])
            )
        )
        for object_id, kind in rows.all():
            if size := sizes.get(object_id):
                by_kind[kind].append(size)
        return {
            "bytes": sum(sum(v) for v in by_kind.values()),
            "titles": sum(len(v) for v in by_kind.values()),
            "by_kind": sorted(
                ({"kind": k, "titles": len(v), "bytes": sum(v)} for k, v in by_kind.items()),
                key=lambda row: -int(str(row["bytes"])),
            ),
        }

    @staticmethod
    async def _works(session: Any, ids: Collection[UUID]) -> dict[UUID, Any]:
        if not ids:
            return {}
        rows = await session.execute(
            select(MediaObject.id, MediaObject.title, MediaObject.kind).where(MediaObject.id.in_(list(ids)))
        )
        return {row.id: row for row in rows.all()}

    @staticmethod
    async def _watched(session: Any, ids: Collection[UUID], whose: Whose) -> set[UUID]:
        """Those opened since by whoever asked for them (or, for everybody's, by anyone)."""
        if not ids:
            return set()
        query = select(Activity.work_id).where(Activity.counted.is_(True), Activity.work_id.in_(list(ids)))
        if whose is not None:
            query = query.where(of_whom(Activity.user_id, whose))
        return set(await session.scalars(query.distinct()))


def _growth(held: Sequence[tuple[datetime, int]]) -> list[dict[str, Any]]:
    """Month after month, what the requests made so far take today."""
    months: dict[str, int] = defaultdict(int)
    for at, size in held:
        months[f"{at:%Y-%m}-01"] += size
    if not months:
        return []
    out, total = [], 0
    day, last = date.fromisoformat(min(months)), date.fromisoformat(max(months))
    while day <= last:  # a month without a request too: the line goes on
        added = months.get(day.isoformat(), 0)
        total += added
        out.append({"date": day.isoformat(), "bytes": total, "added": added})
        day = day.replace(year=day.year + day.month // 12, month=day.month % 12 + 1)
    return out[-TIMELINE:]
