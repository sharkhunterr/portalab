"""Issue 588 — « Forgot password? » by e-mail: off by default and only with e-mail set up; the same answer
(and the same time) whether an account matches or not; a link only for a local, activated account with an
address — never the Admin, a single sign-on account, a household profile, a suspended or deleted one; the
link is used once, expires, is replaced by a new request and dies with any password (or address) change; rate
limits per address and per account; after the reset the policy holds, every session is signed out, the reset
is audited and ``user.password_changed`` says ``by: "reset"``."""

import time
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select, text, update

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.config import EffectiveValue
from portalab.capabilities.identity_directory import PASSWORD_RESET_MAIL
from portalab.core.time import FixedClock
from portalab.modules.identity.domain.state_machine import AccountState
from portalab.modules.identity.jobs import sessions_prune
from portalab.modules.identity.models import ExternalIdentity, PasswordResetToken, User
from portalab.modules.identity.module import IdentityModule
from portalab.modules.identity.services import password_reset as reset_service
from portalab.modules.identity.services.credentials import set_password
from portalab.modules.identity.services.password_reset import KIND
from portalab.modules.identity.settings import PASSWORD_RESET_ENABLED, PASSWORD_RESET_MINUTES
from tests.identity_fakes import IdentityHarness
from tests.integration.identity.helpers import create_user, login, make_admin, module_of, set_state

pytestmark = pytest.mark.integration

NEW = "a brand new passphrase"  # test fixture value, not a real credential
REQUEST = "/api/v1/auth/password-reset"
CONFIRM = "/api/v1/auth/password-reset/confirm"


class Settings:
    """The administration's configuration reader, as a dictionary."""

    def __init__(self) -> None:
        self.values: dict[str, Any] = {}

    async def get(
        self, key: str, *, user_id: UUID | None = None, module: str | None = None, plugin: str | None = None
    ) -> EffectiveValue:
        if key not in self.values:
            raise KeyError(key)
        return EffectiveValue(key, self.values[key], "global")


class Mailbox:
    """The e-mail side (Notifications' ``PasswordResetMail``): ready or not, every link it was handed."""

    def __init__(self) -> None:
        self.is_ready = True
        self.fail = False
        self.sent: list[dict[str, Any]] = []

    async def ready(self) -> bool:
        return self.is_ready

    async def deliver(
        self, user_id: UUID, token: str, expires_at: datetime, *, address: str, login: str
    ) -> bool:
        if self.fail:
            return False
        self.sent.append(
            {"user": user_id, "token": token, "expires_at": expires_at, "address": address, "login": login}
        )
        return True


@pytest.fixture
def settings(harness: IdentityHarness) -> Settings:
    found = Settings()
    harness.context.capabilities.provide(CONFIG, found, instance_ref="test", owner="test")
    return found


@pytest.fixture
def mailbox(harness: IdentityHarness) -> Mailbox:
    found = Mailbox()
    harness.context.capabilities.provide(PASSWORD_RESET_MAIL, found, instance_ref="test", owner="test")
    return found


@pytest.fixture
def module(app: FastAPI, settings: Settings, mailbox: Mailbox) -> IdentityModule:
    found = module_of(app)
    found.password_reset.floor = 0  # the timing test sets its own
    settings.values[PASSWORD_RESET_ENABLED] = True
    return found


async def member(module: IdentityModule, login_: str, email: str | None = None) -> UUID:
    user_id = await create_user(module, login_)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(
            update(User).where(User.id == user_id).values(email=email or f"{login_}@example.org")
        )
    return user_id


async def run_jobs(module: IdentityModule) -> int:
    """What the worker would do: every queued reset job, once."""
    async with module.ctx.database.unit_of_work() as uow:
        rows = (
            await uow.session.execute(
                text("SELECT id, payload FROM core.job WHERE kind = :k AND status = 'queued'"), {"k": KIND}
            )
        ).all()
        await uow.session.execute(
            text("UPDATE core.job SET status = 'succeeded' WHERE kind = :k AND status = 'queued'"),
            {"k": KIND},
        )
    sent = 0
    for row in rows:
        sent += await module.password_reset.deliver(dict(row.payload))
    return sent


async def ask(client: httpx.AsyncClient, identifier: str) -> httpx.Response:
    return await client.post(REQUEST, json={"identifier": identifier})


async def test_off_by_default_and_only_with_e_mail(
    app: FastAPI, client: httpx.AsyncClient, settings: Settings, mailbox: Mailbox
) -> None:
    module_of(app).password_reset.floor = 0
    await member(module_of(app), "chloe")
    assert (await client.get(REQUEST)).json() == {"enabled": False}
    refused = await ask(client, "chloe")
    assert refused.status_code == 404 and refused.json()["code"] == "auth.password_reset_unavailable"

    settings.values[PASSWORD_RESET_ENABLED] = True
    mailbox.is_ready = False  # e-mail sending or the public address missing
    assert (await client.get(REQUEST)).json() == {"enabled": False}
    assert (await ask(client, "chloe")).status_code == 404
    service = module_of(app).password_reset
    assert await service.enabled_errors(True)  # the administration refuses « on »
    assert await service.enabled_errors(False) == []

    mailbox.is_ready = True
    assert (await client.get(REQUEST)).json() == {"enabled": True}
    assert await service.enabled_errors(True) == []


async def test_the_whole_reset(module: IdentityModule, client: httpx.AsyncClient, app: FastAPI) -> None:
    chloe = await member(module, "chloe")
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="https://portal.test") as phone:
        assert (await login(phone, "chloe")).status_code == 200

        asked = await ask(client, "chloe")
        assert asked.status_code == 202
        assert "If an account matches" in asked.json()["detail"]
        assert mailbox.sent == []  # decided and sent by the background job, never during the request
        assert await run_jobs(module) == 1
        sent = mailbox.sent[0]
        assert sent["user"] == chloe and sent["address"] == "chloe@example.org" and sent["login"] == "chloe"
        assert sent["expires_at"] == module.ctx.now() + timedelta(minutes=30)
        token = sent["token"]
        assert len(token) >= 43  # 256 bits, URL-safe

        async with module.ctx.database.session() as session:
            row = await session.get(PasswordResetToken, chloe)
        assert row is not None and token not in (row.token_hash, row.fingerprint)  # only hashes kept

        done = await client.post(CONFIRM, json={"token": token, "password": NEW})
        assert done.status_code == 204, done.text
        assert done.headers["referrer-policy"] == "no-referrer"
        assert (await phone.get("/api/v1/me")).status_code == 401  # every session signed out

    again = await client.post(CONFIRM, json={"token": token, "password": "another fine passphrase"})
    assert again.status_code == 400 and again.json()["code"] == "auth.invalid_token"  # used once
    assert (await login(client, "chloe")).status_code == 401
    assert (await login(client, "chloe", NEW)).status_code == 200

    audit = module.ctx.audit
    records = [r for r in audit.records if r.action == "identity.password_reset"]  # type: ignore[attr-defined]
    assert len(records) == 1 and records[0].sensitive
    assert "identity.password_reset_requested" in audit.actions()  # type: ignore[attr-defined]
    async with module.ctx.database.session() as session:
        by = (
            await session.execute(
                text("SELECT metadata->>'by' FROM core.event_outbox WHERE type = 'user.password_changed'")
            )
        ).scalar_one()
    assert by == "reset"


async def test_by_e_mail_address_whatever_its_case(module: IdentityModule, client: httpx.AsyncClient) -> None:
    await member(module, "chloe", "Chloe@Example.org")
    assert (await ask(client, "  chloe@EXAMPLE.org ")).status_code == 202
    assert await run_jobs(module) == 1


async def test_the_same_answer_whatever_matches(module: IdentityModule, client: httpx.AsyncClient) -> None:
    await member(module, "chloe")
    admin = await make_admin(module)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(update(User).where(User.id == admin).values(email="admin@example.org"))
    answers = [await ask(client, name) for name in ("chloe", "nobody", "admin", "nobody@example.org", "@@")]
    assert {a.status_code for a in answers} == {202}
    assert len({a.text for a in answers}) == 1  # word for word
    assert await run_jobs(module) == 1  # chloe only


async def test_the_request_takes_the_same_time(module: IdentityModule, client: httpx.AsyncClient) -> None:
    """A floor longer than the request's work: a matching account and an unknown one answer alike."""
    await member(module, "chloe")
    module.password_reset.floor = 0.3
    durations: dict[str, list[float]] = {"chloe": [], "nobody": []}
    for _ in range(2):
        for name in durations:
            started = time.monotonic()
            assert (await ask(client, name)).status_code == 202
            durations[name].append(time.monotonic() - started)
    for values in durations.values():
        assert all(0.3 <= value < 0.6 for value in values)
    assert abs(sum(durations["chloe"]) - sum(durations["nobody"])) / 2 < 0.1


async def test_who_never_gets_a_link(
    module: IdentityModule, client: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    admin = await make_admin(module)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(update(User).where(User.id == admin).values(email="admin@example.org"))
    sso = await member(module, "sso")
    async with module.ctx.database.unit_of_work() as uow:
        uow.session.add(
            ExternalIdentity(
                user_id=sso, issuer="https://sso.example.org", subject="s1", created_at=module.ctx.now()
            )
        )
    no_password = await member(module, "nopass")
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(
            text("DELETE FROM identity.credentials WHERE user_id = :u"), {"u": no_password}
        )
    await create_user(module, "noemail")
    for login_, state in (
        ("suspended", AccountState.SUSPENDED),
        ("leaving", AccountState.PENDING_DELETION),
        ("deleted", AccountState.DELETED),
    ):
        await set_state(module, await member(module, login_), state)
    unverified = await member(module, "invited")
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(
            update(User)
            .where(User.id == unverified)
            .values(state=AccountState.PENDING_VERIFICATION.value, verified_at=None)
        )
    profile = await member(module, "kid")

    async def profiles(ctx: Any) -> frozenset[UUID]:
        return frozenset({profile})

    monkeypatch.setattr(reset_service, "household_profiles", profiles)
    for name in ("admin", "sso", "nopass", "noemail", "suspended", "leaving", "deleted", "invited", "kid"):
        async with module.ctx.database.unit_of_work() as uow:  # past the per-address allowance
            await uow.session.execute(text("DELETE FROM identity.login_throttle"))
        assert (await ask(client, name)).status_code == 202
    assert await run_jobs(module) == 0
    assert mailbox.sent == []
    async with module.ctx.database.session() as session:
        assert (await session.scalars(select(PasswordResetToken))).all() == []


async def test_a_link_expires(
    module: IdentityModule, client: httpx.AsyncClient, settings: Settings, clock: FixedClock
) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    settings.values[PASSWORD_RESET_MINUTES] = 10
    await member(module, "chloe")
    await ask(client, "chloe")
    await run_jobs(module)
    assert mailbox.sent[0]["expires_at"] == clock.now() + timedelta(minutes=10)
    clock.advance(timedelta(minutes=10, seconds=1))
    late = await client.post(CONFIRM, json={"token": mailbox.sent[0]["token"], "password": NEW})
    assert late.status_code == 400 and late.json()["code"] == "auth.invalid_token"
    assert await sessions_prune.run(module.ctx) == 0  # sessions; the expired link goes with them
    async with module.ctx.database.session() as session:
        assert (await session.scalars(select(PasswordResetToken))).all() == []


async def test_a_new_request_replaces_the_link(module: IdentityModule, client: httpx.AsyncClient) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    await member(module, "chloe")
    await ask(client, "chloe")
    await ask(client, "chloe")
    assert await run_jobs(module) == 2
    first, second = mailbox.sent[0]["token"], mailbox.sent[1]["token"]
    assert first != second
    old = await client.post(CONFIRM, json={"token": first, "password": NEW})
    assert old.status_code == 400
    assert (await client.post(CONFIRM, json={"token": second, "password": NEW})).status_code == 204


async def test_a_password_or_address_change_spends_the_link(
    module: IdentityModule, client: httpx.AsyncClient
) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    chloe = await member(module, "chloe")
    await ask(client, "chloe")
    await run_jobs(module)
    async with module.ctx.database.unit_of_work() as uow:  # changed meanwhile (by her, or an administrator)
        await set_password(uow.session, module.hasher, chloe, "her own new passphrase", module.ctx.now())
    spent = await client.post(CONFIRM, json={"token": mailbox.sent[0]["token"], "password": NEW})
    assert spent.status_code == 400

    await ask(client, "chloe")
    await run_jobs(module)
    async with module.ctx.database.unit_of_work() as uow:
        await uow.session.execute(update(User).where(User.id == chloe).values(email="new@example.org"))
    moved = await client.post(CONFIRM, json={"token": mailbox.sent[1]["token"], "password": NEW})
    assert moved.status_code == 400


async def test_the_policy_holds_and_the_link_survives_a_refusal(
    module: IdentityModule, client: httpx.AsyncClient
) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    await member(module, "chloe")
    await ask(client, "chloe")
    await run_jobs(module)
    token = mailbox.sent[0]["token"]
    short = await client.post(CONFIRM, json={"token": token, "password": "short"})
    assert short.status_code == 422 and short.json()["code"].startswith("user.password")
    personal = await client.post(CONFIRM, json={"token": token, "password": "chloe chloe chloe"})
    assert personal.status_code == 422
    assert (await client.post(CONFIRM, json={"token": token, "password": NEW})).status_code == 204


async def test_rate_limits(module: IdentityModule, client: httpx.AsyncClient) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    await member(module, "chloe")
    for _ in range(5):  # per address: five requests…
        assert (await ask(client, "chloe")).status_code == 202
    throttled = await ask(client, "nobody")
    assert throttled.status_code == 429 and throttled.json()["code"] == "auth.throttled"
    assert throttled.json()["retry_after_seconds"] >= 1
    await run_jobs(module)
    assert len(mailbox.sent) == 3  # …per account: three links, the rest held back

    for _ in range(10):  # failed uses of a link, per address
        assert (await client.post(CONFIRM, json={"token": "x" * 43, "password": NEW})).status_code == 400
    blocked = await client.post(CONFIRM, json={"token": mailbox.sent[-1]["token"], "password": NEW})
    assert blocked.status_code == 429
    assert "identity.password_reset_failed" in module.ctx.audit.actions()  # type: ignore[attr-defined]


async def test_turned_off_after_the_e_mail(
    module: IdentityModule, client: httpx.AsyncClient, settings: Settings
) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    await member(module, "chloe")
    await ask(client, "chloe")
    settings.values[PASSWORD_RESET_ENABLED] = False
    assert await run_jobs(module) == 0  # the job checks again
    settings.values[PASSWORD_RESET_ENABLED] = True
    await ask(client, "chloe")
    await run_jobs(module)
    settings.values[PASSWORD_RESET_ENABLED] = False
    refused = await client.post(CONFIRM, json={"token": mailbox.sent[0]["token"], "password": NEW})
    assert refused.status_code == 400


async def test_an_undelivered_link_is_gone(module: IdentityModule, client: httpx.AsyncClient) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    mailbox.fail = True
    await member(module, "chloe")
    await ask(client, "chloe")
    assert await run_jobs(module) == 0
    async with module.ctx.database.session() as session:
        assert (await session.scalars(select(PasswordResetToken))).all() == []


async def test_a_dormant_member_comes_back(module: IdentityModule, client: httpx.AsyncClient) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    chloe = await member(module, "chloe")
    await set_state(module, chloe, AccountState.INACTIVE)
    await ask(client, "chloe")
    assert await run_jobs(module) == 1
    assert (
        await client.post(CONFIRM, json={"token": mailbox.sent[0]["token"], "password": NEW})
    ).status_code == 204
    async with module.ctx.database.session() as session:
        assert await session.scalar(select(User.state).where(User.id == chloe)) == AccountState.ACTIVE.value


async def test_one_address_several_accounts(module: IdentityModule, client: httpx.AsyncClient) -> None:
    mailbox: Mailbox = module.ctx.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    await member(module, "mum", "family@example.org")
    await member(module, "dad", "family@example.org")
    await ask(client, "family@example.org")
    assert await run_jobs(module) == 2
    assert {sent["login"] for sent in mailbox.sent} == {"mum", "dad"}
