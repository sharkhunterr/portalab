"""Issue 569 — a backup restored without the media's images: the restore queues one catch-up of every cover
(not 300 an hour for days), once; an archive that held them queues nothing."""

import pytest
from sqlalchemy import select

from portalab.core.db import Database
from portalab.core.jobs.models import Job
from portalab.modules.media.backup import CATCH_UP_JOB, MediaLeftOut

pytestmark = pytest.mark.integration


async def kinds(database: Database) -> list[str]:
    async with database.session() as session:
        return list((await session.execute(select(Job.kind).where(Job.kind == CATCH_UP_JOB))).scalars())


async def test_a_restore_without_the_covers_fetches_them_all_again(database: Database) -> None:
    async with database.unit_of_work() as uow:  # an archive that held the images: nothing to catch up
        await MediaLeftOut().left_out(uow.session, frozenset({"blobs/cards"}))
    assert await kinds(database) == []
    for _ in range(2):  # restored twice: one catch-up
        async with database.unit_of_work() as uow:
            await MediaLeftOut().left_out(uow.session, frozenset({"blobs/media", "blobs/media-metadata"}))
    assert await kinds(database) == [CATCH_UP_JOB]
