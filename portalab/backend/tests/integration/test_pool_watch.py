"""#616 — when the pool runs out, the error says who holds the connections, and for how long."""

import asyncio
from collections.abc import AsyncIterator

import anyio
import pytest
from sqlalchemy import exc, text

from portalab.core.db import Database
from portalab.core.logging import correlation_scope
from portalab.core.pool_watch import WatchedPool, activity_scope


@pytest.fixture
async def small_pool(empty_db_url: str) -> AsyncIterator[Database]:
    db = Database.from_url(empty_db_url, pool_size=1, max_overflow=0, pool_timeout=1)
    try:
        yield db
    finally:
        await db.dispose()


def _pool(db: Database) -> WatchedPool:
    pool = db.engine.pool
    assert isinstance(pool, WatchedPool)  # every engine the portal makes is watched
    return pool


async def test_the_exhausted_pool_names_who_holds_it(small_pool: Database) -> None:
    taken, release = anyio.Event(), anyio.Event()

    async def hold() -> None:
        with correlation_scope("cafe0001"), activity_scope("job media.images"):
            async with small_pool.session() as session:
                await session.execute(text("SELECT 1"))
                taken.set()
                await release.wait()

    async with anyio.create_task_group() as group:
        group.start_soon(hold)
        await taken.wait()
        held = _pool(small_pool).held()
        assert [(h["label"], h["correlation_id"]) for h in held] == [("job media.images", "cafe0001")]

        with activity_scope("GET /api/v1/auth/site"), pytest.raises(exc.TimeoutError) as raised:
            async with small_pool.session() as session:
                await session.execute(text("SELECT 1"))
        assert "held by: job media.images x1 (oldest" in str(raised.value)
        release.set()

    assert _pool(small_pool).held() == []  # given back, forgotten
    async with small_pool.session() as session:
        assert (await session.execute(text("SELECT 1"))).scalar_one() == 1


async def test_work_without_a_name_is_named_by_its_task(small_pool: Database) -> None:
    taken, release = anyio.Event(), anyio.Event()

    async def refresh_loop() -> None:
        async with small_pool.session() as session:
            await session.execute(text("SELECT 1"))
            taken.set()
            await release.wait()

    async with anyio.create_task_group() as group:
        group.start_soon(refresh_loop)
        await taken.wait()
        [held] = _pool(small_pool).held()
        assert held["label"].startswith("task ") and "refresh_loop" in held["label"]
        release.set()


async def test_a_plain_asyncio_task_is_named_by_its_coroutine(small_pool: Database) -> None:
    taken, release = asyncio.Event(), asyncio.Event()

    async def keep_fresh() -> None:
        async with small_pool.session() as session:
            await session.execute(text("SELECT 1"))
            taken.set()
            await release.wait()

    task = asyncio.create_task(keep_fresh())
    await taken.wait()
    [held] = _pool(small_pool).held()
    assert held["label"].startswith("task ") and "keep_fresh" in held["label"]
    release.set()
    await task
