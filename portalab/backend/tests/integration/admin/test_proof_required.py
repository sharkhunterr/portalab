"""Issue 280 — the sensitive actions ask the session's holder to prove who they are again: a sign-in counts
a few minutes, then a sensitive setting (the outbound allow-list, the single sign-on…), a backup or a service
asks for the password (or a code) once more; a plain setting does not. The member sees their sessions and
signs the others out."""

from datetime import timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import update

from portalab.modules.identity.models import UserSession
from tests.authz_fixtures import make_admin
from tests.integration.admin.settings_fixture import test_settings  # noqa: F401 — fixture
from tests.integration.identity.helpers import PASSWORD, create_user, login, module_of
from tests.privacy_fixtures import FullPlatform

pytestmark = pytest.mark.usefixtures("test_settings")


async def _admin(app: FastAPI, full: FullPlatform, client: httpx.AsyncClient) -> None:
    admin_id = await create_user(module_of(app), "boss")
    await make_admin(full, admin_id)
    await login(client, "boss")


async def _age_the_proof(app: FastAPI) -> None:
    module = module_of(app)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(
            update(UserSession).values(confirmed_at=module.ctx.now() - timedelta(minutes=10))
        )


async def test_a_sensitive_setting_asks_for_proof_then_goes_through(
    app: FastAPI, client: httpx.AsyncClient, full: FullPlatform
) -> None:
    await _admin(app, full, client)
    sensitive = {"changes": [{"key": "security.egress.enabled", "value": True}]}
    assert (await client.put("/api/v1/admin/config", json=sensitive)).status_code == 200  # just signed in
    await _age_the_proof(app)
    refused = await client.put("/api/v1/admin/config", json=sensitive)
    assert refused.status_code == 403 and refused.json()["code"] == "auth.confirm_required"
    plain = {"changes": [{"key": "demo.pageSize", "value": 30}]}
    assert (await client.put("/api/v1/admin/config", json=plain)).status_code == 200  # nothing sensitive
    backup = await client.post("/api/v1/admin/backups", json={"passphrase": "a long passphrase here"})
    assert backup.json().get("code") == "auth.confirm_required"
    ways = (await client.get("/api/v1/auth/confirm")).json()
    assert ways == {"password": True, "code": False, "sso": False}
    wrong = await client.post("/api/v1/auth/confirm", json={"password": "not it"})
    assert wrong.status_code in (401, 422)
    assert (await client.put("/api/v1/admin/config", json=sensitive)).status_code == 403
    assert (await client.post("/api/v1/auth/confirm", json={"password": PASSWORD})).status_code == 204
    assert (await client.put("/api/v1/admin/config", json=sensitive)).status_code == 200


async def test_a_proof_needs_a_password_or_a_code(
    app: FastAPI, client: httpx.AsyncClient, full: FullPlatform
) -> None:
    await _admin(app, full, client)
    assert (await client.post("/api/v1/auth/confirm", json={})).status_code == 422


async def test_the_member_sees_their_sessions_and_signs_the_others_out(
    app: FastAPI, client: httpx.AsyncClient, full: FullPlatform
) -> None:
    await _admin(app, full, client)
    module = module_of(app)
    for _ in range(2):  # signed in on two other devices
        await module.auth.sign_in("boss", PASSWORD, client_ip="10.0.0.9", user_agent="Firefox")
    sessions = (await client.get("/api/v1/me/sessions")).json()
    assert len(sessions) == 3 and sum(1 for row in sessions if row["current"]) == 1
    other = next(row for row in sessions if not row["current"])
    assert (await client.delete(f"/api/v1/me/sessions/{other['id']}")).status_code == 204
    assert len((await client.get("/api/v1/me/sessions")).json()) == 2
    signed_out = (await client.post("/api/v1/me/sessions/sign-out-others")).json()
    assert signed_out == {"signed_out": 1}
    left = (await client.get("/api/v1/me/sessions")).json()
    assert [row["current"] for row in left] == [True]
    # nobody else's session can be signed out from here
    stranger = await create_user(module, "eve")
    theirs = await module.auth.sign_in("eve", PASSWORD, client_ip=None, user_agent=None)
    assert stranger == theirs.user_id
    gone = await client.delete(f"/api/v1/me/sessions/{theirs.issued.session_id}")
    assert gone.status_code == 404


async def test_the_admins_session_ends_sooner(app: FastAPI, full: FullPlatform) -> None:
    module = module_of(app)
    boss = await create_user(module, "boss")
    await make_admin(full, boss)
    await create_user(module, "ada")
    admin = await module.auth.sign_in("boss", PASSWORD, client_ip=None, user_agent=None)
    member = await module.auth.sign_in("ada", PASSWORD, client_ip=None, user_agent=None)
    assert admin.issued.expires_at < member.issued.expires_at
