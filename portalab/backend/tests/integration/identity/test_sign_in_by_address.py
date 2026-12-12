"""#614 — the account's e-mail address signs in as well as its login, without opening a second door."""

import httpx
from fastapi import FastAPI
from sqlalchemy import update

from portalab.modules.identity.models import User
from tests.integration.identity.helpers import PASSWORD, comparable, create_user, login, module_of


async def _with_address(app: FastAPI, login_: str, address: str | None) -> None:
    module = module_of(app)
    user_id = await create_user(module, login_)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(update(User).where(User.id == user_id).values(email=address))


async def test_the_address_signs_in_like_the_login(app: FastAPI, client: httpx.AsyncClient) -> None:
    await _with_address(app, "admin", "Owner@Example.org")

    signed = await login(client, "  owner@example.ORG ")

    assert signed.status_code == 200
    me = await client.get("/api/v1/me")
    assert me.json()["login"] == "admin"


async def test_a_wrong_password_with_the_address_reads_like_any_other(
    app: FastAPI, client: httpx.AsyncClient
) -> None:
    await _with_address(app, "admin", "owner@example.org")

    by_address = await login(client, "owner@example.org", "not the password")
    unknown = await login(client, "nobody@example.org", "not the password")

    assert by_address.status_code == unknown.status_code == 401
    assert comparable(by_address.json()) == comparable(unknown.json())


async def test_an_address_two_accounts_share_names_neither(app: FastAPI, client: httpx.AsyncClient) -> None:
    await _with_address(app, "alice", "family@example.org")
    await _with_address(app, "bob", "family@example.org")

    assert (await login(client, "family@example.org")).status_code == 401
    assert (await login(client, "alice")).status_code == 200


async def test_the_address_and_the_login_share_one_throttle(app: FastAPI, client: httpx.AsyncClient) -> None:
    await _with_address(app, "admin", "owner@example.org")

    for _ in range(12):
        answer = await login(client, "owner@example.org", "wrong guess")
        if answer.status_code == 429:
            break
    else:
        raise AssertionError("the address was never throttled")

    by_login = await login(client, "admin", PASSWORD)
    assert by_login.status_code == 429  # typing the login instead earns no fresh budget
