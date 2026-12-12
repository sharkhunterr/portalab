"""Who holds the database connections — #616.

On the Tower the portal once waited 30 s for a connection (« QueuePool limit of size 5 overflow 10
reached ») while it had served no request for minutes, and nothing told which work held the fifteen
connections. The pool now remembers, for each connection it lends, who borrowed it — the request (method
and path), the job (its kind) or the background task (its coroutine) — and since when. When it runs out,
the error names them; the runtime page shows the longest held.

Only labels are kept: a method and a path without its query, a job kind, a coroutine's name — never a
parameter, a payload or a user's data.
"""

import asyncio
import logging
import time
from collections import Counter
from collections.abc import Iterator
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from typing import Any

from sqlalchemy import exc
from sqlalchemy.pool import AsyncAdaptedQueuePool, ConnectionPoolEntry

from portalab.core.logging import get_correlation_id

log = logging.getLogger("portalab.db.pool")

LABEL_MAX = 120
SHOWN = 6  # holders named in the error (grouped by label)

_activity: ContextVar[str | None] = ContextVar("portalab_db_activity", default=None)


@contextmanager
def activity_scope(label: str) -> Iterator[None]:
    """Name the work running here (« GET /api/v1/me », « job media.images ») for the connections it takes."""
    token = _activity.set(label[:LABEL_MAX])
    try:
        yield
    finally:
        _activity.reset(token)


def current_activity() -> str:
    label = _activity.get()
    if label:
        return label
    try:
        task = asyncio.current_task()
    except RuntimeError:
        task = None
    if task is None:
        return "outside any task"
    name = task.get_name()  # anyio names its tasks after their function
    if name.startswith("Task-"):  # asyncio's own numbering: the coroutine says more
        name = getattr(task.get_coro(), "__qualname__", None) or name
    return f"task {name}"[:LABEL_MAX]


@dataclass(frozen=True, slots=True)
class Holder:
    label: str
    correlation_id: str | None
    since: float  # time.monotonic()

    def age(self, now: float) -> float:
        return max(now - self.since, 0.0)


class WatchedPool(AsyncAdaptedQueuePool):
    """The asyncio queue pool, remembering who borrowed each connection it lent."""

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self.holders: dict[int, Holder] = {}

    def _do_get(self) -> ConnectionPoolEntry:
        try:
            record = super()._do_get()
        except exc.TimeoutError as error:
            raise self._exhausted(error) from error
        self.holders[id(record)] = Holder(current_activity(), get_correlation_id(), time.monotonic())
        return record

    def _do_return_conn(self, record: ConnectionPoolEntry) -> None:
        self.holders.pop(id(record), None)
        super()._do_return_conn(record)

    def held(self, limit: int | None = None) -> list[dict[str, Any]]:
        """The connections lent right now, the longest held first."""
        now = time.monotonic()
        ordered = sorted(self.holders.values(), key=lambda h: h.since)
        return [
            {"label": h.label, "correlation_id": h.correlation_id, "age_s": round(h.age(now), 1)}
            for h in ordered[:limit]
        ]

    def summary(self) -> str:
        """« GET /api/v1/stream x12 (oldest 340 s), job media.images x3 (oldest 31 s) »."""
        now = time.monotonic()
        counts = Counter(h.label for h in self.holders.values())
        oldest: dict[str, float] = {}
        for h in self.holders.values():
            oldest[h.label] = max(oldest.get(h.label, 0.0), h.age(now))
        parts = [
            f"{label} x{count} (oldest {oldest[label]:.0f} s)"
            for label, count in sorted(counts.items(), key=lambda item: (-item[1], -oldest[item[0]]))[:SHOWN]
        ]
        if len(counts) > SHOWN:
            parts.append(f"{len(counts) - SHOWN} more")
        return ", ".join(parts) or "nobody (connections lost before being given back)"

    def _exhausted(self, error: exc.TimeoutError) -> exc.TimeoutError:
        held = self.held()
        log.error(
            "database pool exhausted",
            extra={"fields": {"checked_out": len(held), "holders": held}},
        )
        return exc.TimeoutError(f"{error.args[0] if error.args else error} — held by: {self.summary()}")
