"""Issue 567 — once the portal is erased (or a backup brought in), the running process takes the new data in:
its settings and services read again; a refresh that fails never fails the run. Issue 565 — each data folder
is told with its name and its files going."""

import asyncio
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from portalab.capabilities.catalog import new_registry
from portalab.modules.administration.backup.service import BackupService


class Versions:
    async def reset(self, step: Any) -> None:
        step("schema.drop", 0, 0, None)


def service(tmp_path: Path) -> BackupService:
    async def site() -> str:
        return "Starport"

    data = tmp_path / "data"
    (data / "backups").mkdir(parents=True)
    (data / "blobs" / "media").mkdir(parents=True)
    for n in range(3):
        (data / "blobs" / "media" / f"{n}.jpg").write_bytes(b"x")
    return BackupService(
        None,  # type: ignore[arg-type] — a reset touches the database through ``versions`` only
        data,
        b"k" * 32,
        new_registry(),
        None,  # type: ignore[arg-type]
        versions=Versions(),  # type: ignore[arg-type]
        site=site,
    )


async def _finish(backups: BackupService) -> None:
    assert backups._task is not None
    await asyncio.wait_for(backups._task, timeout=10)


async def test_the_reset_refreshes_this_process(tmp_path: Path) -> None:
    backups = service(tmp_path)
    phases: list[tuple[str, int, int, str | None]] = []
    settled: list[str] = []

    async def after() -> None:
        assert backups.run is not None
        phases.append((backups.run.phase, backups.run.done, backups.run.total, backups.run.on))
        settled.append("refreshed")

    backups.after_change = after
    run = backups.start_reset(SimpleNamespace(user_id=None))  # type: ignore[arg-type]
    await _finish(backups)
    assert run.state == "done" and settled == ["refreshed"]
    assert phases[0][0] == "schema.drop"  # once the new database is there
    assert run.steps[0] == "files.blobs"
    assert not (tmp_path / "data" / "blobs").exists() and (tmp_path / "data" / "backups").is_dir()


async def test_a_failed_refresh_never_fails_the_reset(tmp_path: Path) -> None:
    backups = service(tmp_path)

    async def broken() -> None:
        raise RuntimeError("database away")

    backups.after_change = broken
    run = backups.start_reset(SimpleNamespace(user_id=None))  # type: ignore[arg-type]
    await _finish(backups)
    assert run.state == "done"
