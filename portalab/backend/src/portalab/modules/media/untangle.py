"""#612: untangle the titles that took a source item of another kind.

TMDB and TVDB number films, series, seasons and episodes apart (607 is the film *Men in Black* and the
series *The Powerpuff Girls*). Before #612 an item resolved to the title holding one of its numbers whatever
its kind, so a series could land on a film's page (its poster, episodes and plays mixed with the film's).
Ids are now kept per kind; this job (cheap when nothing is tangled, so it runs periodically) gives every
such item back its own title:

* the item leaves the title; the ids only it brought and the field values it gave go with it;
* it is resolved again — to the title of its kind holding its numbers, or a new one;
* the title's children are re-parented from their own items (a season goes back to its series);
* the plays pointing at the title or its children are pointed again at their item's title and work, and
  their days rebuilt;
* every title concerned is recomputed (its fields, its availability).
"""

from collections.abc import Iterable
from datetime import datetime
from uuid import UUID

from sqlalchemy import delete, false, or_, select, true, tuple_
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased

from portalab.capabilities.media_core import MediaTypeRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.common import strong_ids
from portalab.modules.media.identity.resolver import live_object
from portalab.modules.media.insights.ingest import mark_days
from portalab.modules.media.models import (
    Activity,
    ExternalId,
    FieldCandidate,
    Image,
    MediaObject,
    SourceItem,
)
from portalab.modules.media.observability import log, metrics
from portalab.modules.media.sink.library import CatalogWriter

WORKS = ("movie", "series", "book", "audiobook", "comic", "manga", "magazine", "game", "album")
BATCH = 20  # titles per run: each in its own transaction


def _pairs(items: Iterable[SourceItem]) -> set[tuple[str, str]]:
    return {pair for item in items for pair in strong_ids(item.payload.get("ids") or {}).items()}


class KindUntangler:
    def __init__(
        self,
        database: Database,
        writer: CatalogWriter,
        types: MediaTypeRegistry,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.writer = writer
        self.types = types
        self.clock = clock

    def parents(self, kind: str) -> tuple[str, ...]:
        """The kinds a title of this kind may sit under (an episode under its season…); none for a film."""
        found = self.types.get(kind)
        return tuple(found.parent_kinds) if found is not None else ()

    async def tangled(self, session: AsyncSession, limit: int = BATCH) -> list[UUID]:
        """The live titles holding a source item of another kind, or sitting under a title they cannot (a
        film under the season of the episode it took)."""
        strangers = await session.execute(
            select(MediaObject.id)
            .join(SourceItem, SourceItem.object_id == MediaObject.id)
            .where(MediaObject.status != "merged", SourceItem.kind != MediaObject.kind)
            .group_by(MediaObject.id)
            .order_by(MediaObject.id)
            .limit(limit)
        )
        found = list(strangers.scalars())
        allowed = [(t.kind, parent) for t in self.types.all() for parent in t.parent_kinds]
        parent = aliased(MediaObject)
        misplaced = await session.execute(
            select(MediaObject.id)
            .join(parent, parent.id == MediaObject.parent_id)
            .where(
                MediaObject.status != "merged",
                tuple_(MediaObject.kind, parent.kind).not_in(allowed) if allowed else true(),
            )
            .order_by(MediaObject.id)
            .limit(limit)
        )
        return found + [i for i in misplaced.scalars() if i not in found][: max(0, limit - len(found))]

    async def run(self) -> int:
        """Untangle up to a batch of titles; how many were (and the titles that lost a stray picture)."""
        async with self.database.session() as session:
            found = await self.tangled(session)
        done = 0
        for object_id in found:
            async with self.database.unit_of_work() as uow:
                if await self.untangle(uow.session, object_id, utc_now(self.clock)):
                    done += 1
        async with self.database.unit_of_work() as uow:
            done += await self.stale_pictures(uow.session)
        if done:
            metrics.increment("media.untangled", done)
            log.info("titles untangled", extra={"count": done})
        return done

    async def untangle(self, session: AsyncSession, object_id: UUID, now: datetime) -> bool:
        row = await session.get(MediaObject, object_id, with_for_update=True)
        if row is None or row.status == "merged":
            return False
        items = list(
            (await session.execute(select(SourceItem).where(SourceItem.object_id == row.id))).scalars()
        )
        strangers = [item for item in items if item.kind != row.kind]
        own = [item for item in items if item.kind == row.kind]
        misplaced = row.parent_id is not None and not await self._fits(session, row)
        if not strangers and not misplaced:
            return False
        if misplaced:  # it follows its own items' parent again, or none
            row.parent_id = None
            if not self.parents(row.kind):
                row.position = None
            for item in own:
                await self.writer.identity.reparent(session, item, row)
        # the ids only the strangers brought, and the values they gave, leave the title
        theirs = _pairs(strangers) - _pairs(own)
        if theirs:
            await session.execute(
                delete(ExternalId).where(
                    ExternalId.object_id == row.id,
                    or_(*((ExternalId.scheme == s) & (ExternalId.value == v) for s, v in theirs)),
                )
            )
        await session.execute(
            delete(FieldCandidate).where(
                FieldCandidate.object_id == row.id,
                FieldCandidate.source_item_id.in_([item.id for item in strangers]),
            )
        )
        systems = {item.source_system for item in strangers}
        for item in own:  # a stranger from the same source may have overwritten their values
            if item.source_system in systems and item.active:
                await self.writer.fields.store_candidates(session, item)
        touched: set[UUID] = {row.id}
        born: dict[UUID, datetime] = {}  # the titles made for the strangers: as old as their items
        for item in sorted(strangers, key=lambda i: (i.kind not in WORKS, i.first_seen_at)):
            item.object_id = None
            await session.flush()
            attached = await self.writer.identity.attach(session, item, now)
            await self.writer.fields.store_candidates(session, item)
            touched.add(attached.object_id)
            if attached.created or attached.object_id in born:
                born[attached.object_id] = min(born.get(attached.object_id, now), item.first_seen_at)
        children = list(
            (await session.execute(select(MediaObject).where(MediaObject.parent_id == row.id))).scalars()
        )
        for child in children:  # each child follows its own items' parent again
            child.parent_id = None
            for item in (
                await session.execute(select(SourceItem).where(SourceItem.object_id == child.id))
            ).scalars():
                await self.writer.identity.reparent(session, item, child)
            touched.add(child.id)
        await session.flush()
        await self._replays(session, {row.id, *(c.id for c in children)})
        for target in touched:  # never told as new arrivals: they were in the library already
            await self.writer.refresh(session, target)
        for target, seen in born.items():
            made = await session.get(MediaObject, target)
            if made is not None:
                made.first_seen_at = seen
                if made.available:
                    made.available_at = seen
        log.info(
            "title untangled",
            extra={
                "object": str(row.id),
                "items": len(strangers),
                "children": len(children),
                "misplaced": misplaced,
            },
        )
        return True

    async def stale_pictures(self, session: AsyncSession) -> int:
        """The pictures a title keeps from an item that left it (a series' poster on the film it had taken)
        go: the pictures' daily catch-up fetches the title's own again."""
        moved = select(SourceItem.id).where(
            SourceItem.id == Image.source_item_id, SourceItem.object_id.is_distinct_from(Image.object_id)
        )
        gone = await session.execute(delete(Image).where(moved.exists()).returning(Image.object_id))
        return len(set(gone.scalars()))

    async def _fits(self, session: AsyncSession, row: MediaObject) -> bool:
        parent = await live_object(session, row.parent_id) if row.parent_id is not None else None
        return parent is not None and parent.kind in self.parents(row.kind)

    async def _replays(self, session: AsyncSession, objects: set[UUID]) -> None:
        """The plays of these titles, pointed again at their item's title and its work."""
        plays = list(
            (
                await session.execute(
                    select(Activity).where(
                        or_(Activity.object_id.in_(objects), Activity.work_id.in_(objects))
                    )
                )
            ).scalars()
        )
        days: list[datetime] = []
        for play in plays:
            target = play.object_id
            if play.item_external_id:
                found = await session.scalar(
                    select(SourceItem.object_id)
                    .where(
                        SourceItem.external_id == play.item_external_id,
                        SourceItem.object_id.is_not(None),
                        or_(
                            SourceItem.service_id == play.service_id,
                            SourceItem.source_system.like(f"{play.family}:%") if play.family else false(),
                        ),
                    )
                    .order_by(SourceItem.service_id != play.service_id)
                    .limit(1)
                )
                target = found or target
            work = await self._work(session, target)
            if (target, work) != (play.object_id, play.work_id):
                play.object_id, play.work_id = target, work
                days.append(play.started_at)
        if days:
            await mark_days(session, days)

    async def _work(self, session: AsyncSession, object_id: UUID | None) -> UUID | None:
        """The work a play counts for: the title itself, or the series of its episode (merges followed)."""
        current = await live_object(session, object_id) if object_id is not None else None
        for _ in range(3):
            if current is None:
                return object_id
            if current.kind in WORKS or current.parent_id is None:
                return current.id
            parent = await live_object(session, current.parent_id)
            if parent is None:
                return current.id
            current = parent
        return current.id if current is not None else object_id
