"""Operator console (issues 560 to 564): the portal's state, its background jobs, its upkeep, its members and
sessions, its e-mail and its backups — from the server, for whoever runs commands there (and so holds the
portal already: its database, its key, its files).

Rules every command keeps:

* reading changes nothing; the reads take ``--json`` (scripts, Home Assistant);
* a command that writes acts as the system and is written to the audit log;
* a bulk or destructive one asks to be confirmed (``--yes``, or « yes » typed at the prompt);
* no secret is ever printed, no password is ever taken on the command line;
* nothing generic (no setting, role or SQL from here): the administration does those, checked and audited.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys
from collections.abc import AsyncIterator, Callable, Coroutine, Sequence
from contextlib import asynccontextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from portalab.core.logging import configure_logging
from portalab.core.settings import load_settings

PERIODIC = "periodic sweep; each run is repeatable"
PROBLEMS_SHOWN = 8  # the rest in the monitoring page, or with --json
# a job finished within this: the worker is alive (some run every minute)
WORKER_SILENT = timedelta(minutes=5)


# --- wiring ----------------------------------------------------------------------------------------------
@dataclass
class Console:
    platform: Any
    jobs: Any  # JobRegistry | None
    database: Any
    database_url: str


@asynccontextmanager
async def console(*, jobs: bool = False, services: bool = False) -> AsyncIterator[Console]:
    """The portal wired as the worker wires it (its job handlers with ``jobs``, its services' providers with
    ``services``), its settings read; the database closed afterwards."""
    from portalab.app.composition import import_all_models
    from portalab.app.wiring import wire_platform
    from portalab.capabilities.catalog import new_registry
    from portalab.core.db import Database
    from portalab.core.jobs.registry import JobRegistry

    settings = load_settings()
    import_all_models()
    url = settings.database_url.reveal()
    database = Database.from_url(url)
    registry = JobRegistry() if jobs else None
    try:
        platform = wire_platform(
            database,
            data_dir=settings.data_dir,
            capabilities=new_registry(),
            secret_key=settings.secret_key,
            jobs=registry,
            database_url=url,
        )
        await platform.refresh_config()
        if services:
            await platform.start_services()
        yield Console(platform, registry, database, url)
    finally:
        await database.dispose()


def run(
    command: Callable[[argparse.Namespace], Coroutine[Any, Any, int]],
) -> Callable[[argparse.Namespace], int]:
    """A command: the logs at the deployment's level, a refusal said in one line (exit 3)."""

    def runner(args: argparse.Namespace) -> int:
        from portalab.core.errors import PortalError

        # the console's answer on stdout, alone: the logs go to stderr, warnings and worse (unless DEBUG)
        level = load_settings().log_level
        configure_logging(level if level == "DEBUG" else "WARNING", stream=sys.stderr)
        try:
            return asyncio.run(command(args))
        except (PortalError, ValueError, LookupError, OSError) as exc:
            detail = exc.detail if isinstance(exc, PortalError) else str(exc)
            sys.stderr.write(f"refused: {detail}\n")
            return 3

    return runner


def emit(args: argparse.Namespace, data: Any, lines: Sequence[str]) -> None:
    if getattr(args, "json", False):
        sys.stdout.write(json.dumps(data, default=str, indent=2, ensure_ascii=False) + "\n")
        return
    for line in lines:
        sys.stdout.write(line.rstrip() + "\n")


def confirmed(args: argparse.Namespace, what: str) -> bool:
    """``--yes``, or « yes » typed at a terminal; never by default (a script must say ``--yes``)."""
    if getattr(args, "yes", False):
        return True
    if not sys.stdin.isatty():
        sys.stderr.write(f"{what}: add --yes to confirm.\n")
        return False
    answer = input(f"{what} — type yes to confirm: ")
    if answer.strip().lower() != "yes":
        sys.stderr.write("Nothing done.\n")
        return False
    return True


async def audited(database: Any, action: str, resource: tuple[str, str], context: dict[str, Any]) -> None:
    """What the console did, in the audit log, by the system."""
    from portalab.core.audit_port import AuditRecord
    from portalab.core.authz_port import Principal, ResourceRef
    from portalab.modules.authz.audit.store import DatabaseAuditSink

    await DatabaseAuditSink(database).record(
        None,
        AuditRecord(
            action=action,
            actor=Principal(channel="system"),
            resource=ResourceRef(*resource),
            decision="allow",
            result="success",
            context={**context, "by": "command_line"},
            sensitive=True,
        ),
    )


def when(value: datetime | str | None) -> str:
    """A moment, to the minute (a datetime, or the ISO text a service view carries)."""
    if not value:
        return "—"
    if isinstance(value, str):
        try:
            return datetime.fromisoformat(value).strftime("%Y-%m-%d %H:%M")
        except ValueError:
            return value
    return value.strftime("%Y-%m-%d %H:%M")


def first_line(text: str | None, width: int = 160) -> str:
    """An error's gist: its first line, cut (``--json`` keeps it whole)."""
    line = (text or "").strip().splitlines()[0] if (text or "").strip() else ""
    return line if len(line) <= width else line[: width - 1] + "…"


def _percent(value: float | None) -> str:
    return "—" if value is None else f"{value}%"


def system() -> Any:
    from portalab.core.authz_port import Principal

    return Principal(channel="system")


# --- 560: the portal's state, its services -----------------------------------------------------------------
async def worker_facts(database: Any) -> dict[str, Any]:
    """Whether the worker is picking jobs up: the last one it finished, the oldest one waiting past due."""
    from sqlalchemy import func, select

    from portalab.core.jobs.models import Job
    from portalab.core.time import utc_now

    now = utc_now()
    async with database.session() as session:
        finished = await session.scalar(
            select(func.max(Job.updated_at)).where(Job.status.in_(("succeeded", "dead")))
        )
        oldest = await session.scalar(
            select(func.min(Job.run_at)).where(Job.status == "queued", Job.run_at <= now)
        )
        dead = int(
            await session.scalar(select(func.count()).select_from(Job).where(Job.status == "dead")) or 0
        )
    waiting = round((now - oldest).total_seconds() / 60, 1) if oldest else 0.0
    alive = finished is not None and now - finished <= WORKER_SILENT
    return {"alive": alive, "last_finished_at": finished, "oldest_due_minutes": waiting, "dead_jobs": dead}


async def cmd_status(args: argparse.Namespace) -> int:
    from portalab import __version__
    from portalab.app.migrations import expected_heads, is_up_to_date
    from portalab.modules.administration.system_info import build

    async with console() as c:
        p = c.platform
        async with c.database.engine.connect() as conn:
            database = str((await conn.exec_driver_sql("SHOW server_version")).scalar())
        migrated = await is_up_to_date(c.database, expected_heads(c.database_url))
        worker = await worker_facts(c.database)
        portal = await p.observability.overview.portal_status()
        problems = await p.observability.overview.problems(full_context=False, limit=20)
        services = await p.connectors.manager.list()
    down = [s for s in services if s.state in ("error", "unavailable")]
    data = {
        "portalab": __version__,
        "build": build(),
        "database": f"PostgreSQL {database}",
        "migrations_up_to_date": migrated,
        "worker": worker,
        "portal": portal,
        "problems": [{"title": x.get("title"), "since": x.get("since")} for x in problems],
        "services": {"total": len(services), "down": [s.name for s in down]},
    }
    lines = [
        f"Portalab {__version__}  ·  PostgreSQL {database}",
        f"Migrations   {'up to date' if migrated else 'PENDING — run `portalab migrate`'}",
        "Worker       "
        + (
            f"alive (last job {when(worker['last_finished_at'])})"
            if worker["alive"]
            else f"NOT picking jobs up (last job {when(worker['last_finished_at'])}, "
            f"oldest waiting {worker['oldest_due_minutes']} min)"
        ),
        f"Portal       {portal.get('status', 'unknown')}",
        f"Services     {len(services)} connected, {len(down)} down"
        + (f": {', '.join(s.name for s in down)}" if down else ""),
        f"Dead jobs    {worker['dead_jobs']}"
        + ("  (see `portalab jobs failed`)" if worker["dead_jobs"] else ""),
    ]
    if problems:
        shown = problems[:PROBLEMS_SHOWN]
        lines.append(f"Problems ({len(problems)}{'+' if len(problems) >= 20 else ''}):")
        lines += [f"  - {x.get('title')} (since {when(x.get('since'))})" for x in shown]
        if len(problems) > len(shown):
            lines.append("  … the others in Administration > Monitoring, or with --json")
    emit(args, data, lines)
    return 0 if migrated and worker["alive"] else 1


async def find_service(platform: Any, ref: str) -> Any:
    """A service by its id, its name or its connector's key (when only one service uses it)."""
    services = await platform.connectors.manager.list()
    wanted = ref.strip().casefold()
    exact = [s for s in services if str(s.id) == wanted or s.name.casefold() == wanted]
    if len(exact) == 1:
        return exact[0]
    by_kind = [s for s in services if s.connector_key.casefold() == wanted]
    if len(by_kind) == 1:
        return by_kind[0]
    names = ", ".join(sorted(s.name for s in (exact or by_kind or services)))
    raise LookupError(f"no single service named {ref!r} (services: {names or 'none'})")


async def cmd_services_list(args: argparse.Namespace) -> int:
    async with console() as c:
        services = await c.platform.connectors.manager.list()
        health = {view.service_id: view for view in await c.platform.health.reader.all()}
    rows = []
    for s in services:
        h = health.get(str(s.id))
        rows.append(
            {
                "id": str(s.id),
                "name": s.name,
                "connector": s.connector_key,
                "state": s.display_state,
                "reason": s.state_reason,
                "health": h.state if h else None,
                "availability_24h": round(h.availability * 100, 1)
                if h and h.availability is not None
                else None,
                "last_sync": s.sync.get("last_success_at"),
                "sync_status": s.sync.get("status"),
            }
        )
    lines = [
        f"{r['name']:<24} {r['connector']:<12} {r['state']:<12} "
        f"health {r['health'] or '—':<9} 24h {_percent(r['availability_24h']):<7}"
        f" last sync {when(r['last_sync'])}"
        for r in rows
    ] or ["No service connected."]
    emit(args, rows, lines)
    return 0


async def cmd_services_test(args: argparse.Namespace) -> int:
    from portalab.modules.connectors.services.tester import as_dict

    async with console() as c:
        service = await find_service(c.platform, args.service)
        result = await c.platform.connectors.tester.test_service(service.id)
    data = {"service": service.name, **as_dict(result)}
    lines = [
        f"{service.name}: {'OK' if result.ok else 'FAILED'}",
        f"  reachable {result.reachable} · authenticated {result.authenticated}"
        f" · compatible {result.compatible}",
    ] + ([f"  {result.detail}"] if result.detail else [])
    emit(args, data, lines)
    return 0 if result.ok else 1


# --- 561: background jobs ----------------------------------------------------------------------------------
async def cmd_jobs_list(args: argparse.Namespace) -> int:
    from sqlalchemy import func, select

    from portalab.core.jobs.models import Job

    async with console(jobs=True) as c:
        registry = c.jobs
        async with c.database.session() as session:
            last = dict(
                (
                    await session.execute(
                        select(Job.kind, func.max(Job.updated_at))
                        .where(Job.status == "succeeded")
                        .group_by(Job.kind)
                    )
                ).all()
            )
            upcoming = dict(
                (
                    await session.execute(
                        select(Job.kind, func.min(Job.run_at))
                        .where(Job.status == "queued")
                        .group_by(Job.kind)
                    )
                ).all()
            )
            dead = dict(
                (
                    await session.execute(
                        select(Job.kind, func.count()).where(Job.status == "dead").group_by(Job.kind)
                    )
                ).all()
            )
            retrying = dict(
                (
                    await session.execute(
                        select(Job.kind, func.count())
                        .where(Job.status == "queued", Job.last_error.is_not(None))
                        .group_by(Job.kind)
                    )
                ).all()
            )
    rows = []
    for kind in registry.kinds():
        handler = registry.get(kind)
        rows.append(
            {
                "kind": kind,
                "periodic": handler.idempotency == PERIODIC,
                "owner": handler.owner,
                "last_success": last.get(kind),
                "next_run": upcoming.get(kind),
                "retrying": retrying.get(kind, 0),
                "dead": dead.get(kind, 0),
            }
        )
    if args.problems:
        rows = [r for r in rows if r["dead"] or r["retrying"]]
    lines = [
        f"{r['kind']:<34} {'periodic' if r['periodic'] else 'on demand':<10} "
        f"last {when(r['last_success']):<16} "
        f"next {when(r['next_run']):<16}"
        + (f" retrying {r['retrying']}" if r["retrying"] else "")
        + (f" DEAD {r['dead']}" if r["dead"] else "")
        for r in rows
    ] or ["No job kind matches."]
    emit(args, rows, lines)
    return 0


async def cmd_jobs_failed(args: argparse.Namespace) -> int:
    from sqlalchemy import or_, select

    from portalab.core.jobs.models import Job

    async with console() as c, c.database.session() as session:
        jobs = (
            (
                await session.execute(
                    select(Job)
                    .where(or_(Job.status == "dead", (Job.status == "queued") & Job.last_error.is_not(None)))
                    .order_by(Job.updated_at.desc())
                    .limit(args.limit)
                )
            )
            .scalars()
            .all()
        )
    rows = [
        {
            "id": str(j.id),
            "kind": j.kind,
            "status": j.status,
            "attempts": f"{j.attempts}/{j.max_attempts}",
            "updated_at": j.updated_at,
            "error": j.last_error,
        }
        for j in jobs
    ]
    lines = [
        f"{r['id']}  {r['kind']:<30} {r['status']:<7} {r['attempts']:<6} {when(r['updated_at'])}"
        f"\n    {first_line(r['error'])}"
        for r in rows
    ] or ["No failed job."]
    emit(args, rows, lines)
    return 0


async def cmd_jobs_retry(args: argparse.Namespace) -> int:
    from sqlalchemy import update

    from portalab.core.jobs.models import Job
    from portalab.core.time import utc_now

    if not args.ids and not args.all_dead:
        raise ValueError("name the jobs to retry (their ids) or say --all-dead")
    ids = [UUID(value) for value in args.ids]
    async with console() as c:
        if args.all_dead and not confirmed(args, "Retry every dead job"):
            return 1
        now = utc_now()
        statement = update(Job).where(Job.status == "dead")
        if ids:
            statement = statement.where(Job.id.in_(ids))
        async with c.database.unit_of_work() as uow:
            result = await uow.session.execute(
                statement.values(status="queued", attempts=0, run_at=now, updated_at=now, locked_by=None)
            )
            count = int(getattr(result, "rowcount", 0) or 0)
        await audited(c.database, "operator.jobs_retried", ("job", "dead"), {"count": count, "ids": args.ids})
    sys.stdout.write(f"{count} job(s) queued again.\n")
    return 0


async def cmd_jobs_run(args: argparse.Namespace) -> int:
    from sqlalchemy import select

    from portalab.core.ids import new_id
    from portalab.core.jobs.models import Job
    from portalab.core.jobs.queue import DEFAULT_QUEUE, enqueue

    async with console(jobs=True) as c:
        handler = c.jobs.get(args.kind)
        if handler is None:
            raise LookupError(f"no job kind {args.kind!r} (see `portalab jobs list`)")
        if handler.idempotency != PERIODIC:
            raise ValueError(
                f"{args.kind} runs on demand with its own data: only periodic jobs run from here"
            )
        async with c.database.unit_of_work() as uow:
            queue = await uow.session.scalar(
                select(Job.queue).where(Job.kind == args.kind).order_by(Job.created_at.desc()).limit(1)
            )
            result = await enqueue(
                uow.session,
                kind=args.kind,
                queue=queue or DEFAULT_QUEUE,
                dedup_key=f"{args.kind}:manual:{new_id()}",
                max_attempts=1,
            )
        await audited(c.database, "operator.job_run", ("job", args.kind), {"job_id": str(result.job_id)})
        facts = await worker_facts(c.database)
    hint = "" if facts["alive"] else " The worker does not seem to be running."
    sys.stdout.write(f"{args.kind} queued ({result.job_id}); the worker runs it shortly.{hint}\n")
    return 0


# --- 562: upkeep -----------------------------------------------------------------------------------------
async def cmd_services_sync(args: argparse.Namespace) -> int:
    from portalab.modules.connectors.models import SyncState

    async with console() as c:
        p = c.platform
        service = await find_service(p, args.service)
        if service.state not in ("enabled", "error", "unavailable"):
            raise ValueError(f"{service.name} is {service.state}: only an enabled service is synchronized")
        async with c.database.unit_of_work() as uow:
            state = await uow.session.get(SyncState, service.id)
            if state is not None and state.status == "running":
                raise ValueError(f"a synchronization of {service.name} is already running")
            result = await p.connectors.scheduler.enqueue(uow.session, service.id, kind="manual")
        await audited(
            c.database, "operator.service_sync", ("service", str(service.id)), {"name": service.name}
        )
    sys.stdout.write(f"{service.name}: synchronization queued ({result.job_id}).\n")
    return 0


async def cmd_search_reindex(args: argparse.Namespace) -> int:
    async with console() as c:
        kinds = await c.platform.search.reindex(system(), args.kind or None)
    sys.stdout.write(f"Reindexing queued: {', '.join(kinds) or 'nothing to index'}.\n")
    return 0


async def cmd_images_retry(args: argparse.Namespace) -> int:
    async with console() as c:
        count = await c.platform.media.images.backfill(limit=args.limit)
        await audited(c.database, "operator.images_retried", ("media_images", "failed"), {"count": count})
    sys.stdout.write(f"{count} image(s) queued again.\n")
    return 0


async def cmd_gamification_recompute(args: argparse.Namespace) -> int:
    async with console() as c:
        g = c.platform.gamification
        levels = await g.levels.recompute()
        boards = await g.leaderboards.refresh(force=True)
        await audited(
            c.database, "operator.gamification_recomputed", ("gamification", "levels"),
            {"levels_changed": levels, "boards": boards},
        )  # fmt: skip
    sys.stdout.write(f"Levels recomputed ({levels} changed); {boards} leaderboard(s) refreshed.\n")
    return 0


async def cmd_retention_run(args: argparse.Namespace) -> int:
    async with console() as c:
        if not confirmed(args, "Delete now every row past its retention period"):
            return 1
        outcomes = await c.platform.privacy.retention.run()
        removed = sum(o.rows for o in outcomes)
        await audited(c.database, "operator.retention_run", ("retention", "all"), {"rows": removed})
    data = [{"target": o.target, "status": o.status, "rows": o.rows, "cutoff": o.cutoff} for o in outcomes]
    emit(
        args,
        data,
        [f"{o.target:<40} {o.status:<10} {o.rows} row(s)" for o in outcomes if o.rows or o.status != "ok"]
        + [f"{removed} row(s) deleted."],
    )
    return 0


# --- 563: members and sessions ----------------------------------------------------------------------------
async def find_user(platform: Any, login: str) -> Any:
    from sqlalchemy import select

    from portalab.modules.identity.models import User

    async with platform.identity.ctx.database.session() as session:
        user = await session.scalar(select(User).where(User.login == login.strip().casefold()))
    if user is None:
        raise LookupError(f"no member with the login {login!r}")
    return user


async def cmd_users_list(args: argparse.Namespace) -> int:
    async with console() as c:
        rows, cursor = [], None
        while True:
            page = await c.platform.identity.admin.list_users(
                limit=200, cursor=cursor, state=args.state, query=args.search
            )
            rows += page.items
            cursor = page.next_cursor
            if not cursor or len(rows) >= args.limit:
                break
    rows = rows[: args.limit]
    data = [
        {
            "login": u.login,
            "name": u.display_name,
            "state": u.state,
            "created_at": u.created_at,
            "last_sign_in_at": u.last_sign_in_at,
        }
        for u in rows
    ]
    lines = [
        f"{u.login or '—':<24} {u.display_name or '':<24} {u.state:<10} "
        f"last sign-in {when(u.last_sign_in_at)}"
        for u in rows
    ] or ["No member matches."]
    emit(args, data, lines)
    return 0


async def cmd_users_suspend(args: argparse.Namespace) -> int:
    async with console() as c:
        user = await find_user(c.platform, args.login)
        if not confirmed(args, f"Suspend {user.login_display or user.login} (every session signed out)"):
            return 1
        await c.platform.identity.admin.suspend(system(), user.id, args.reason)
    sys.stdout.write(f"{user.login_display or user.login} suspended.\n")
    return 0


async def cmd_users_reactivate(args: argparse.Namespace) -> int:
    async with console() as c:
        user = await find_user(c.platform, args.login)
        await c.platform.identity.admin.reactivate(system(), user.id, args.reason)
    sys.stdout.write(f"{user.login_display or user.login} reactivated.\n")
    return 0


async def cmd_sessions_list(args: argparse.Namespace) -> int:
    from sqlalchemy import select

    from portalab.core.time import utc_now
    from portalab.modules.identity.models import UserSession

    async with console() as c:
        user = await find_user(c.platform, args.login)
        async with c.database.session() as session:
            sessions = (
                (
                    await session.execute(
                        select(UserSession)
                        .where(
                            UserSession.user_id == user.id,
                            UserSession.revoked_at.is_(None),
                            UserSession.expires_at > utc_now(),
                        )
                        .order_by(UserSession.last_seen_at.desc())
                    )
                )
                .scalars()
                .all()
            )
    data = [
        {
            "id": str(s.id),
            "created_at": s.created_at,
            "last_seen_at": s.last_seen_at,
            "expires_at": s.expires_at,
            "device": s.user_agent_summary,
            "network": s.ip_prefix,
        }
        for s in sessions
    ]
    lines = [
        f"{when(s.last_seen_at)}  {s.user_agent_summary or '—':<32} {s.ip_prefix or '—':<18} "
        f"since {when(s.created_at)}"
        for s in sessions
    ] or [f"{user.login_display or user.login} has no open session."]
    emit(args, data, lines)
    return 0


async def cmd_sessions_revoke(args: argparse.Namespace) -> int:
    from sqlalchemy import update

    from portalab.core.time import utc_now
    from portalab.modules.identity.models import UserSession

    if bool(args.login) == bool(args.all):
        raise ValueError("name a member's login, or say --all")
    async with console() as c:
        now = utc_now()
        if args.all:
            if not confirmed(args, "Sign every member out (every open session)"):
                return 1
            async with c.database.unit_of_work() as uow:
                result = await uow.session.execute(
                    update(UserSession)
                    .where(UserSession.revoked_at.is_(None))
                    .values(revoked_at=now, revoke_reason="admin")
                )
                count = int(getattr(result, "rowcount", 0) or 0)
            target = ("session", "all")
        else:
            user = await find_user(c.platform, args.login)
            async with c.database.unit_of_work() as uow:
                count = await c.platform.identity.sessions.revoke_all(uow.session, user.id, now, "admin")
            target = ("user", str(user.id))
        await audited(c.database, "operator.sessions_revoked", target, {"count": count})
    sys.stdout.write(f"{count} session(s) signed out.\n")
    return 0


async def cmd_admin_show(args: argparse.Namespace) -> int:
    from portalab.modules.identity.models import User

    async with console() as c:
        identity = c.platform.identity
        async with c.database.session() as session:
            admin = await identity.ctx.admin_authority().current_admin(session)
            user = await session.get(User, admin) if admin else None
        if user is None:
            raise LookupError("this portal has no Admin yet: create one with `portalab admin bootstrap`")
        mfa = await identity.mfa.enabled(user.id)
    data = {
        "login": user.login_display or user.login,
        "name": user.display_name,
        "email": user.email,
        "state": user.state,
        "two_step_verification": mfa,
        "last_sign_in_at": user.last_sign_in_at,
    }
    emit(
        args,
        data,
        [
            f"Login        {data['login']}",
            f"Name         {data['name'] or '—'}",
            f"E-mail       {data['email'] or '—'}",
            f"Two-step     {'on' if mfa else 'off'}",
            f"Last sign-in {when(user.last_sign_in_at)}",
        ],
    )
    return 0


async def cmd_admin_mfa_off(args: argparse.Namespace) -> int:
    async with console() as c:
        if not confirmed(args, "Turn the Admin's two-step verification off"):
            return 1
        lifted = await c.platform.identity.mfa.lift_admin(args.login)
    sys.stdout.write(
        "Two-step verification turned off: the Admin signs in with their password alone.\n"
        if lifted
        else "The Admin had no two-step verification: nothing changed.\n"
    )
    return 0


# --- 564: e-mail, backups ---------------------------------------------------------------------------------
async def cmd_email_test(args: argparse.Namespace) -> int:
    from portalab.capabilities.notifications import EmailMessage

    async with console() as c:
        await c.platform.notifications.email.transport.send(
            EmailMessage(
                to=args.address,
                subject="Portalab — test e-mail",
                text="This e-mail was sent from the server's console (portalab email test): the portal's "
                "e-mail settings work.",
            )
        )
        await audited(c.database, "operator.email_test", ("email", "smtp"), {})
    sys.stdout.write(f"Test e-mail handed to the mail server for {args.address}.\n")
    return 0


async def cmd_archive_list(args: argparse.Namespace) -> int:
    async with console() as c:
        archives = c.platform.administration.backups.archives()
    lines = [f"{a['name']:<48} {a['bytes'] / 1_048_576:>9.1f} MiB  {a['modified_at']}" for a in archives] or [
        "No backup."
    ]
    emit(args, archives, lines)
    return 0


async def cmd_archive_prune(args: argparse.Namespace) -> int:
    if args.keep < 1:
        raise ValueError("--keep must be at least 1: the newest backup always stays")
    async with console() as c:
        backups = c.platform.administration.backups
        archives = sorted(backups.archives(), key=lambda a: str(a["modified_at"]), reverse=True)
        old = archives[args.keep :]
        if not old:
            sys.stdout.write(f"{len(archives)} backup(s): nothing beyond the {args.keep} newest.\n")
            return 0
        for archive in old:
            sys.stdout.write(f"  {archive['name']}\n")
        if not confirmed(args, f"Delete these {len(old)} backup(s)"):
            return 1
        for archive in old:
            await backups.delete(system(), archive["name"])
    sys.stdout.write(f"{len(old)} backup(s) deleted, {args.keep} kept.\n")
    return 0


# --- the parsers -------------------------------------------------------------------------------------------
def _json(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--json", action="store_true", help="the result as JSON")


def _yes(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--yes", action="store_true", help="confirm without being asked")


def add_parsers(sub: Any, admin: Any, archive: Any) -> None:
    """The console's commands, beside ``portalab``'s own (``admin`` and ``archive`` gain theirs)."""
    status = sub.add_parser("status", help="how the portal stands: version, migrations, worker, problems")
    _json(status)
    status.set_defaults(func=run(cmd_status))

    services = sub.add_parser("services", help="the connected services").add_subparsers(
        dest="services_command", required=True
    )
    listed = services.add_parser("list", help="each service: state, health, last synchronization")
    _json(listed)
    listed.set_defaults(func=run(cmd_services_list))
    for name, func, help_text in (
        ("test", cmd_services_test, "test a service's connection (nothing stored)"),
        ("sync", cmd_services_sync, "synchronize a service now"),
    ):
        command = services.add_parser(name, help=help_text)
        command.add_argument("service", help="its name, id or connector (plex, radarr…)")
        if name == "test":
            _json(command)
        command.set_defaults(func=run(func))

    jobs = sub.add_parser("jobs", help="the background jobs").add_subparsers(
        dest="jobs_command", required=True
    )
    jobs_list = jobs.add_parser("list", help="each kind of job: last run, next run, failures")
    jobs_list.add_argument("--problems", action="store_true", help="only the kinds with failures")
    _json(jobs_list)
    jobs_list.set_defaults(func=run(cmd_jobs_list))
    failed = jobs.add_parser("failed", help="the jobs that failed, with their error")
    failed.add_argument("--limit", type=int, default=30)
    _json(failed)
    failed.set_defaults(func=run(cmd_jobs_failed))
    retry = jobs.add_parser("retry", help="queue dead jobs again")
    retry.add_argument("ids", nargs="*", help="the jobs' ids (see `jobs failed`)")
    retry.add_argument("--all-dead", action="store_true", help="every dead job")
    _yes(retry)
    retry.set_defaults(func=run(cmd_jobs_retry))
    run_now = jobs.add_parser("run", help="run a periodic job now")
    run_now.add_argument("kind", help="its kind (see `jobs list`)")
    run_now.set_defaults(func=run(cmd_jobs_run))

    search = sub.add_parser("search", help="the search index").add_subparsers(
        dest="search_command", required=True
    )
    reindex = search.add_parser("reindex", help="rebuild the search index")
    reindex.add_argument("--kind", action="append", help="only this kind of content (repeatable)")
    reindex.set_defaults(func=run(cmd_search_reindex))

    images = sub.add_parser("images", help="the media's pictures").add_subparsers(
        dest="images_command", required=True
    )
    images_retry = images.add_parser("retry", help="fetch again the covers that failed")
    images_retry.add_argument("--limit", type=int, default=300)
    images_retry.set_defaults(func=run(cmd_images_retry))

    gamification = sub.add_parser("gamification", help="levels and leaderboards").add_subparsers(
        dest="gamification_command", required=True
    )
    gamification.add_parser(
        "recompute", help="recompute the levels and refresh the leaderboards"
    ).set_defaults(func=run(cmd_gamification_recompute))

    retention = sub.add_parser("retention", help="the retention periods").add_subparsers(
        dest="retention_command", required=True
    )
    retention_run = retention.add_parser("run", help="delete now what is past its retention period")
    _yes(retention_run)
    _json(retention_run)
    retention_run.set_defaults(func=run(cmd_retention_run))

    users = sub.add_parser("users", help="the members").add_subparsers(dest="users_command", required=True)
    users_list = users.add_parser("list", help="the members, their state and last sign-in")
    users_list.add_argument("--search", default=None, help="a login or a name")
    users_list.add_argument("--state", default=None, help="active, suspended, pending…")
    users_list.add_argument("--limit", type=int, default=500)
    _json(users_list)
    users_list.set_defaults(func=run(cmd_users_list))
    suspend = users.add_parser("suspend", help="suspend a member (never the Admin)")
    suspend.add_argument("login")
    suspend.add_argument("--reason", default="suspended from the server's console")
    _yes(suspend)
    suspend.set_defaults(func=run(cmd_users_suspend))
    reactivate = users.add_parser("reactivate", help="reactivate a suspended member")
    reactivate.add_argument("login")
    reactivate.add_argument("--reason", default="reactivated from the server's console")
    reactivate.set_defaults(func=run(cmd_users_reactivate))

    sessions = sub.add_parser("sessions", help="the members' open sessions").add_subparsers(
        dest="sessions_command", required=True
    )
    sessions_list = sessions.add_parser("list", help="a member's open sessions")
    sessions_list.add_argument("login")
    _json(sessions_list)
    sessions_list.set_defaults(func=run(cmd_sessions_list))
    revoke = sessions.add_parser("revoke", help="sign a member, or everybody, out")
    revoke.add_argument("login", nargs="?", default=None)
    revoke.add_argument("--all", action="store_true", help="every member")
    _yes(revoke)
    revoke.set_defaults(func=run(cmd_sessions_revoke))

    show = admin.add_parser("show", help="who the Admin is: login, e-mail, two-step verification")
    _json(show)
    show.set_defaults(func=run(cmd_admin_show))
    mfa_off = admin.add_parser("mfa-off", help="turn the Admin's two-step verification off (phone lost)")
    mfa_off.add_argument("--login", required=True, help="the Admin's login")
    _yes(mfa_off)
    mfa_off.set_defaults(func=run(cmd_admin_mfa_off))

    email = sub.add_parser("email", help="the portal's e-mail").add_subparsers(
        dest="email_command", required=True
    )
    email_test = email.add_parser("test", help="send a test e-mail with the current settings")
    email_test.add_argument("address")
    email_test.set_defaults(func=run(cmd_email_test))

    archive_list = archive.add_parser("list", help="the backups in the server's folder")
    _json(archive_list)
    archive_list.set_defaults(func=run(cmd_archive_list))
    prune = archive.add_parser("prune", help="delete the oldest backups, keeping the newest ones")
    prune.add_argument("--keep", type=int, required=True, help="how many of the newest to keep")
    _yes(prune)
    prune.set_defaults(func=run(cmd_archive_prune))
