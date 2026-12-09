"""Issue 581 — the administrators told when the portal itself goes wrong: a new error (or one back after it
was resolved), a background job given up on, the worker gone silent. Each kind can be turned off in the
configuration (``observability.alerts.*``), at most ``maxPerHour`` alerts an hour (a flood never becomes a
mailbox full); each administrator chooses portal and/or e-mail in their notification preferences."""

import time
from collections import deque
from collections.abc import Callable
from typing import Any

from sqlalchemy import func, select

from portalab.core.db import Database
from portalab.core.jobs.models import Job
from portalab.core.time import Clock, utc_now
from portalab.modules.observability.alerts.service import AlertService
from portalab.modules.observability.observability import log
from portalab.modules.observability.runtime import Runtime
from portalab.modules.observability.settings import ObservabilityConfig

HOUR = 3600.0
TITLE_CHARS = 160


class OperationalAlerts:
    def __init__(
        self,
        database: Database,
        alerts: AlertService,
        runtime: Runtime,
        config: Callable[[], ObservabilityConfig],
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.alerts = alerts
        self.runtime = runtime
        self.config = config
        self.clock = clock
        self._sent: deque[float] = deque()
        self._dead_since = utc_now(clock)  # the jobs given up on before this process started were told then
        self._worker_alive: bool | None = None

    def _room(self) -> bool:
        now = time.monotonic()
        while self._sent and now - self._sent[0] > HOUR:
            self._sent.popleft()
        if len(self._sent) >= max(1, self.config().alert_max_per_hour):
            log.info("operational alert held back (hourly limit)")
            return False
        self._sent.append(now)
        return True

    async def _raise(
        self, key: str, title: str, severity: str, component: str, facts: dict[str, Any]
    ) -> bool:
        if not self._room():
            return False
        await self.alerts.raise_alert(key, title[:TITLE_CHARS], severity, component, facts)
        return True

    async def errors(self, fresh: list[tuple[str, dict[str, Any]]]) -> int:
        """The new errors a flush recorded (the collector's ``fresh``, drained here)."""
        drained, fresh[:] = list(fresh), []
        if not drained or not self.config().alert_new_errors:
            return 0
        told = 0
        for component, error in drained:
            message = str(error.get("message") or error.get("type") or "error").splitlines()[0]
            category = str(error.get("category") or "error")
            critical = str(error.get("level") or "") == "critical" or component in ("portal", "db")
            told += await self._raise(
                f"error:{component}:{category}",
                f"{component}: {message}",
                "critical" if critical else "warning",
                component,
                {"kind": "error", "label": component, "status": category},
            )
        return told

    async def dead_jobs(self) -> int:
        """The jobs given up on since the last look, one alert per kind."""
        if not self.config().alert_dead_jobs:
            self._dead_since = utc_now(self.clock)
            return 0
        now = utc_now(self.clock)
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(Job.kind, func.count(), func.max(Job.last_error))
                    .where(Job.status == "dead", Job.updated_at > self._dead_since, Job.updated_at <= now)
                    .group_by(Job.kind)
                )
            ).all()
        self._dead_since = now
        told = 0
        for kind, count, error in rows:
            reason = str(error or "").splitlines()[0][:100] if error else ""
            told += await self._raise(
                f"job:{kind}:{now.isoformat()}",
                f"{kind} given up after its attempts" + (f" ({reason})" if reason else ""),
                "warning",
                "jobs",
                {"kind": "job", "label": kind, "status": str(count)},
            )
        return told

    async def worker(self) -> bool:
        """Told once when the last worker goes silent (read by the web process: a silent worker cannot)."""
        if not self.config().alert_worker_silent:
            return False
        processes = await self.runtime.processes()
        workers = [p for p in processes if p["process"] == "worker"]
        if not workers:
            return False  # none ever told anything: nothing to compare with
        alive = any(p["alive"] for p in workers)
        was, self._worker_alive = self._worker_alive, alive
        if was and not alive:
            return await self._raise(
                "worker:silent",
                "The worker is not answering",
                "critical",
                "jobs",
                {"kind": "worker", "label": "worker", "status": "silent"},
            )
        return False
