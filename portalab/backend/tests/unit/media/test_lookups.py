"""Issue 624: the services' answers kept, served at once, and brought up to date as they age."""

import asyncio

import pytest

from portalab.modules.media.lookups import LOOKUP_TTL, SHORT_TTL, STALE_MAX, Lookups


class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


class Service:
    def __init__(self, *answers: object) -> None:
        self.answers = list(answers)
        self.asked = 0

    async def __call__(self) -> object:
        self.asked += 1
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, Exception):
            raise answer
        return answer


async def _settle() -> None:
    for _ in range(3):
        await asyncio.sleep(0)


@pytest.mark.asyncio
async def test_asked_once_while_fresh() -> None:
    clock, service = Clock(), Service("saga")
    lookups = Lookups(clock)
    assert await lookups.kept("k", service) == "saga"
    clock.now += LOOKUP_TTL - 1
    assert await lookups.kept("k", service) == "saga"
    assert service.asked == 1


@pytest.mark.asyncio
async def test_aged_answer_served_then_refreshed_behind() -> None:
    clock, service = Clock(), Service("old", "new")
    lookups = Lookups(clock)
    await lookups.kept("k", service)
    clock.now += LOOKUP_TTL
    assert await lookups.kept("k", service) == "old"  # at once, no wait for the service
    await _settle()
    assert service.asked == 2
    assert await lookups.kept("k", service) == "new"
    assert service.asked == 2


@pytest.mark.asyncio
async def test_one_refresh_at_a_time() -> None:
    clock, service = Clock(), Service("a")
    lookups = Lookups(clock)
    await lookups.kept("k", service)
    clock.now += LOOKUP_TTL
    await asyncio.gather(*(lookups.kept("k", service) for _ in range(5)))
    await _settle()
    assert service.asked == 2


@pytest.mark.asyncio
async def test_failed_refresh_keeps_the_answer() -> None:
    clock, service = Clock(), Service("kept", RuntimeError("down"), None)
    lookups = Lookups(clock)
    await lookups.kept("k", service)
    clock.now += LOOKUP_TTL
    await lookups.kept("k", service)
    await _settle()
    assert await lookups.kept("k", service) == "kept"
    await _settle()
    assert await lookups.kept("k", service) == "kept"  # an empty answer does not erase it either


@pytest.mark.asyncio
async def test_nothing_told_is_asked_again_sooner() -> None:
    clock, service = Clock(), Service(None, "found")
    lookups = Lookups(clock)
    assert await lookups.kept("k", service) is None
    clock.now += SHORT_TTL
    await lookups.kept("k", service)
    await _settle()
    assert await lookups.kept("k", service) == "found"


@pytest.mark.asyncio
async def test_too_old_is_asked_first_and_failures_are_not_kept() -> None:
    clock, service = Clock(), Service(RuntimeError("down"), "first", "second")
    lookups = Lookups(clock)
    with pytest.raises(RuntimeError):
        await lookups.kept("k", service)
    assert await lookups.kept("k", service) == "first"
    clock.now += STALE_MAX
    assert await lookups.kept("k", service) == "second"
