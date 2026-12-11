"""Issue 602: a person's profile is kept for hours, unless a service could not answer: then it is asked again
soon (and « does not know them » is an answer, not a failure)."""

from types import SimpleNamespace
from typing import Any

import pytest

from portalab.capabilities.media import PersonRecord, SourceUnavailable
from portalab.modules.media import people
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


def _profiles(*providers: tuple[str, Provider]) -> Profiles:
    registrations = [
        SimpleNamespace(instance_ref=key, metadata={"connector": key, "name": key}, provider=provider)
        for key, provider in providers
    ]
    return Profiles(SimpleNamespace(system_providers=lambda capability: registrations))  # type: ignore[arg-type]


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> list[float]:
    now = [1000.0]
    monkeypatch.setattr(people.time, "monotonic", lambda: now[0])
    return now


async def test_a_profile_is_asked_again_sooner_when_a_service_could_not_answer(clock: list[float]) -> None:
    tmdb = Provider(PersonRecord(ids={"tmdb": "1"}, name="Robin Hobb"))
    hardcover = Provider(SourceUnavailable("unavailable"))
    profiles = _profiles(("tmdb", tmdb), ("hardcover", hardcover))
    found = await profiles.profile("Robin Hobb", {}, "fr")
    assert found is not None and found.record.name == "Robin Hobb"
    clock[0] += people.SHORT_TTL - 1
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 1  # kept a while
    clock[0] += 2
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 2 and tmdb.asked == 2  # asked again, well before the hours a full one is kept


async def test_a_service_that_does_not_know_them_is_an_answer(clock: list[float]) -> None:
    tmdb = Provider(PersonRecord(ids={"tmdb": "1"}, name="Robin Hobb"))
    hardcover = Provider(SourceUnavailable("not_found"))
    profiles = _profiles(("tmdb", tmdb), ("hardcover", hardcover))
    await profiles.profile("Robin Hobb", {}, "fr")
    clock[0] += people.SHORT_TTL + 1
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 1  # kept for hours
    clock[0] += people.PROFILE_TTL
    await profiles.profile("Robin Hobb", {}, "fr")
    assert hardcover.asked == 2
