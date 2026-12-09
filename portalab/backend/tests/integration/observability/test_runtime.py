"""Issue 580 — how the portal runs: each process telling how it does (alive while seen lately), the job
queues read from the jobs (waiting, running on which worker, retrying, dead with their error), a failed job
queued again (audited), the Control Center panel and the required action when no worker answers."""

from datetime import timedelta

import httpx
from fastapi import FastAPI
from sqlalchemy import text, update

from portalab.core.authz_port import Principal
from portalab.core.jobs.models import Job
from portalab.core.jobs.queue import BULK_QUEUE, enqueue
from portalab.core.time import FixedClock
from portalab.modules.observability.models import ProcessBeacon
from portalab.modules.observability.runtime import Beacon, RuntimePanel, RuntimeRequiredActions
from tests.connectors_fixtures import admin_client
from tests.observability_fixtures import ObsHarness


async def test_processes_queues_and_a_failed_job_queued_again(
    app: FastAPI, client: httpx.AsyncClient, ob: ObsHarness, clock: FixedClock
) -> None:
    web = Beacon(ob.database, "serve", "1.2.3", clock=clock)
    await web.beat(lag_ms=4.26)
    async with ob.database.unit_of_work() as uow:  # a worker that stopped telling an hour ago
        uow.session.add(
            ProcessBeacon(
                instance="old-host:7",
                process="worker",
                version="1.2.2",
                started_at=clock.now() - timedelta(hours=2),
                seen_at=clock.now() - timedelta(hours=1),
                facts={},
            )
        )
    actions = RuntimeRequiredActions(ob.module.runtime, clock)
    [silent] = await actions.items(Principal(channel="system"))
    assert silent.id == "observability:worker_silent" and silent.link == "/admin/observability/runtime"

    async with ob.database.unit_of_work() as uow:
        waiting = await enqueue(uow.session, kind="demo.wait", queue=BULK_QUEUE, clock=clock)
        broken = await enqueue(uow.session, kind="demo.broken", clock=clock)
    async with ob.database.unit_of_work() as uow:
        await uow.session.execute(
            update(Job)
            .where(Job.id == broken.job_id)
            .values(status="dead", attempts=5, last_error="RuntimeError: the service said no")
        )

    await admin_client(app, client, ob.hl.cn)
    body = (await client.get("/api/v1/admin/observability/runtime")).json()
    processes = {p["instance"]: p for p in body["processes"]}
    mine = processes[web.instance]
    assert mine["alive"] and mine["process"] == "serve" and mine["version"] == "1.2.3"
    assert mine["facts"]["loop_lag_ms"] == 4.3 and mine["facts"]["threads"] >= 1
    assert mine["facts"]["rss_bytes"] > 0 and "pool" in mine["facts"]
    assert processes["old-host:7"]["alive"] is False
    queues = {q["queue"]: q for q in body["jobs"]["queues"]}
    assert queues["bulk"]["queued"] == 1 and queues["default"]["dead"] == 1
    [failed] = body["jobs"]["failed"]
    assert failed["id"] == str(broken.job_id) and failed["error"] == "RuntimeError: the service said no"
    assert {k["kind"] for k in body["jobs"]["kinds"]} >= {"demo.wait", "demo.broken"}
    assert waiting.job_id

    panel = await RuntimePanel(ob.module.runtime).panel(Principal(channel="system"))
    assert panel.state == "available" and panel.data["web"] == 1 and panel.data["workers"] == 0
    assert panel.data["dead"] == 1

    assert (await client.post(f"/api/v1/admin/observability/jobs/{waiting.job_id}/retry")).status_code == 404
    retried = await client.post(f"/api/v1/admin/observability/jobs/{broken.job_id}/retry")
    assert retried.status_code == 200 and retried.json() == {"queued": True}
    async with ob.database.session() as session:
        row = await session.get(Job, broken.job_id)
        assert row is not None and (row.status, row.attempts) == ("queued", 0)
        audited = await session.scalar(
            text("SELECT count(*) FROM audit.audit_entries WHERE action = 'observability.job_retried'")
        )
    assert audited == 1

    worker = Beacon(ob.database, "worker", "1.2.3", queues=("default",), clock=clock)
    worker.instance = "worker-host:9"
    await worker.beat()
    assert await actions.items(Principal(channel="system")) == []  # a worker answers again
    # an error not seen for 30 days resolves on its own; a job given up on weeks ago no longer degrades jobs
    async with ob.database.unit_of_work() as uow:
        await uow.session.execute(
            text(
                "INSERT INTO obs.errors (id, fingerprint, component, category, error_type, level, message, "
                "context, count, first_seen_at, last_seen_at, state) VALUES (gen_random_uuid(), 'old', "
                "'portal', 'unhandled_request_error', 'X', 'error', 'fixed long ago', '{}', 1, :at, :at, "
                "'open')"
            ),
            {"at": clock.now() - timedelta(days=40)},
        )
        await uow.session.execute(
            update(Job)
            .where(Job.id == broken.job_id)
            .values(status="dead", updated_at=clock.now() - timedelta(days=9))
        )
    assert await ob.module.errors.close_stale() == 1
    [jobs] = [c for c in await ob.registry.components() if c.name == "jobs"]
    result = await jobs.functional_checks[0].evaluate()
    assert result.facts["dead"] == 0
    await worker.forget()  # stopping cleanly, it takes itself off the list
    async with ob.database.session() as session:
        assert await session.get(ProcessBeacon, "worker-host:9") is None
