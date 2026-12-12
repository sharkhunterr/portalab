"""Issue 580 — how the portal runs, for the administrators analysing a problem: every process (the web server,
each worker) tells every few seconds who it is and how it does (memory, CPU, threads, database pool, event
loop lag, log lines dropped) in ``obs.processes``; the job queues are read from the jobs themselves — what
waits, runs (on which worker, since when), retries or died (with its error and correlation id, to find its
log lines) — and a dead or failing job can be queued again (audited)."""

import asyncio
import contextlib
import os
import resource
import socket
import threading
import time
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.administration import PanelResult, RequiredAction
from portalab.core.audit_port import AuditRecord, AuditSink
from portalab.core.authz_port import Principal, ResourceRef
from portalab.core.db import Database
from portalab.core.jobs.models import Job
from portalab.core.logging import log_tap
from portalab.core.pool_watch import WatchedPool
from portalab.core.time import Clock, utc_now
from portalab.modules.observability.models import ProcessBeacon

BEAT_SECONDS = 15.0
ALIVE = timedelta(seconds=60)  # four beats missed: the process is gone (or stuck)
FORGET = timedelta(days=1)
FAILED_SHOWN = 30
STATUS = Path("/proc/self/status")
ERROR_CHARS = 2_000


def instance_id() -> str:
    """The same name the worker claims jobs with (``core.jobs.worker.default_worker_id``)."""
    return f"{socket.gethostname()}:{os.getpid()}"


def _rss_bytes() -> int | None:
    """This process' resident memory now (Linux), else its peak."""
    with contextlib.suppress(OSError, ValueError):
        for line in STATUS.read_text(encoding="ascii").splitlines():
            if line.startswith("VmRSS:"):
                return int(line.split()[1]) * 1024
    with contextlib.suppress(Exception):
        return int(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss) * 1024
    return None


def _cpu_seconds() -> float:
    usage = resource.getrusage(resource.RUSAGE_SELF)
    return float(usage.ru_utime + usage.ru_stime)


HELD_SHOWN = 5


def _pool(database: Database) -> dict[str, Any] | None:
    pool = getattr(getattr(database, "engine", None), "pool", None)
    if pool is None:
        return None
    out: dict[str, Any] = {}
    for name in ("size", "checkedout", "overflow", "checkedin"):
        reader = getattr(pool, name, None)
        if callable(reader):
            with contextlib.suppress(Exception):
                out[name] = int(reader())
    if isinstance(pool, WatchedPool):  # #616: the longest-held connections, who holds them
        out["held"] = [{"label": h["label"], "age_s": h["age_s"]} for h in pool.held(HELD_SHOWN)]
    return out or None


class Beacon:
    """This process telling how it does, every ``interval`` seconds, until stopped (or cancelled)."""

    def __init__(
        self,
        database: Database,
        process: str,
        version: str,
        *,
        queues: tuple[str, ...] = (),
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.process = process
        self.version = version
        self.queues = queues
        self.clock = clock
        self.instance = instance_id()
        self.started_at = utc_now(clock)
        self._cpu = (_cpu_seconds(), time.monotonic())

    def facts(self, lag_ms: float | None = None) -> dict[str, Any]:
        cpu, at = _cpu_seconds(), time.monotonic()
        spent, elapsed = cpu - self._cpu[0], at - self._cpu[1]
        self._cpu = (cpu, at)
        return {
            "pid": os.getpid(),
            "host": socket.gethostname(),
            "rss_bytes": _rss_bytes(),
            "cpu_percent": round(100 * spent / elapsed, 1) if elapsed > 0 else None,
            "cpu_seconds": round(cpu, 1),
            "threads": threading.active_count(),
            "tasks": len(asyncio.all_tasks()) if _running_loop() else None,
            "pool": _pool(self.database),
            "loop_lag_ms": None if lag_ms is None else round(max(lag_ms, 0.0), 1),
            "log_dropped": log_tap.dropped,
            "queues": list(self.queues),
        }

    async def beat(self, lag_ms: float | None = None) -> None:
        now = utc_now(self.clock)
        values = {
            "process": self.process,
            "version": self.version[:64],
            "started_at": self.started_at,
            "seen_at": now,
            "facts": self.facts(lag_ms),
        }
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(ProcessBeacon)
                .values(instance=self.instance[:200], **values)
                .on_conflict_do_update(index_elements=[ProcessBeacon.instance], set_=values)
            )
            await uow.session.execute(delete(ProcessBeacon).where(ProcessBeacon.seen_at < now - FORGET))

    async def forget(self) -> None:
        """A process stopping cleanly takes itself off the list (one killed fades out after a minute)."""
        with contextlib.suppress(Exception):
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    delete(ProcessBeacon).where(ProcessBeacon.instance == self.instance)
                )

    async def run(self, stop: asyncio.Event | None = None, interval: float = BEAT_SECONDS) -> None:
        try:
            await self._beat_until(stop, interval)
        finally:
            await asyncio.shield(self.forget())

    async def _beat_until(self, stop: asyncio.Event | None, interval: float) -> None:
        lag: float | None = None
        while stop is None or not stop.is_set():
            with contextlib.suppress(Exception):
                await self.beat(lag)
            started = time.monotonic()
            if stop is None:
                await asyncio.sleep(interval)
            else:
                with contextlib.suppress(TimeoutError):
                    await asyncio.wait_for(stop.wait(), timeout=interval)
            # how late the loop woke up: a blocked event loop shows here
            lag = (
                (time.monotonic() - started - interval) * 1000 if stop is None or not stop.is_set() else None
            )


def _running_loop() -> bool:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return False
    return True


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def _job(row: Job) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "kind": row.kind,
        "queue": row.queue,
        "status": row.status,
        "attempts": row.attempts,
        "max_attempts": row.max_attempts,
        "run_at": _iso(row.run_at),
        "updated_at": _iso(row.updated_at),
        "locked_by": row.locked_by,
        "correlation_id": row.correlation_id,
        "error": (row.last_error or "")[:ERROR_CHARS] or None,
    }


class Runtime:
    def __init__(self, database: Database, audit: AuditSink, *, clock: Clock | None = None) -> None:
        self.database = database
        self.audit = audit
        self.clock = clock

    async def processes(self) -> list[dict[str, Any]]:
        now = utc_now(self.clock)
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(ProcessBeacon).order_by(ProcessBeacon.process, ProcessBeacon.started_at)
                )
            ).scalars()
            return [
                {
                    "instance": row.instance,
                    "process": row.process,
                    "version": row.version,
                    "started_at": _iso(row.started_at),
                    "seen_at": _iso(row.seen_at),
                    "alive": now - row.seen_at <= ALIVE,
                    "facts": row.facts,
                }
                for row in rows
            ]

    async def jobs(self) -> dict[str, Any]:
        now = utc_now(self.clock)
        async with self.database.session() as session:
            per_queue = (
                await session.execute(
                    select(
                        Job.queue,
                        func.count().filter(Job.status == "queued"),
                        func.count().filter((Job.status == "queued") & (Job.run_at <= now)),
                        func.min(Job.run_at).filter((Job.status == "queued") & (Job.run_at <= now)),
                        func.count().filter(Job.status == "running"),
                        func.count().filter((Job.status == "queued") & Job.last_error.is_not(None)),
                        func.count().filter(Job.status == "dead"),
                    ).group_by(Job.queue)
                )
            ).all()
            running = (
                await session.execute(
                    select(Job).where(Job.status == "running").order_by(Job.updated_at).limit(100)
                )
            ).scalars()
            failed = (
                await session.execute(
                    select(Job)
                    .where(or_(Job.status == "dead", (Job.status == "queued") & Job.last_error.is_not(None)))
                    .order_by(Job.updated_at.desc())
                    .limit(FAILED_SHOWN)
                )
            ).scalars()
            per_kind = (
                await session.execute(
                    select(
                        Job.kind,
                        func.max(Job.updated_at).filter(Job.status == "succeeded"),
                        func.min(Job.run_at).filter(Job.status == "queued"),
                        func.count().filter(Job.status == "running"),
                        func.count().filter((Job.status == "queued") & Job.last_error.is_not(None)),
                        func.count().filter(Job.status == "dead"),
                    ).group_by(Job.kind)
                )
            ).all()
            queues = [
                {
                    "queue": queue,
                    "queued": queued,
                    "due": due,
                    "oldest_due_seconds": round((now - oldest).total_seconds()) if oldest else 0,
                    "running": run,
                    "retrying": retrying,
                    "dead": dead,
                }
                for queue, queued, due, oldest, run, retrying, dead in per_queue
            ]
            kinds = [
                {
                    "kind": kind,
                    "last_success": _iso(last),
                    "next_run": _iso(upcoming),
                    "running": run,
                    "retrying": retrying,
                    "dead": dead,
                }
                for kind, last, upcoming, run, retrying, dead in per_kind
            ]
            return {
                "queues": sorted(queues, key=lambda q: str(q["queue"])),
                "running": [_job(row) for row in running],
                "failed": [_job(row) for row in failed],
                "kinds": sorted(kinds, key=lambda k: str(k["kind"])),
            }

    async def retry(self, actor: Principal, job_id: UUID) -> bool:
        """A dead job — or one waiting for its next attempt after a failure — queued again now (audited)."""
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(Job, job_id)
            if row is None or not (row.status == "dead" or (row.status == "queued" and row.last_error)):
                return False
            await uow.session.execute(
                update(Job)
                .where(Job.id == job_id)
                .values(
                    status="queued", attempts=0, run_at=now, updated_at=now, locked_by=None, locked_until=None
                )
            )
            await self.audit.record(
                uow.session,
                AuditRecord(
                    action="observability.job_retried",
                    actor=actor,
                    resource=ResourceRef("job", str(job_id)),
                    decision="allow",
                    result="success",
                    context={"kind": row.kind, "was": row.status},
                    sensitive=True,
                ),
            )
        return True


class RuntimePanel:
    """Control Center panel (issue 580): the web and worker processes alive, the jobs waiting past due, the
    oldest wait, the failing and dead jobs — or its own ``unavailable`` state."""

    def __init__(self, runtime: Runtime) -> None:
        self.runtime = runtime

    async def panel(self, principal: Principal) -> PanelResult:
        try:
            processes = await self.runtime.processes()
            jobs = await self.runtime.jobs()
        except Exception:
            return PanelResult("unavailable")
        if not processes:
            return PanelResult("no-data")
        alive = [p for p in processes if p["alive"]]
        queues = jobs["queues"]
        return PanelResult(
            "available",
            {
                "web": sum(1 for p in alive if p["process"] == "serve"),
                "workers": sum(1 for p in alive if p["process"] == "worker"),
                "due": sum(q["due"] for q in queues),
                "oldest_due_seconds": max((q["oldest_due_seconds"] for q in queues), default=0),
                "retrying": sum(q["retrying"] for q in queues),
                "dead": sum(q["dead"] for q in queues),
            },
        )


class RuntimeRequiredActions:
    """Issue 580: no worker telling it runs — nothing in the background happens (syncs, covers, e-mails)."""

    def __init__(self, runtime: Runtime, clock: Clock | None = None) -> None:
        self.runtime = runtime
        self.clock = clock

    async def items(self, principal: Principal) -> list[RequiredAction]:
        processes = await self.runtime.processes()
        workers = [p for p in processes if p["process"] == "worker"]
        if any(p["alive"] for p in workers):
            return []
        seen = [datetime.fromisoformat(p["seen_at"]) for p in workers if p["seen_at"]]
        if not seen and not any(p["process"] == "serve" for p in processes):
            return []  # nothing tells anything yet (a portal just started)
        return [
            RequiredAction(
                id="observability:worker_silent",
                title_key="admin:runtime.workerSilent",
                impact=90,
                criticality=90,
                since=max(seen) if seen else utc_now(self.clock),
                link="/admin/observability/runtime",
            )
        ]
