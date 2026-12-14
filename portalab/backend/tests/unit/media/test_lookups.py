"""Issue 625: the metadata services' answers kept as the administrator chose — served at once, asked again
behind the page once aged, a failure neither kept nor waited on again at once; ``off`` keeps nothing."""

import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

import pytest

from portalab.capabilities.media import BookDetails, PersonRecord, SourceUnavailable
from portalab.core.time import FixedClock
from portalab.modules.media.lookups import SHORT_S, LookupFailed, Lookups, Policy


class Service:
    def __init__(self, *answers: object) -> None:
        self.answers = list(answers)
        self.asked = 0

    async def book(self, ref: str) -> object:
        return self._next()

    async def person(self, name: str, ids: Any, language: str) -> object:
        return self._next()

    def _next(self) -> object:
        self.asked += 1
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


def _lookups(service: Service, policy: Policy) -> tuple[Lookups, FixedClock]:
    clock = FixedClock(datetime(2026, 12, 14, tzinfo=UTC))
    registration = SimpleNamespace(instance_ref="s-1", provider=service)
    capabilities = SimpleNamespace(system_providers=lambda capability: [registration])
    return Lookups(capabilities, None, lambda: policy, clock=clock), clock  # type: ignore[arg-type]


async def _settle() -> None:
    for _ in range(5):
        await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_kept_while_fresh_then_refreshed_behind_the_page() -> None:
    service = Service("old", "new")
    lookups, clock = _lookups(service, Policy(mode="short", refresh_hours=24))
    assert await lookups.ask("book", "s-1", "42") == "old"
    clock.advance(timedelta(hours=23))
    assert await lookups.ask("book", "s-1", "42") == "old"
    assert service.asked == 1
    clock.advance(timedelta(hours=1))
    assert await lookups.ask("book", "s-1", "42") == "old"  # at once, the service asked behind it
    await _settle()
    assert service.asked == 2
    assert await lookups.ask("book", "s-1", "42") == "new"


@pytest.mark.asyncio
async def test_refresh_at_every_visit_one_at_a_time() -> None:
    service = Service("a")
    lookups, _ = _lookups(service, Policy(mode="short", refresh_hours=0))
    await lookups.ask("book", "s-1", "42")
    await asyncio.gather(*(lookups.ask("book", "s-1", "42") for _ in range(5)))
    await _settle()
    assert service.asked == 2


@pytest.mark.asyncio
async def test_off_keeps_nothing() -> None:
    service = Service("a")
    lookups, _ = _lookups(service, Policy(mode="off"))
    await lookups.ask("book", "s-1", "42")
    await lookups.ask("book", "s-1", "42")
    assert service.asked == 2


@pytest.mark.asyncio
async def test_a_failed_refresh_keeps_the_answer() -> None:
    service = Service("kept", RuntimeError("down"), None)
    lookups, clock = _lookups(service, Policy(mode="short", refresh_hours=1))
    await lookups.ask("book", "s-1", "42")
    clock.advance(timedelta(hours=1))
    await lookups.ask("book", "s-1", "42")
    await _settle()
    assert await lookups.ask("book", "s-1", "42") == "kept"
    clock.advance(timedelta(seconds=SHORT_S))
    await lookups.ask("book", "s-1", "42")
    await _settle()
    assert await lookups.ask("book", "s-1", "42") == "kept"  # an empty answer does not erase it either
    assert service.asked == 3


@pytest.mark.asyncio
async def test_a_failure_is_not_kept_nor_waited_on_again_at_once() -> None:
    service = Service(SourceUnavailable("unavailable"), "found")
    lookups, clock = _lookups(service, Policy(mode="short"))
    with pytest.raises(SourceUnavailable):
        await lookups.ask("book", "s-1", "42")
    with pytest.raises(LookupFailed):
        await lookups.ask("book", "s-1", "42")
    assert service.asked == 1
    clock.advance(timedelta(seconds=SHORT_S))
    assert await lookups.ask("book", "s-1", "42") == "found"


@pytest.mark.asyncio
async def test_nothing_told_is_asked_again_sooner_but_not_known_is_an_answer() -> None:
    books = Service(None, "found")
    lookups, clock = _lookups(books, Policy(mode="short", refresh_hours=24))
    assert await lookups.ask("book", "s-1", "42") is None
    clock.advance(timedelta(seconds=SHORT_S))
    await lookups.ask("book", "s-1", "42")
    await _settle()
    assert await lookups.ask("book", "s-1", "42") == "found"
    people = Service(SourceUnavailable("not_found"))
    lookups, clock = _lookups(people, Policy(mode="short", refresh_hours=24))
    assert await lookups.ask("person", "s-1", "Robin Hobb", {}, "fr") is None
    clock.advance(timedelta(hours=1))
    assert await lookups.ask("person", "s-1", "Robin Hobb", {}, "fr") is None
    assert people.asked == 1  # « does not know them » is kept as long as an answer


@pytest.mark.asyncio
async def test_another_mode_starts_afresh() -> None:
    service = Service(PersonRecord(ids={}, name="A"), PersonRecord(ids={}, name="B"))
    policy = [Policy(mode="short")]
    registration = SimpleNamespace(instance_ref="s-1", provider=service)
    capabilities = SimpleNamespace(system_providers=lambda capability: [registration])
    lookups = Lookups(capabilities, None, lambda: policy[0])  # type: ignore[arg-type]
    await lookups.ask("person", "s-1", "A", {}, "fr")
    policy[0] = Policy(mode="long")
    found = await lookups.ask("person", "s-1", "A", {}, "fr")
    assert found.name == "B" and service.asked == 2


@pytest.mark.asyncio
async def test_a_database_out_of_reach_leaves_the_page_served() -> None:
    class Down:
        def session(self) -> Any:
            raise ConnectionError("down")

        def unit_of_work(self) -> Any:
            raise ConnectionError("down")

    book = BookDetails(ref="42", title="Assassin's Apprentice")
    service = Service(book)
    registration = SimpleNamespace(instance_ref="s-1", provider=service)
    capabilities = SimpleNamespace(system_providers=lambda capability: [registration])
    lookups = Lookups(capabilities, Down(), lambda: Policy(mode="long"))  # type: ignore[arg-type]
    assert await lookups.ask("book", "s-1", "42") == book
    assert await lookups.ask("book", "s-1", "42") == book
    assert service.asked == 1  # kept in memory all the same


@pytest.mark.asyncio
async def test_a_title_outside_the_library_is_kept() -> None:
    from portalab.capabilities.media import MetadataRecord

    class Tmdb:
        asked = 0

        async def lookup(self, kind: str, ids: Any, title: str, year: Any, language: str) -> MetadataRecord:
            Tmdb.asked += 1
            return MetadataRecord(ids={"tmdb": "1"}, title=title, genres=["Drama"], keywords=["sea"])

    registration = SimpleNamespace(instance_ref="tmdb-1", provider=Tmdb())
    capabilities = SimpleNamespace(system_providers=lambda capability: [registration])
    lookups = Lookups(capabilities, None, lambda: Policy(mode="short"))  # type: ignore[arg-type]
    first = await lookups.ask("title", "tmdb-1", "movie", {"tmdb": "1"}, "Dune", 2021, "fr")
    again = await lookups.ask("title", "tmdb-1", "movie", {"tmdb": "1"}, "Dune", 2021, "fr")
    assert first.keywords == ["sea"] and again is first and Tmdb.asked == 1
