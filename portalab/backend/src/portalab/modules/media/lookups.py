"""Issue 624: what the metadata services tell of a collection — a saga's films (TMDB), a book series' volumes
(Hardcover), a game franchise's games (IGDB), a book's or a game's sheet — kept, as a person's profile is
(#92, #602), and brought up to date as it ages.

The same page opened again asks no service. An answer older than ``LOOKUP_TTL`` is still served at once, and
asked again behind it, so the next visit has the fresh one; an answer that could not be had (``None``, a
service down) ages after ``SHORT_TTL`` only; past ``STALE_MAX`` an answer is too old to be shown and is asked
again first. A lookup that failed outright is not kept, and a failed refresh leaves the kept answer as it was.
Only the services' answers are kept: what the library holds of them is read afresh each time."""

import asyncio
import logging
import time
from collections.abc import Awaitable, Callable, Hashable
from functools import partial
from typing import TypeVar, cast

LOOKUP_TTL = 6 * 3600
SHORT_TTL = 10 * 60
STALE_MAX = 7 * 24 * 3600
LIMIT = 500

T = TypeVar("T")

log = logging.getLogger(__name__)


def _told(value: object) -> bool:
    return value is not None


class Lookups:
    def __init__(self, clock: Callable[[], float] = time.monotonic) -> None:
        self._clock = clock
        self._kept: dict[Hashable, tuple[float, float, object]] = {}  # key → (fresh until, asked at, answer)
        self._refreshing: dict[Hashable, asyncio.Task[None]] = {}

    async def kept(
        self, key: Hashable, ask: Callable[[], Awaitable[T]], *, told: Callable[[T], bool] = _told
    ) -> T:
        """The answer kept for ``key`` (asked again behind it once aged), else ``ask()``'s — fresh
        ``LOOKUP_TTL`` when ``told``, else ``SHORT_TTL``; an exception from ``ask`` goes through, unkept."""
        now = self._clock()
        hit = self._kept.get(key)
        if hit is not None and now - hit[1] < STALE_MAX:
            if now >= hit[0] and key not in self._refreshing:
                task = asyncio.create_task(self._refresh(key, ask, told))
                self._refreshing[key] = task
                task.add_done_callback(partial(self._done, key))
            return cast(T, hit[2])
        value = await ask()
        self._keep(key, value, told(value))
        return value

    async def _refresh(
        self, key: Hashable, ask: Callable[[], Awaitable[T]], told: Callable[[T], bool]
    ) -> None:
        try:
            value = await ask()
        except Exception as exc:  # the kept answer stays; the next visit tries again
            log.info("lookup refresh failed: %s: %s", type(exc).__name__, exc)
            return
        hit = self._kept.get(key)
        if not told(value) and hit is not None and hit[2] is not None:
            return  # a service that cannot tell now does not erase what it told before
        self._keep(key, value, told(value))

    def _done(self, key: Hashable, _: object) -> None:
        self._refreshing.pop(key, None)

    def _keep(self, key: Hashable, value: object, told: bool) -> None:
        now = self._clock()
        if key not in self._kept and len(self._kept) >= LIMIT:
            self._kept.clear()
        self._kept[key] = (now + (LOOKUP_TTL if told else SHORT_TTL), now, value)

    def clear(self) -> None:
        self._kept.clear()
