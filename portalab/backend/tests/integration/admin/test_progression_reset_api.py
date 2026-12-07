"""Issue 557 — the progression reset's API: what would go (counts), then the reset confirmed by the word of
the interface's language and the password, a backup made first. Refused — a wrong word or password, a member
without the right, a backup that fails, a reset already running — nothing is erased and no backup is left;
done, the backup was there before anything went, the reset is audited and published, what the purchases did
outside the database is withdrawn and the looks a member no longer owns fall back to the default."""

import stat
from collections.abc import Iterable
from pathlib import Path
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import CAPABILITY, ResetOutcome, ResetPreview
from portalab.core.authz_port import Principal
from portalab.core.event_port import OutboxEvent
from portalab.modules.administration.backup.service import BackupService
from portalab.modules.administration.config.service import Change
from portalab.modules.administration.progression_reset import LOCK
from portalab.modules.ui import settings as _ui_settings  # noqa: F401 — declares ui.palette
from tests.authz_fixtures import TEST_APPLICATION_KEY, make_admin
from tests.integration.identity.helpers import create_user, login, module_of
from tests.privacy_fixtures import FullPlatform

pytestmark = pytest.mark.integration

URL = "/api/v1/admin/gamification/progression-reset"
PASSPHRASE = "correct horse battery staple"
PASSWORD = "correct horse battery"  # the identity helpers' fixture value, not a real credential


class Same:
    def __init__(self, heads: set[str]) -> None:
        self.heads = heads

    async def current(self) -> set[str]:
        return self.heads

    async def compare(self, archive_heads: Iterable[str]) -> str:
        return "same"


class Participant:
    """A module's progression as the reset sees it: one member, ten XP, a gold palette owned."""

    def __init__(self, folder: Path, member: UUID | None = None) -> None:
        self.folder = folder
        self.member = member
        self.owned = True
        self.resets = 0
        self.withdrawn = 0
        self.archives_at_reset: list[str] = []

    async def preview(self, session: AsyncSession) -> ResetPreview:
        members = frozenset({self.member}) if self.member and self.owned else frozenset()
        return ResetPreview(counts={"xp": 10 if self.owned else 0}, members=members)

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        self.resets += 1
        self.archives_at_reset = sorted(p.name for p in self.folder.glob("*.plbackup"))
        self.owned = False

        async def withdraw() -> None:
            self.withdrawn += 1

        return ResetOutcome(counts={"rows": 1}, after_commit=(withdraw,))

    async def palette_errors(self, value: Any, user_ref: str | None = None) -> list[str]:
        return [] if value != "gold" or self.owned else ["'gold' is sold in the shop"]


@pytest.fixture
async def portal(app: FastAPI, full: FullPlatform, heads: set[str], tmp_path: Path) -> dict[str, Any]:
    data = tmp_path / "data"
    full.administration.backups = BackupService(
        full.database,
        data,
        TEST_APPLICATION_KEY,
        full.identity.capabilities,
        full.authz.audit,
        versions=Same(heads),  # type: ignore[arg-type]
        site=lambda: _site(),
    )
    identity = module_of(app)
    admin = await create_user(identity, "admin")
    await make_admin(full, admin)
    member = await create_user(identity, "bob")
    participant = Participant(data / "backups", member)
    full.identity.capabilities.provide(CAPABILITY, participant, instance_ref="test", owner="test")
    full.administration.registry.register_user_validator(
        "ui.palette", participant.palette_errors, owner="test"
    )
    await full.administration.config.apply(
        [Change("ui.palette", "gold", "user", str(member))], Principal(user_id=member), admin_change=False
    )
    return {"admin": admin, "member": member, "participant": participant, "backups": data / "backups"}


async def _site() -> str:
    return "Home portal"


def _archives(folder: Path) -> list[Path]:
    return sorted(folder.glob("*.plbackup")) if folder.is_dir() else []


async def _audits(full: FullPlatform) -> list[dict[str, Any]]:
    async with full.database.session() as session:
        rows = await session.execute(
            text("SELECT context FROM audit.audit_entries WHERE action = 'admin.progression_reset'")
        )
        return [dict(r[0]) for r in rows.all()]


def _body(**changes: str) -> dict[str, str]:
    return {"confirm": "RESET", "password": PASSWORD, "passphrase": PASSPHRASE, **changes}


async def test_the_preview_counts_what_would_go(client: httpx.AsyncClient, portal: dict[str, Any]) -> None:
    assert (await login(client, "admin")).status_code == 200
    response = await client.get(f"{URL}/preview")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["members"] == 1 and body["counts"]["test"] == {"xp": 10}
    assert body["backup"] is True
    assert body["words"] == {"en": "RESET", "fr": "RÉINITIALISER"}


async def test_a_member_without_the_right_is_refused(
    client: httpx.AsyncClient, portal: dict[str, Any], full: FullPlatform
) -> None:
    assert (await login(client, "bob")).status_code == 200
    assert (await client.get(f"{URL}/preview")).status_code == 403
    assert (await client.post(URL, json=_body())).status_code == 403
    assert portal["participant"].resets == 0 and _archives(portal["backups"]) == []
    assert await _audits(full) == []


@pytest.mark.parametrize(
    ("changes", "status", "code"),
    [
        ({"confirm": "RESTE"}, 422, "progression_reset.confirm"),
        ({"confirm": "DELETE"}, 422, "progression_reset.confirm"),
        ({"password": "not my password"}, 401, "auth.invalid_credentials"),
    ],
)
async def test_a_wrong_word_or_password_erases_nothing(
    client: httpx.AsyncClient,
    portal: dict[str, Any],
    full: FullPlatform,
    changes: dict[str, str],
    status: int,
    code: str,
) -> None:
    assert (await login(client, "admin")).status_code == 200
    response = await client.post(URL, json=_body(**changes))
    assert response.status_code == status, response.text
    assert response.json()["code"] == code
    assert portal["participant"].resets == 0 and _archives(portal["backups"]) == []
    assert await _audits(full) == []


async def test_a_short_passphrase_is_refused(client: httpx.AsyncClient, portal: dict[str, Any]) -> None:
    assert (await login(client, "admin")).status_code == 200
    response = await client.post(URL, json=_body(passphrase="too short"))
    assert response.status_code == 422
    assert portal["participant"].resets == 0 and _archives(portal["backups"]) == []


async def test_the_reset_backs_up_first_then_erases_audits_and_publishes(
    client: httpx.AsyncClient, portal: dict[str, Any], full: FullPlatform
) -> None:
    assert (await login(client, "admin")).status_code == 200
    # the French word, as typed on a keyboard without capitals' accents
    response = await client.post(URL, json=_body(confirm=" reinitialiser "))
    assert response.status_code == 200, response.text
    body = response.json()
    participant: Participant = portal["participant"]

    archives = _archives(portal["backups"])
    assert [a.name for a in archives] == [body["backup"]]
    assert body["backup"].startswith("home-portal-") and body["backup"].endswith(
        "-before-progression-reset.plbackup"
    )
    assert participant.archives_at_reset == [body["backup"]]  # the backup was there before anything went
    assert stat.S_IMODE(archives[0].stat().st_mode) == 0o600
    assert participant.resets == 1 and participant.withdrawn == 1
    assert (
        body["members"] == 1 and body["erased"]["test"] == {"xp": 10} and body["rows"]["test"] == {"rows": 1}
    )

    # the gold palette is no longer owned: the member's look falls back to the default
    assert body["preferences"] == 1
    palette = await full.administration.config.get("ui.palette", user_id=portal["member"])
    assert palette.value == "theme" and palette.source != "user"

    audits = await _audits(full)
    assert len(audits) == 1 and audits[0]["backup"] == body["backup"] and audits[0]["members"] == 1
    async with full.database.session() as session:
        published = await session.scalar(  # the outbox, taken over by the Events module
            select(func.count()).select_from(OutboxEvent).where(OutboxEvent.type == "admin.progression_reset")
        )
    assert published == 1

    # retried on a portal already at zero: nothing more to erase, still backed up and audited
    again = await client.post(URL, json=_body(confirm="RÉINITIALISER"))
    assert again.status_code == 200, again.text
    assert again.json()["members"] == 0 and again.json()["preferences"] == 0
    assert len(await _audits(full)) == 2


async def test_a_backup_that_fails_erases_nothing(
    client: httpx.AsyncClient, portal: dict[str, Any], full: FullPlatform, monkeypatch: pytest.MonkeyPatch
) -> None:
    async def broken(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise OSError("disk full")

    assert full.administration.backups is not None
    monkeypatch.setattr(full.administration.backups, "save_now", broken)
    assert (await login(client, "admin")).status_code == 200
    response = await client.post(URL, json=_body())
    assert response.status_code == 409 and response.json()["code"] == "progression_reset.backup_failed"
    assert portal["participant"].resets == 0 and await _audits(full) == []


async def test_one_reset_at_a_time(
    client: httpx.AsyncClient, portal: dict[str, Any], full: FullPlatform
) -> None:
    assert (await login(client, "admin")).status_code == 200
    async with full.database.engine.connect() as other:
        await other.execute(text("SELECT pg_advisory_lock(hashtextextended(:k, 0))"), {"k": LOCK})
        try:
            response = await client.post(URL, json=_body())
        finally:
            await other.execute(text("SELECT pg_advisory_unlock(hashtextextended(:k, 0))"), {"k": LOCK})
    assert response.status_code == 409 and response.json()["code"] == "progression_reset.busy"
    assert portal["participant"].resets == 0 and _archives(portal["backups"]) == []


async def test_without_backups_nothing_is_erased(
    client: httpx.AsyncClient, portal: dict[str, Any], full: FullPlatform
) -> None:
    full.administration.backups = None
    assert (await login(client, "admin")).status_code == 200
    assert (await client.get(f"{URL}/preview")).json()["backup"] is False
    response = await client.post(URL, json=_body())
    assert response.status_code == 503 and response.json()["code"] == "progression_reset.no_backup"
    assert portal["participant"].resets == 0
