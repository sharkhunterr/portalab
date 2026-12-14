"""Issue 602: a person's profile is kept for hours, unless a service could not answer: then that service is
asked again soon (and « does not know them » is an answer, not a failure) — each service's answer kept by
the metadata cache (issue 625)."""

from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any

from portalab.capabilities.media import PersonRecord, SourceUnavailable
from portalab.core.time import FixedClock
from portalab.modules.media.lookups import SHORT_S, Lookups, Policy
from portalab.modules.media.people import Profiles


class Provider:
    def __init__(self, answer: Any) -> None:
        self.answer = answer
        self.asked = 0

    async def person(self, name: str, ids: Any, language: str) -> Any:
        self.asked += 1
        if isinstance(self.answer, Exception):
            raise self.answer
        return self.answer


def _profiles(*providers: tuple[str, Provider]) -> tuple[Profiles, FixedClock]:
    registrations = [
        SimpleNamespace(instance_ref=key, metadata={"connector": key, "name": key}, provider=provider)
        for key, provider in providers
    ]
    capabilities = SimpleNamespace(system_providers=lambda capability: registrations)
    clock = FixedClock(datetime(2026, 12, 14, tzinfo=UTC))
    lookups = Lookups(capabilities, None, lambda: Policy(mode="short"), clock=clock)  # type: ignore[arg-type]
    return Profiles(capabilities, lookups), clock  # type: ignore[arg-type]


async def test_a_service_that_could_not_answer_is_asked_again_soon() -> None:
    tmdb = Provider(PersonRecord(ids={"tmdb": "1"}, name="Robin Hobb"))
    hardcover = Provider(SourceUnavailable("unavailable"))
    profiles, clock = _profiles(("tmdb", tmdb), ("hardcover", hardcover))
    found = await profiles.profile("Robin Hobb", {}, "fr")
    assert found is not None and found.record.name == "Robin Hobb"
    clock.advance(timedelta(seconds=SHORT_S - 1))
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 1  # not waited on again at once
    clock.advance(timedelta(seconds=2))
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 2 and tmdb.asked == 1  # the one that answered is kept for hours


async def test_a_service_that_does_not_know_them_is_an_answer() -> None:
    tmdb = Provider(PersonRecord(ids={"tmdb": "1"}, name="Robin Hobb"))
    hardcover = Provider(SourceUnavailable("not_found"))
    profiles, clock = _profiles(("tmdb", tmdb), ("hardcover", hardcover))
    await profiles.profile("Robin Hobb", {}, "fr")
    clock.advance(timedelta(seconds=SHORT_S + 1))
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 1  # kept for hours
