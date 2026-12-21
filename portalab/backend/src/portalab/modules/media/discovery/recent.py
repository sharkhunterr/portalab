"""What is new in the library (027): « Recently added » — what the services added last (their own date:
Plex's ``addedAt``, Grimmory's ``addedOn``…), a new episode bringing its series up — and « Recent releases »
— what came out last (``released``: a film's or book's release date, an episode's air date). Both newest
first, one card per work, only what the library holds. Issue 474: a household profile's lists leave out, in
the query itself, the titles its age rating hides (``hidden``) — the next ones fill the shelf."""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.modules.media.models import MediaObject, SourceItem
from portalab.modules.media.restrictions import excluded

WORKS = ("movie", "series", "book", "comic", "manga", "magazine", "audiobook", "game", "album")
UNITS = (*WORKS, "episode", "season", "track")
PARTS = {"series": ("episode", "season"), "album": ("track",)}  # what brings a work up


def units_of(kinds: Sequence[str] | None) -> tuple[str, ...]:
    """Issue 435: the source items standing for these kinds of work (a series' episodes, its tracks)."""
    if not kinds:
        return UNITS
    return tuple(unit for kind in kinds if kind in WORKS for unit in (kind, *PARTS.get(kind, ())))


@dataclass(frozen=True, slots=True)
class Recent:
    object_id: UUID
    at: str  # ISO date (released) or instant (added)
    episode: str | None = None  # « S02E05 » when an episode brought its series up


async def _lineage(session: AsyncSession, ids: set[UUID]) -> dict[UUID, MediaObject]:
    """The objects and their ancestors (an episode, its season, its series)."""
    known: dict[UUID, MediaObject] = {}
    wanted = set(ids)
    for _ in range(3):
        missing = [i for i in wanted if i not in known]
        if not missing:
            break
        rows = (await session.execute(select(MediaObject).where(MediaObject.id.in_(missing)))).scalars()
        wanted = set()
        for row in rows:
            known[row.id] = row
            if row.parent_id is not None:
                wanted.add(row.parent_id)
    return known


def _work(object_id: UUID, known: dict[UUID, MediaObject]) -> tuple[MediaObject | None, str | None]:
    row = known.get(object_id)
    episode: str | None = None
    if row is not None and row.kind == "episode":
        season = known.get(row.parent_id) if row.parent_id else None
        if season is not None and season.position is not None and row.position is not None:
            episode = f"S{season.position:02d}E{row.position:02d}"
    while row is not None and row.parent_id is not None:
        row = known.get(row.parent_id)
    if row is None or row.kind not in WORKS or row.status != "active" or not row.available:
        return None, None
    return row, episode


async def works_of(session: AsyncSession, ids: Sequence[UUID]) -> dict[UUID, tuple[MediaObject, str | None]]:
    """Issue 659: the work each object belongs to — an episode's series, with « S02E05 » — for the objects
    that are a part of one (an object that is a work itself, or whose work is gone, is left out)."""
    known = await _lineage(session, set(ids))
    out: dict[UUID, tuple[MediaObject, str | None]] = {}
    for object_id in ids:
        work, episode = _work(object_id, known)
        if work is not None and work.id != object_id:
            out[object_id] = (work, episode)
    return out


async def _rank(
    session: AsyncSession,
    rows: Sequence[tuple[UUID, Any]],
    limit: int,
    kinds: Sequence[str] | None,
    hidden: frozenset[UUID] = frozenset(),
) -> list[Recent]:
    known = await _lineage(session, {object_id for object_id, _ in rows})
    out: list[Recent] = []
    seen: set[UUID] = set()
    for object_id, at in rows:
        work, episode = _work(object_id, known)
        if work is None or work.id in seen or work.id in hidden or (kinds and work.kind not in kinds):
            continue
        seen.add(work.id)
        stamp = at.isoformat() if isinstance(at, datetime | date) else str(at)
        out.append(Recent(work.id, stamp, episode))
        if len(out) >= limit:
            break
    return out


async def recently_added(
    session: AsyncSession,
    *,
    limit: int = 16,
    kinds: Sequence[str] | None = None,
    hidden: frozenset[UUID] = frozenset(),
) -> list[Recent]:
    rows = (
        await session.execute(
            select(SourceItem.object_id, SourceItem.observed_at)
            .where(
                SourceItem.object_id.is_not(None),
                SourceItem.availability == "available",
                SourceItem.kind.in_(units_of(kinds)),
                *([excluded(SourceItem.object_id, hidden)] if hidden else []),
            )
            .order_by(SourceItem.observed_at.desc())
            .limit(limit * 25)
        )
    ).all()
    return await _rank(session, [(r[0], r[1]) for r in rows], limit, kinds, hidden)


async def recent_releases(
    session: AsyncSession,
    today: date,
    *,
    limit: int = 16,
    kinds: Sequence[str] | None = None,
    hidden: frozenset[UUID] = frozenset(),
) -> list[Recent]:
    released = SourceItem.payload["released"].astext
    rows = (
        await session.execute(
            select(SourceItem.object_id, released)
            .where(
                SourceItem.object_id.is_not(None),
                SourceItem.availability == "available",
                released.is_not(None),
                released <= today.isoformat(),
                SourceItem.kind.in_(units_of(kinds)),
                *([excluded(SourceItem.object_id, hidden)] if hidden else []),
            )
            .order_by(released.desc())
            .limit(limit * 25)
        )
    ).all()
    return await _rank(session, [(r[0], str(r[1])[:10]) for r in rows], limit, kinds, hidden)
