"""Issue 671 — who is here now and when everyone else last was; a member signed out by an administrator."""

from datetime import timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import update

from portalab.modules.identity.models import UserSession
from tests.integration.identity.helpers import create_user, login, make_admin, module_of

pytestmark = pytest.mark.integration


async def test_presence_and_sign_out(app: FastAPI, client: httpx.AsyncClient) -> None:
    module = module_of(app)
    admin = await make_admin(module)
    chloe = await create_user(module, "chloe")
    bob = await create_user(module, "bob")
    await create_user(module, "never")
    transport = httpx.ASGITransport(app=app)
    async with (
        httpx.AsyncClient(transport=transport, base_url="https://portal.test") as hers,
        httpx.AsyncClient(transport=transport, base_url="https://portal.test") as his,
    ):
        await login(hers, "chloe")
        await login(his, "bob")
        async with module.ctx.database.unit_of_work() as uow:  # bob left an hour ago, still signed in
            await uow.session.execute(
                update(UserSession)
                .where(UserSession.user_id == bob)
                .values(last_seen_at=module.ctx.now() - timedelta(hours=1))
            )
        assert (await hers.get("/api/v1/admin/presence")).status_code == 403
        await login(client, "admin")
        rows = (await client.get("/api/v1/admin/presence")).json()
        state = {r["login"]: (r["online"], r["sessions"]) for r in rows}
        assert state == {"chloe": (True, 1), "admin": (True, 1), "bob": (False, 1), "never": (False, 0)}
        assert {r["login"] for r in rows[:2]} == {"chloe", "admin"}
        assert rows[-1]["login"] == "never" and rows[-1]["last_seen_at"] is None

        assert (await hers.post(f"/api/v1/users/{bob}/sign-out")).status_code == 403
        done = await client.post(f"/api/v1/users/{chloe}/sign-out")
        assert done.status_code == 200 and done.json() == {"sessions_signed_out": 1}
        assert (await hers.get("/api/v1/me")).status_code == 401
        assert "user.signed_out_by_admin" in module.ctx.audit.actions()  # type: ignore[attr-defined]

        own = await client.post(f"/api/v1/users/{admin}/sign-out")  # one's other sessions, never this one
        assert own.json() == {"sessions_signed_out": 0}
        assert (await client.get("/api/v1/me")).status_code == 200
