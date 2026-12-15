"""Issue 586 — a member's own access to a library: they sign in to Grimmory once as themselves (the password
is relayed, never kept; the tokens are kept encrypted), the account must be the one linked to them (or links
it), wrong passwords are throttled, the access is renewed (Grimmory rotates its refresh tokens) or expires;
the administrator may require it to read and listen in the portal; the members' own sessions reach their
statistics. Issue 587: a link tells how the member confirms it themselves."""

from datetime import UTC, datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from portalab.capabilities.media import AUDIO, MEMBER_ACCESS, READING, SourceActivity
from portalab.capabilities.media.testkit import FakeAudio, FakeMemberAccess, FakeReading, library_record
from portalab.capabilities.notifications import NOTIFY, Users
from portalab.core.time import FixedClock
from tests.integration.content.conftest import Outbox
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

pytestmark = pytest.mark.integration

PASSWORD = "zoe-grimmory-pw"


async def _object(media: MediaHarness, title: str) -> str:
    async with media.database.session() as session:
        found = (
            await session.execute(text("SELECT id FROM media.objects WHERE title = :t"), {"t": title})
        ).scalar_one()
    return str(found)


async def _library(media: MediaHarness) -> tuple[str, str, FakeAudio, FakeReading, FakeMemberAccess]:
    grimmory = media.service(5, "grimmory")
    await media.module.library.upsert(
        [
            library_record("a1", kind="audiobook", title="The Book"),
            library_record("b1", kind="book", title="A Novel"),
        ],
        grimmory,
    )
    audio = media.provide(AUDIO, grimmory, FakeAudio())
    reading = media.provide(READING, grimmory, FakeReading())
    access = media.provide(
        MEMBER_ACCESS,
        grimmory,
        FakeMemberAccess(users={"zoe": (PASSWORD, "u7"), "max": ("max-pw", "u8"), "boss": ("b", "owner")}),
    )
    return await _object(media, "The Book"), await _object(media, "A Novel"), audio, reading, access


def _service(media: MediaHarness) -> str:
    return str(media.service(5).service_id)


async def test_a_member_signs_in_once_and_reads_as_themselves(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "zoe")
    _, book, _, reading, access = await _library(media)
    await login(client, "zoe")
    service = _service(media)

    # required by default: without their own access, the book opens in the library, not here
    refused = await client.get(f"/api/v1/media/{book}/read")
    assert refused.status_code == 403, refused.text
    assert refused.json()["code"] == "media.own_access_required"
    assert refused.json()["service_id"] == service

    listed = (await client.get("/api/v1/media/library-access")).json()
    assert listed == [
        {
            "service_id": service,
            "service_name": None,
            "state": "none",
            "username": None,
            "linked_account": None,
            "linked_username": None,
            "service_account": False,
            "required": True,
        }
    ]

    signed = await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": PASSWORD}
    )
    assert signed.status_code == 200, signed.text
    assert signed.json()["state"] == "linked" and signed.json()["linked_account"] == "u7"

    # signing in proved the account: their link to it, verified
    links = (await client.get("/api/v1/me/media/links")).json()
    assert [(link["external_user_id"], link["verified"]) for link in links] == [("u7", True)]

    # nothing readable is kept: no password, the tokens encrypted
    async with media.database.session() as session:
        row = (
            await session.execute(
                text(
                    "SELECT access_token, refresh_token, account FROM media.library_access WHERE user_id = :u"
                ),
                {"u": people["zoe"]},
            )
        ).one()
    assert row.account == "u7"
    assert "access-u7" not in row.access_token and "refresh-u7" not in row.refresh_token
    dump = " ".join(str(v) for v in row)
    assert PASSWORD not in dump

    opened = await client.get(f"/api/v1/media/{book}/read")
    assert opened.status_code == 200, opened.text
    assert opened.json()["synced"] is True  # their own position, in their own account
    assert any(call[1] == "channel" and str(call[2]).startswith("access-u7-") for call in reading.calls)
    ticket = opened.json()["ticket"]
    sent = await client.post(
        f"/api/v1/media/read/{ticket}/position",
        json={
            "state": "paused",
            "format": "epub",
            "file_ref": "11.epub",
            "position": "epubcfi(/6/8)",
            "percent": 0.4,
            "seconds": 60,
            "seq": 1,
        },
    )
    assert sent.status_code == 204, sent.text
    assert reading.calls[-1] == ("owner", "report", ("epub", "epubcfi(/6/8)"))  # written as them
    assert ("sign_in", "zoe") in access.calls

    # forgotten on request
    assert (await client.delete(f"/api/v1/media/library-access/{service}")).status_code == 204
    assert (await client.get(f"/api/v1/media/{book}/read")).status_code == 403


async def test_wrong_passwords_are_throttled_and_the_account_must_be_theirs(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "zoe", "max")
    await _library(media)
    service = _service(media)
    # the administrator linked Zoé to u7 and Max to u8
    await media.module.links.claim(people["zoe"], media.service(5).service_id, "u7", verified=True)
    await media.module.links.claim(people["max"], media.service(5).service_id, "u8", verified=True)
    await login(client, "zoe")

    wrong_account = await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "max", "password": "max-pw"}
    )
    assert wrong_account.status_code == 409
    assert wrong_account.json()["code"] == "media.access_wrong_account"

    for _ in range(4):
        bad = await client.post(
            f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": "nope"}
        )
        assert bad.status_code == 422 and bad.json()["code"] == "media.access_refused"
    fifth = await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": "nope"}
    )
    assert fifth.status_code == 422
    blocked = await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": PASSWORD}
    )
    assert blocked.status_code == 429 and blocked.json()["code"] == "media.access_throttled"
    assert blocked.json()["retry_after"] > 0


async def test_the_service_account_holder_reads_without_signing_in_and_the_policy_can_be_off(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "boss", "max")
    _, book, _, _, _ = await _library(media)
    await media.module.links.claim(people["boss"], media.service(5).service_id, "owner", verified=True)

    await login(client, "boss")
    assert (await client.get(f"/api/v1/media/{book}/read")).status_code == 200
    listed = (await client.get("/api/v1/media/library-access")).json()
    assert listed[0]["service_account"] is True

    await login(client, "max")
    assert (await client.get(f"/api/v1/media/{book}/read")).status_code == 403
    await media.configure("media.books.ownAccessRequired", False)
    assert (
        await client.get(f"/api/v1/media/{book}/read")
    ).status_code == 200  # through the library's account
    assert (await client.get("/api/v1/media/library-access")).json()[0]["required"] is False


async def test_the_access_is_renewed_once_and_expires_when_the_library_refuses(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe")
    _, book, _, reading, access = await _library(media)
    service = media.service(5).service_id
    await login(client, "zoe")
    await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": PASSWORD}
    )
    # the access has ended: renewed with the refresh token (rotated: the old one is refused from now on)
    async with media.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE media.library_access SET access_expires_at = :t WHERE user_id = :u"),
            {"t": clock.now() - timedelta(minutes=1), "u": people["zoe"]},
        )
    token = await media.module.access.token_for(people["zoe"], service)
    assert token is not None and token.startswith("access-u7-")
    assert [c[0] for c in access.calls].count("refresh") == 1
    assert await media.module.access.token_for(people["zoe"], service) == token  # not renewed again

    # the library refuses the refresh token (revoked there): expired, the member signs in again
    access._refresh.clear()
    async with media.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE media.library_access SET access_expires_at = :t WHERE user_id = :u"),
            {"t": clock.now() - timedelta(minutes=1), "u": people["zoe"]},
        )
    box = Outbox()
    media.module.capabilities.provide(NOTIFY, box, instance_ref="test.outbox", owner="test")
    assert await media.module.access.token_for(people["zoe"], service) is None
    listed = (await client.get("/api/v1/media/library-access")).json()
    assert listed[0]["state"] == "expired"
    # issue 631: told at once, the notice leading to this library's sign-in — and told once
    assert [r.template_key for r in box.sent] == ["media:notify.access.expired"]
    notice = box.sent[0]
    assert notice.audience == Users((people["zoe"],))
    assert notice.category == "media.library_access"
    assert notice.action_url == f"/settings/media-accounts?reconnect={service}"
    assert "access-u7" not in str(notice) and "refresh-u7" not in str(notice)
    assert await media.module.access.token_for(people["zoe"], service) is None
    assert len(box.sent) == 1
    assert (await client.get(f"/api/v1/media/{book}/read")).json()["code"] == "media.own_access_required"
    assert reading.calls == [] or all(call[2] != token for call in reading.calls if call[1] == "channel")


async def test_a_token_the_library_refuses_while_reading_expires_the_access(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "zoe")
    _, book, _, _, _ = await _library(media)
    service = media.service(5).service_id
    await login(client, "zoe")
    await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": PASSWORD}
    )
    await media.configure("media.books.ownAccessRequired", False)
    original = media.module.access.token_for

    async def revoked(user: object, svc: object) -> str:
        return "revoked"

    box = Outbox()
    media.module.capabilities.provide(NOTIFY, box, instance_ref="test.outbox", owner="test")
    media.module.access.token_for = revoked  # type: ignore[method-assign]
    try:
        opened = await client.get(f"/api/v1/media/{book}/read")
        assert opened.status_code == 200 and opened.json()["synced"] is False
    finally:
        media.module.access.token_for = original  # type: ignore[method-assign]
    async with media.database.session() as session:
        state = (
            await session.execute(
                text("SELECT state FROM media.library_access WHERE user_id = :u"), {"u": people["zoe"]}
            )
        ).scalar_one()
    assert state == "expired"
    assert [r.template_key for r in box.sent] == ["media:notify.access.expired"]  # issue 631


async def test_a_members_own_sessions_reach_their_statistics(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "zoe", "boss")
    _, _, _, _, access = await _library(media)
    service = media.service(5).service_id
    started = datetime.now(UTC) - timedelta(hours=3)
    access.sessions_of = {
        "u7": [
            SourceActivity(
                ref="s-1",
                kind="book",
                external_user_id="u7",
                title="A Novel",
                item_external_id="b1",
                started_at=started,
                stopped_at=started + timedelta(minutes=40),
                watched_s=2400.0,
            )
        ],
        "owner": [
            SourceActivity(
                ref="s-2",
                kind="book",
                external_user_id="owner",
                title="A Novel",
                item_external_id="b1",
                started_at=started,
                stopped_at=started + timedelta(minutes=10),
                watched_s=600.0,
            )
        ],
    }
    await login(client, "zoe")
    await client.post(
        f"/api/v1/media/library-access/{service}", json={"username": "zoe", "password": PASSWORD}
    )
    await login(client, "boss")
    await client.post(f"/api/v1/media/library-access/{service}", json={"username": "boss", "password": "b"})

    stored = await media.module.access.sync_sessions(media.module.ingestor.store)
    assert stored == 1  # the service's own account is read by the service's history already
    async with media.database.session() as session:
        rows = (
            await session.execute(
                text("SELECT ref, user_id FROM media.activity WHERE service_id = :s"), {"s": service}
            )
        ).all()
    assert [(r.ref, r.user_id) for r in rows] == [("s-1", people["zoe"])]
    # the next run asks only from the latest session on (an hour before it)
    await media.module.access.sync_sessions(media.module.ingestor.store)
    asked = [args[1] for name, args in access.calls if name == "sessions" and args[0] == "u7"]
    assert asked[0] is None and asked[-1] == started - timedelta(hours=1)


async def test_a_link_says_how_the_member_confirms_it(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    plex = media.service(1, "plex")
    await login(client, "zoe")
    for service in (media.service(5).service_id, plex.service_id):
        made = await client.post(
            "/api/v1/me/media/links", json={"service_id": str(service), "external_user_id": "zoe"}
        )
        assert made.status_code == 201, made.text
    links = {
        link["service_id"]: link["confirmation"]
        for link in (await client.get("/api/v1/me/media/links")).json()
    }
    assert links == {_service(media): "sign_in", str(plex.service_id): "admin"}
