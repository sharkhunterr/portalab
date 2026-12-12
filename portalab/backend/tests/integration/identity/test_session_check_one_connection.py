"""Issue 617 — the session check never takes a second connection while it holds one.

A page fires a burst of requests; each checked its session holding a connection, and — on a new day's first
request, with the time zone's cache expired — asked the settings for ``economy.timezone``, which take a
connection of their own. Fifteen requests each holding one and waiting for another emptied the pool for
30 s. Here the pool has a single connection: any nested checkout times out instead of passing.
"""

from collections.abc import AsyncIterator
from datetime import timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import text

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.config import EffectiveValue
from portalab.core.db import Database
from portalab.core.time import FixedClock
from portalab.modules.identity.services import visits as visits_service
from tests.identity_fakes import IdentityHarness, make_context
from tests.integration.identity.helpers import create_user, login, module_of
from tests.integration.identity.test_daily_visit import visits

pytestmark = pytest.mark.integration


class SettingsOnTheirOwnConnection:
    """Like the administration's settings: every read outside a request's memo opens its own session."""

    def __init__(self, database: Database) -> None:
        self.database = database
        self.reads = 0

    async def get(
        self, key: str, *, user_id: UUID | None = None, module: str | None = None, plugin: str | None = None
    ) -> EffectiveValue:
        async with self.database.session() as session:
            await session.execute(text("SELECT 1"))
        self.reads += 1
        if key == "economy.timezone":
            return EffectiveValue(key, "Europe/Paris", "global")
        raise KeyError(key)  # any other setting: unreadable, its reader's fallback applies


@pytest.fixture
async def database(migrated_db_url: str) -> AsyncIterator[Database]:
    db = Database.from_url(migrated_db_url, pool_size=1, max_overflow=0, pool_timeout=2)
    try:
        yield db
    finally:
        await db.dispose()


@pytest.fixture
def settings(database: Database) -> SettingsOnTheirOwnConnection:
    return SettingsOnTheirOwnConnection(database)


@pytest.fixture
def harness(
    database: Database, tmp_path: Path, clock: FixedClock, settings: SettingsOnTheirOwnConnection
) -> IdentityHarness:
    return make_context(
        database, tmp_path / "blobs", clock=clock, extra_providers=[(CONFIG, settings, "administration")]
    )


@pytest.fixture(autouse=True)
def zone_unknown(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(visits_service, "_zone", None)


async def test_a_new_days_first_request_passes_on_a_single_connection(
    app: Any, client: httpx.AsyncClient, clock: FixedClock, settings: SettingsOnTheirOwnConnection
) -> None:
    await create_user(module_of(app), "alice")
    assert (await login(client, "alice")).status_code == 200
    assert len(await visits(app)) == 1

    clock.advance(timedelta(days=1))
    visits_service._zone = None  # the zone's five minutes are over: read again, on this request
    before = settings.reads
    response = await client.get("/api/v1/me")

    assert response.status_code == 200, response.text
    assert settings.reads == before + 1  # the setting was read — before the check took its connection
    assert len(await visits(app)) == 2  # and the new day's visit recorded


async def test_signing_in_reads_the_zone_before_holding_a_connection(
    app: Any, client: httpx.AsyncClient, settings: SettingsOnTheirOwnConnection
) -> None:
    await create_user(module_of(app), "bob")
    assert (await login(client, "bob")).status_code == 200
    assert settings.reads >= 1
    assert len(await visits(app)) == 1
