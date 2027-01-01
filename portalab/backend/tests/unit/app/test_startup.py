"""Issue 681: what the web process does at its start waits for the database, and is tried again until done."""

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest

from portalab.app import startup
from portalab.app.startup import Startup


class _Database:
    def __init__(self, answers: list[Any]) -> None:
        self.answers = answers  # the last one stays

    async def ping(self) -> bool:
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if answer == "hangs":
            await asyncio.sleep(60)
        return bool(answer)


class _Platform:
    def __init__(self, services: list[Any] | None = None) -> None:
        self.calls: list[str] = []
        self.services = services or [True]
        self.visuals = SimpleNamespace(start=self._starter("visuals"))
        self.wiki = None
        self.plugins = SimpleNamespace(load=self._done("plugins"))

    def _starter(self, name: str) -> Any:
        async def start() -> None:
            self.calls.append(name)

        return start

    def _done(self, name: str) -> Any:
        async def load() -> bool:
            self.calls.append(name)
            return True

        return load

    async def refresh_config(self) -> bool:
        self.calls.append("settings")
        return True

    async def start_services(self) -> bool:
        self.calls.append("services")
        answer = self.services.pop(0) if len(self.services) > 1 else self.services[0]
        if isinstance(answer, Exception):
            raise answer
        return bool(answer)


@pytest.fixture(autouse=True)
def _quick(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(startup, "RETRY_SECONDS", 0.01)
    monkeypatch.setattr(startup, "PING_SECONDS", 0.05)


async def _finished(started: Startup) -> None:
    assert started._task is not None
    await asyncio.wait_for(started._task, timeout=2)


async def test_everything_is_started_once_in_order_when_the_database_answers() -> None:
    platform = _Platform()
    started = Startup(platform, _Database([True]))  # type: ignore[arg-type]
    await started.start()
    assert platform.calls == ["settings", "services", "visuals", "plugins"]
    assert started._task is None  # nothing left to try again
    await started.stop()


async def test_nothing_is_started_before_the_database_answers() -> None:
    platform = _Platform()
    started = Startup(platform, _Database([False, "hangs", False, True]))  # type: ignore[arg-type]
    await started.start()
    assert platform.calls == []  # the portal serves meanwhile
    await _finished(started)
    assert platform.calls == ["settings", "services", "visuals", "plugins"]


async def test_only_what_failed_is_tried_again() -> None:
    platform = _Platform(services=[False, RuntimeError("no"), True])
    started = Startup(platform, _Database([True]))  # type: ignore[arg-type]
    await started.start()
    await _finished(started)
    assert platform.calls == ["settings", "services", "visuals", "plugins", "services", "services"]


async def test_a_portal_stopped_before_its_database_came_stops_trying() -> None:
    platform = _Platform()
    started = Startup(platform, _Database([False]))  # type: ignore[arg-type]
    await started.start()
    await started.stop()
    assert started._task is not None and started._task.cancelled()
    assert platform.calls == []
