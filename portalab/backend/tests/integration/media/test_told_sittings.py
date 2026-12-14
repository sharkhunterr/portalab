"""Issue 626 — the sittings in the portal's reader and player are told to their library (Grimmory) as
sessions of the member's own account, so another portal reading that library sees them: past ones too,
once each, never as someone else's (a member the library does not know waits, a household profile's stay
in the portal), and the portal that told them does not count them twice when they come back."""

from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media import AUDIO, READING, LibrarySitting
from portalab.capabilities.media.testkit import FakeAudio, FakeReading, library_record
from portalab.core.time import FixedClock
from portalab.modules.media.insights.portal import PortalActivity
from portalab.modules.media.models import Activity, BookPosition, LibraryAccess, MediaObject
from tests.integration.media.conftest import MediaHarness, users

pytestmark = pytest.mark.integration


async def _objects(media: MediaHarness) -> dict[str, UUID]:
    async with media.database.session() as session:
        return {o.title: o.id for o in (await session.execute(select(MediaObject))).scalars()}


async def test_portal_sittings_are_told_to_the_library_once(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe", "max")
    zoe, max_ = people["zoe"], people["max"]
    grimmory = media.service(5, "grimmory")
    await media.module.library.upsert(
        [
            library_record("a1", kind="audiobook", title="The Book"),
            library_record("b1", kind="book", title="A Novel"),
        ],
        grimmory,
    )
    audio = media.provide(AUDIO, grimmory, FakeAudio())
    reading = media.provide(READING, grimmory, FakeReading())
    await media.module.links.claim(zoe, grimmory.service_id, "owner", verified=True)  # her account there
    objects = await _objects(media)
    audiobook, book = objects["The Book"], objects["A Novel"]
    now = clock.now()
    async with media.database.unit_of_work() as uow:  # the format she read the book in, in the portal
        uow.session.add(
            BookPosition(
                user_id=zoe,
                object_id=book,
                format="epub",
                service_id=grimmory.service_id,
                external_id="b1",
                position="epubcfi(/6/2)",
                percent=0.3,
                updated_at=now,
            )
        )
    portal = PortalActivity(media.database, clock=clock)

    async def sitting(user: UUID, object_id: UUID, kind: str, watched: float, ago: timedelta) -> None:
        await portal.store(
            ref=f"portal:{uuid4()}",
            user=user,
            service=grimmory.service_id,
            object_id=object_id,
            kind=kind,
            watched=watched,
            duration=36000.0 if kind == "audiobook" else None,
            share=0.3,
            ended=now - ago,
        )

    await sitting(zoe, audiobook, "audiobook", 1800.0, timedelta(days=4))  # a past one: told too
    await sitting(zoe, book, "book", 900.0, timedelta(hours=1))
    await sitting(zoe, audiobook, "audiobook", 12.0, timedelta(minutes=5))  # too short to tell
    await sitting(max_, audiobook, "audiobook", 600.0, timedelta(hours=2))  # the library does not know him

    assert await media.module.books.tell() == 3
    heard = [args for account, call, args in audio.calls if call == "record"]
    read = [args for account, call, args in reading.calls if call == "record"]
    assert [external for external, _ in heard] == ["a1"] and [external for external, _ in read] == ["b1"]
    told: LibrarySitting = heard[0][1]
    assert told.kind == "audiobook" and told.seconds == 1800 and told.percent == 0.3
    assert told.ended_at == now - timedelta(days=4)
    assert told.started_at == told.ended_at - timedelta(seconds=1800)
    assert read[0][1].format == "epub" and read[0][1].seconds == 900

    async with media.database.session() as session:
        left = (await session.execute(select(Activity.user_id).where(Activity.told_at.is_(None)))).all()
    assert [r[0] for r in left] == [max_]  # his waits until the library knows him
    assert await media.module.books.tell() == 0  # each once


async def test_a_told_sitting_coming_back_from_the_library_counts_once(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    zoe = (await users(app, media, "zoe"))["zoe"]
    grimmory = media.service(5, "grimmory")
    await media.module.library.upsert([library_record("a1", kind="audiobook", title="The Book")], grimmory)
    audiobook = (await _objects(media))["The Book"]
    ended = clock.now() - timedelta(hours=1)
    await PortalActivity(media.database, clock=clock).store(
        ref="portal:x",
        user=zoe,
        service=grimmory.service_id,
        object_id=audiobook,
        kind="audiobook",
        watched=1800.0,
        duration=36000.0,
        share=0.3,
        ended=ended,
    )

    def from_grimmory(ref: str, start_shift: timedelta) -> Activity:
        """Her session as Grimmory's history tells it back (the one the portal told, or her own)."""
        return Activity(
            service_id=grimmory.service_id,
            ref=ref,
            family=None,
            priority=10,
            counted=True,
            external_user_id="1",
            user_id=zoe,
            kind="audiobook",
            title="The Book",
            object_id=audiobook,
            work_id=audiobook,
            ids={},
            started_at=ended - timedelta(seconds=1800) + start_shift,
            stopped_at=ended + start_shift,
            watched_s=1800.0,
            received_at=clock.now(),
        )

    async with media.database.unit_of_work() as uow:
        uow.session.add(from_grimmory("101", timedelta(0)))  # the portal's own sitting, back
        uow.session.add(from_grimmory("102", timedelta(days=-2)))  # another day: hers in Grimmory
    await media.module.ingestor.echoes()
    async with media.database.session() as session:
        counted = dict((await session.execute(select(Activity.ref, Activity.counted))).tuples().all())
    assert counted == {"portal:x": True, "101": False, "102": True}


async def test_a_full_resync_reads_the_members_own_sessions_again(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Sittings told late (past ones) began before the last run: a full resync reads them all again."""
    zoe = (await users(app, media, "zoe"))["zoe"]
    grimmory = media.service(5, "grimmory")
    now = clock.now()
    async with media.database.unit_of_work() as uow:
        uow.session.add(
            LibraryAccess(
                user_id=zoe,
                service_id=grimmory.service_id,
                state="linked",
                account="2",
                failures=0,
                sessions_at=now,
                created_at=now,
                updated_at=now,
            )
        )
    await media.module.ingestor.reset(grimmory.service_id)
    async with media.database.session() as session:
        row = await session.get(LibraryAccess, (zoe, grimmory.service_id))
    assert row is not None and row.sessions_at is None
