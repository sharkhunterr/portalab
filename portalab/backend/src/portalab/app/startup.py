"""Issue 681 — what the web process does once at its start: the settings, the services' capabilities, the
visual packs, the member guide, the plugins.

The database may come up after the portal (a backup of the host that restarts the containers one by one, a
reboot): nothing is started before it answers, and what failed is tried again until it is done — the process
would otherwise run on the code's defaults, without any service, until its next restart. The portal serves
meanwhile; ``/readyz`` says the database is missing.
"""

import asyncio
import contextlib
from collections.abc import Awaitable, Callable
from typing import Any

from portalab.core.db import Database
from portalab.core.logging import get_logger

log = get_logger("portalab.startup")

PING_SECONDS = 5.0  # a database still starting can leave a connection hanging
RETRY_SECONDS = 2.0  # the wait doubles at each round that does nothing more
RETRY_MAX_SECONDS = 60.0

Step = Callable[[], Awaitable[bool]]


class Startup:
    def __init__(self, platform: Any, database: Database) -> None:
        self.database = database
        # in order: the services read the connectors' settings, the plugins use both
        self.pending: dict[str, Step] = {
            "settings": platform.refresh_config,
            "services": platform.start_services,
        }
        for name in ("visuals", "wiki"):
            if (module := getattr(platform, name, None)) is not None:
                self.pending[name] = _once(module.start)
        self.pending["plugins"] = platform.plugins.load
        self._task: asyncio.Task[None] | None = None

    async def run_once(self) -> bool:
        """One round; true when nothing is left to do."""
        if not await self._answers():
            return False
        for name, step in list(self.pending.items()):
            try:
                done = await step()
            except Exception:
                log.warning("a start-up step failed", extra={"fields": {"step": name}}, exc_info=True)
                done = False
            if done:
                del self.pending[name]
        return not self.pending

    async def start(self) -> None:
        """The first round before the portal serves; the next ones, if any, in the background."""
        if await self.run_once():
            return
        log.warning("start-up incomplete, will retry", extra={"fields": {"pending": list(self.pending)}})
        self._task = asyncio.create_task(self._retry())

    async def _retry(self) -> None:
        wait = RETRY_SECONDS
        while True:
            await asyncio.sleep(wait)
            left = len(self.pending)
            if await self.run_once():
                log.info("start-up complete")
                return
            wait = RETRY_SECONDS if len(self.pending) < left else min(wait * 2, RETRY_MAX_SECONDS)

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await self._task

    async def _answers(self) -> bool:
        try:
            return await asyncio.wait_for(self.database.ping(), timeout=PING_SECONDS)
        except TimeoutError:
            return False


def _once(start: Callable[[], Awaitable[None]]) -> Step:
    """A module that looks after its own failures: started once."""

    async def step() -> bool:
        await start()
        return True

    return step
