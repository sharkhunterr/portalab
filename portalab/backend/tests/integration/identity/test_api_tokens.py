"""Issue 585 — personal API tokens: an administrator's, shown once and kept hashed; ``Authorization: Bearer``
calls as them without a cookie or CSRF; read-only refuses writes; revoked, expired or a suspended member's
token is anonymous; a plain member cannot hold one; a token cannot mint another."""

from datetime import timedelta

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.core.time import FixedClock
from portalab.modules.identity.domain.state_machine import AccountState
from portalab.modules.identity.models import ApiToken
from tests.integration.identity.helpers import create_user, login, make_admin, module_of, set_state


def bare(app: FastAPI, token: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app),
        base_url="https://portal.test",
        headers={"Authorization": f"Bearer {token}"},
    )


async def test_tokens_read_write_revoke_expire(
    app: FastAPI, client: httpx.AsyncClient, clock: FixedClock
) -> None:
    module = module_of(app)
    admin = await make_admin(module)
    assert (await login(client, "admin")).status_code == 200
    made = await client.post(
        "/api/v1/me/api-tokens", json={"name": "Diagnostic", "scope": "read", "days": 30}
    )
    assert made.status_code == 201
    read = made.json()["token"]
    assert read.startswith("plb_") and made.json()["prefix"] == read[:10]
    listed = (await client.get("/api/v1/me/api-tokens")).json()
    assert [t["name"] for t in listed] == ["Diagnostic"] and "token" not in listed[0]
    async with module.ctx.database.session() as session:
        stored = (await session.execute(select(ApiToken.token_hash))).scalars().all()
    assert read not in stored and len(stored[0]) == 64  # only the SHA-256

    async with bare(app, read) as api:
        me = await api.get("/api/v1/me")
        assert me.status_code == 200 and me.json()["id"] == str(admin)
        refused = await api.post("/api/v1/me/api-tokens", json={"name": "more"})
        assert refused.status_code == 403 and refused.json()["code"] == "auth.token_read_only"

    full = (
        await client.post("/api/v1/me/api-tokens", json={"name": "Script", "scope": "full", "days": 7})
    ).json()
    async with bare(app, full["token"]) as api:
        minted = await api.post("/api/v1/me/api-tokens", json={"name": "child", "scope": "full"})
        assert minted.status_code == 403  # a token never mints another (no session, no proof)
        revoked = await api.delete(f"/api/v1/me/api-tokens/{made.json()['id']}")  # writes, without CSRF
        assert revoked.status_code == 204
    async with bare(app, read) as api:
        assert (await api.get("/api/v1/me")).status_code == 401

    clock.advance(timedelta(days=8))
    async with bare(app, full["token"]) as api:
        assert (await api.get("/api/v1/me")).status_code == 401  # expired


async def test_a_suspended_member_and_a_plain_member(app: FastAPI, client: httpx.AsyncClient) -> None:
    module = module_of(app)
    admin = await make_admin(module)
    await login(client, "admin")
    token = (await client.post("/api/v1/me/api-tokens", json={"name": "t", "days": None})).json()["token"]
    await set_state(module, admin, AccountState.SUSPENDED)
    async with bare(app, token) as api:
        assert (await api.get("/api/v1/me")).status_code == 401
    await set_state(module, admin, AccountState.ACTIVE)
    async with bare(app, token) as api:
        assert (await api.get("/api/v1/me")).status_code == 200

    await create_user(module, "bea")
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="https://portal.test"
    ) as bea:
        await login(bea, "bea")
        assert (await bea.get("/api/v1/me/api-tokens")).status_code == 403
        assert (await bea.post("/api/v1/me/api-tokens", json={"name": "x"})).status_code == 403
    async with bare(app, "plb_not-a-real-token") as api:
        assert (await api.get("/api/v1/me")).status_code == 401


def test_a_token_is_masked_in_the_logs() -> None:
    from portalab.core.logging import MASK, redact_text

    token = "plb_" + "A1b2C3d4" * 5
    assert token not in redact_text(f"called with {token} by a script")
    assert MASK in redact_text(f"called with {token}")
