"""Issues 560 to 564 — the operator console, run as the operator runs it (``portalab <command>``) on a
migrated database: reads change nothing and speak JSON on demand, writes are confirmed and audited, the
Admin is never suspended and only the Admin's own login lifts the Admin's second factor."""

import asyncio
import json
import os
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from sqlalchemy import func, select

from portalab.app.cli import main
from portalab.app.ops_cli import console
from portalab.core.ids import new_id
from portalab.core.jobs.models import Job
from portalab.modules.identity.models import TotpFactor, User, UserSession
from tests.integration.identity.helpers import PASSWORD, create_user

pytestmark = pytest.mark.integration


@pytest.fixture
def operator(migrated_db_url: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """The deployment's settings, as the container gives them to ``portalab``."""
    key = tmp_path / "secret_key"
    key.write_text("operator-console-test-key-" + "x" * 40)  # test fixture value, not a real key
    data = tmp_path / "data"
    (data / "backups").mkdir(parents=True)
    for name, value in {
        "DATABASE_URL": migrated_db_url,
        "SECRET_KEY_FILE": str(key),
        "DATA_DIR": str(data),
        "LOG_LEVEL": "WARNING",
    }.items():
        monkeypatch.setenv(name, value)
    password = tmp_path / "password"
    password.write_text(PASSWORD)
    return password


async def portalab(*argv: str) -> int:
    """``portalab <argv>`` in a thread of its own (the command runs its own event loop)."""
    return await asyncio.to_thread(main, list(argv))


async def seeded(password: Path) -> dict[str, Any]:
    assert await portalab("admin", "bootstrap", "--login", "boss", "--password-file", str(password)) == 0
    async with console() as c:
        bob = await create_user(c.platform.identity, "bob")
        async with c.database.unit_of_work() as uow:
            now = datetime.now(UTC)
            uow.session.add(
                UserSession(
                    token_hash="t" * 64,
                    user_id=bob,
                    created_at=now,
                    last_seen_at=now,
                    expires_at=now + timedelta(days=1),
                    user_agent_summary="Firefox on Linux",
                )
            )
            uow.session.add(
                Job(
                    id=new_id(),
                    queue="default",
                    kind="search.index",
                    payload={},
                    status="dead",
                    run_at=now,
                    attempts=5,
                    max_attempts=5,
                    last_error="boom",
                    created_at=now - timedelta(hours=1),
                    updated_at=now - timedelta(hours=1),  # long ago: no worker seen since
                )
            )
    return {"bob": bob}


def output(capsys: pytest.CaptureFixture[str]) -> str:
    return capsys.readouterr().out


async def test_reads_say_how_the_portal_stands(operator: Path, capsys: pytest.CaptureFixture[str]) -> None:
    await seeded(operator)
    output(capsys)

    assert await portalab("status", "--json") == 1  # no worker in a test: said, and the exit code tells it
    status = json.loads(output(capsys))
    assert status["migrations_up_to_date"] is True
    assert status["worker"]["alive"] is False and status["worker"]["dead_jobs"] == 1

    assert await portalab("admin", "show", "--json") == 0
    admin = json.loads(output(capsys))
    assert admin["login"] == "boss" and admin["two_step_verification"] is False

    assert await portalab("users", "list", "--json") == 0
    assert {u["login"] for u in json.loads(output(capsys))} >= {"boss", "bob"}

    assert await portalab("jobs", "list", "--json") == 0
    kinds = {row["kind"]: row for row in json.loads(output(capsys))}
    assert kinds["gamification.leaderboards"]["periodic"] is True
    assert kinds["search.index"]["dead"] == 1

    assert await portalab("jobs", "failed", "--json") == 0
    (failed,) = json.loads(output(capsys))
    assert failed["kind"] == "search.index" and failed["error"] == "boom"

    assert await portalab("sessions", "list", "bob", "--json") == 0
    (session,) = json.loads(output(capsys))
    assert session["device"] == "Firefox on Linux"
    assert "token" not in json.dumps(session)  # never a secret

    assert await portalab("services", "list", "--json") == 0
    assert json.loads(output(capsys)) == []
    assert await portalab("services", "test", "plex") == 3  # no such service: refused, in one line


async def test_jobs_are_retried_and_run_now(operator: Path, capsys: pytest.CaptureFixture[str]) -> None:
    await seeded(operator)
    assert await portalab("jobs", "retry", "--all-dead") == 1  # not confirmed: nothing done
    assert await portalab("jobs", "retry", "--all-dead", "--yes") == 0
    assert await portalab("jobs", "run", "gamification.leaderboards") == 0
    assert await portalab("jobs", "run", "search.index") == 3  # on demand, with its own data: refused
    assert await portalab("jobs", "run", "no.such.job") == 3
    async with console() as c, c.database.session() as session:
        dead = await session.scalar(select(func.count()).select_from(Job).where(Job.status == "dead"))
        queued = set((await session.execute(select(Job.kind).where(Job.status == "queued"))).scalars())
    assert dead == 0
    assert {"search.index", "gamification.leaderboards"} <= queued


async def test_members_and_sessions(operator: Path) -> None:
    ids = await seeded(operator)
    assert await portalab("users", "suspend", "bob") == 1  # not confirmed
    assert await portalab("users", "suspend", "bob", "--yes") == 0
    assert await portalab("users", "suspend", "boss", "--yes") == 3  # never the Admin
    async with console() as c, c.database.session() as session:
        bob = await session.get(User, ids["bob"])
        assert bob is not None and bob.state == "suspended"
        open_sessions = await session.scalar(
            select(func.count()).select_from(UserSession).where(UserSession.revoked_at.is_(None))
        )
    assert open_sessions == 0  # suspending signed him out
    assert await portalab("users", "reactivate", "bob") == 0
    assert await portalab("sessions", "revoke", "--all") == 1  # not confirmed
    assert await portalab("sessions", "revoke", "--all", "--yes") == 0
    assert await portalab("sessions", "revoke") == 3  # neither a login nor --all


async def test_the_admin_second_factor_lifted_from_the_console(operator: Path) -> None:
    await seeded(operator)
    async with console() as c:
        async with c.database.session() as session:
            admin = await c.platform.identity.ctx.admin_authority().current_admin(session)
        async with c.database.unit_of_work() as uow:
            now = datetime.now(UTC)
            uow.session.add(TotpFactor(user_id=admin, secret="sealed", confirmed_at=now, created_at=now))
    assert await portalab("admin", "mfa-off", "--login", "bob", "--yes") == 3  # not the Admin's login
    assert await portalab("admin", "mfa-off", "--login", "boss") == 1  # not confirmed
    assert await portalab("admin", "mfa-off", "--login", "Boss", "--yes") == 0
    async with console() as c, c.database.session() as session:
        assert await session.get(TotpFactor, admin) is None


async def test_backups_pruned_keeping_the_newest(operator: Path, capsys: pytest.CaptureFixture[str]) -> None:
    await seeded(operator)
    folder = Path(os.environ["DATA_DIR"]) / "backups"
    for age, name in ((3, "old-a.plbackup"), (2, "old-b.plbackup"), (0, "new-c.plbackup")):
        path = folder / name
        path.write_bytes(b"archive")
        stamp = (datetime.now(UTC) - timedelta(days=age)).timestamp()
        os.utime(path, (stamp, stamp))
    assert await portalab("archive", "prune", "--keep", "0", "--yes") == 3  # the newest always stays
    assert await portalab("archive", "prune", "--keep", "1") == 1  # not confirmed
    assert await portalab("archive", "prune", "--keep", "1", "--yes") == 0
    assert sorted(p.name for p in folder.iterdir()) == ["new-c.plbackup"]
    output(capsys)
    assert await portalab("archive", "list", "--json") == 0
    assert [a["name"] for a in json.loads(output(capsys))] == ["new-c.plbackup"]


async def test_what_the_console_did_is_audited(operator: Path) -> None:
    from portalab.modules.authz.models import AuditEntry

    await seeded(operator)
    assert await portalab("jobs", "retry", "--all-dead", "--yes") == 0
    assert await portalab("sessions", "revoke", "bob") == 0
    assert await portalab("gamification", "recompute") == 0
    async with console() as c, c.database.session() as session:
        actions = set((await session.execute(select(AuditEntry.action))).scalars())
    assert {
        "operator.jobs_retried",
        "operator.sessions_revoked",
        "operator.gamification_recomputed",
    } <= actions
