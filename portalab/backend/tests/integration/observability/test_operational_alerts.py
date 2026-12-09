"""Issue 581 — the administrators told when the portal itself goes wrong: a new error, a job given up on,
the worker gone silent; each kind can be turned off, and at most so many alerts an hour."""

from dataclasses import replace
from datetime import timedelta

from sqlalchemy import update

from portalab.capabilities.observability import SEND_ALERT, Alert
from portalab.core.jobs.models import Job
from portalab.core.jobs.queue import enqueue
from portalab.core.time import FixedClock
from portalab.modules.observability.runtime import Beacon
from tests.observability_fixtures import ObsHarness


class Notifications:
    def __init__(self) -> None:
        self.sent: list[Alert] = []

    async def send_alert(self, alert: Alert) -> None:
        self.sent.append(alert)


async def test_errors_jobs_and_the_worker_are_told(ob: ObsHarness, clock: FixedClock) -> None:
    notifications = Notifications()
    ob.hl.cn.full.identity.capabilities.provide(SEND_ALERT, notifications, instance_ref="test", owner="test")
    module = ob.module

    # a new error recorded by a flush
    module.collector.fresh.append(
        ("portal", {"category": "unhandled_request_error", "message": "boom\n  at x"})
    )
    clock.advance(timedelta(seconds=1))
    async with ob.database.unit_of_work() as uow:  # a job given up on
        dead = await enqueue(uow.session, kind="demo.sync", clock=clock)
    async with ob.database.unit_of_work() as uow:
        await uow.session.execute(
            update(Job)
            .where(Job.id == dead.job_id)
            .values(status="dead", last_error="TimeoutError: no answer", updated_at=clock.now())
        )
    await module.tell_operations()
    [error, job] = notifications.sent
    assert error.facts["kind"] == "error" and error.title == "portal: boom" and error.severity == "critical"
    assert job.facts == {"kind": "job", "label": "demo.sync", "status": "1"} and "TimeoutError" in job.title
    assert module.collector.fresh == []
    await module.tell_operations()  # nothing new: nothing told
    assert len(notifications.sent) == 2

    # the worker: told once when the last one goes silent (the web process' look)
    worker = Beacon(ob.database, "worker", "1", clock=clock)
    await worker.beat()
    await module.tell_operations(web=True)
    clock.advance(timedelta(minutes=5))
    await module.tell_operations(web=True)
    await module.tell_operations(web=True)
    assert [a.facts["kind"] for a in notifications.sent][2:] == ["worker"]

    # turned off, and the hourly limit
    module.config = replace(module.config, alert_new_errors=False)
    module.collector.fresh.append(("media", {"category": "x", "message": "quiet"}))
    await module.tell_operations()
    assert len(notifications.sent) == 3 and module.collector.fresh == []
    module.config = replace(module.config, alert_new_errors=True, alert_max_per_hour=4)
    for n in range(3):
        module.collector.fresh.append(("media", {"category": f"c{n}", "message": "flood"}))
    await module.tell_operations()
    assert len(notifications.sent) == 4  # one more, then held back
