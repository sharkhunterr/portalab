"""Issue 625 — the metadata services' answers kept in the database (« long », the default): a restart loses
nothing, the answers nobody opened for ``keepDays`` go, the worker refreshes the due ones (« complete »), and
the administrator may empty the cache; « short » keeps none in the database."""

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from portalab.capabilities.media import BookDetails, PersonCredit
from portalab.core.db import Database
from portalab.core.time import FixedClock
from portalab.modules.media.lookups import Lookups, Policy

pytestmark = pytest.mark.integration


class Hardcover:
    def __init__(self) -> None:
        self.asked: list[str] = []
        self.title = "Assassin's Apprentice"

    async def book(self, ref: str) -> BookDetails:
        self.asked.append(ref)
        return BookDetails(ref=ref, title=self.title, authors=["Robin Hobb"], series=[("Farseer", 1.0)])

    async def saga(self, saga_id: str, language: str) -> list[PersonCredit]:
        self.asked.append(saga_id)
        return [PersonCredit(tmdb_id="1", kind="movie", title="One", year=2001, department="saga")]


def _lookups(database: Database, service: Any, policy: list[Policy], clock: FixedClock) -> Lookups:
    registration = SimpleNamespace(instance_ref="hc", provider=service)
    capabilities = SimpleNamespace(system_providers=lambda capability: [registration])
    return Lookups(capabilities, database, lambda: policy[0], clock=clock)  # type: ignore[arg-type]


async def test_kept_across_a_restart_swept_refreshed_and_emptied(database: Database) -> None:
    clock = FixedClock(datetime(2026, 12, 14, 9, 0, tzinfo=UTC))
    hardcover, policy = Hardcover(), [Policy(mode="long", refresh_hours=24, keep_days=30)]
    first = _lookups(database, hardcover, policy, clock)
    book = await first.ask("book", "hc", "42")
    await first.ask("saga", "hc", "531241", "fr")
    assert book.title == "Assassin's Apprentice"

    restarted = _lookups(database, hardcover, policy, clock)  # nothing in memory: read from the database
    again = await restarted.ask("book", "hc", "42")
    assert isinstance(again, BookDetails) and again.title == book.title and again.series[0][0] == "Farseer"
    assert hardcover.asked == ["42", "531241"]
    stats = await restarted.stats()
    assert (stats.stored, stats.kinds, stats.mode) == (2, {"book": 1, "saga": 1}, "long")
    assert stats.bytes > 0

    # opened again within the month: kept; the saga nobody opened goes
    clock.advance(timedelta(days=20))
    await _lookups(database, hardcover, policy, clock).ask("book", "hc", "42")  # aged: asked again behind
    for _ in range(20):
        await asyncio.sleep(0.01)
    assert hardcover.asked == ["42", "531241", "42"]
    clock.advance(timedelta(days=11))
    assert await restarted.sweep() == 1
    assert (await restarted.stats()).kinds == {"book": 1}

    # « complete »: the worker asks the due ones again, with the arguments they were asked with
    policy[0] = Policy(mode="complete", refresh_hours=24, keep_days=30)
    hardcover.title = "L'Apprenti assassin"
    worker = _lookups(database, hardcover, policy, clock)
    assert await worker.refresh_due() == 1
    fresh = await _lookups(database, hardcover, policy, clock).ask("book", "hc", "42")
    assert fresh.title == hardcover.title

    await worker.clear()
    assert (await worker.stats()).stored == 0

    # « short »: the daily sweep empties the database
    await worker.ask("book", "hc", "7")
    policy[0] = Policy(mode="short")
    await worker.sweep()
    assert (await worker.stats()).stored == 0
