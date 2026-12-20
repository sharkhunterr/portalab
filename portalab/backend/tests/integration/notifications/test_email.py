"""010 T026/T027 — the e-mail channel: an outbox row per delivery (address hashed, never stored in clear),
sent by the job with backoff then ``failed`` after the attempt cap (a content-free failure event, the
portal item unaffected), ``no_address`` without a verified address, the body removed once sent, and the
SMTP adapter speaking real SMTP (aiosmtpd)."""

import asyncio
import dataclasses
import socket
from email import message_from_bytes
from email.policy import default
from typing import Any
from uuid import UUID

import httpx
import pytest
from aiosmtpd.controller import Controller
from fastapi import FastAPI
from sqlalchemy import text

from portalab.capabilities.notifications import CommunicationRequest, EmailMessage, Users, declare_category
from portalab.modules.notifications.channels.email import SmtpTransport, sender
from portalab.modules.notifications.settings import NotificationsConfig
from tests.authz_fixtures import make_admin
from tests.integration.identity.helpers import create_user, login, module_of
from tests.integration.notifications.conftest import NotifyHarness

pytestmark = pytest.mark.integration


async def with_email(notify: NotifyHarness, user: UUID, address: str) -> None:
    async with notify.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE identity.users SET email = :e WHERE id = :u"), {"e": address, "u": user}
        )


async def deliveries(notify: NotifyHarness) -> dict[UUID, tuple[str, str, str | None, int]]:
    async with notify.database.session() as session:
        rows = await session.execute(
            text(
                "SELECT id, user_id, channel, status, suppress_reason, attempts"
                " FROM notify.deliveries WHERE channel = 'email'"
            )
        )
        return {r[0]: (str(r[1]), r[3], r[4], r[5]) for r in rows}


def request(users: tuple[UUID, ...], key: str) -> CommunicationRequest:
    return CommunicationRequest(
        category="media.new",
        template_key="notifications:service.unavailable",
        audience=Users(users),
        dedup_key=key,
        params={"service": "Media"},
        action_url="/media",
    )


async def test_email_outbox(app: FastAPI, notify: NotifyHarness) -> None:
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal", "email"),
        registry=notify.categories,
    )
    notify.module.config = dataclasses.replace(notify.module.config, email_enabled=True, email_max_attempts=2)
    alex = await create_user(module_of(app), "alex")
    sam = await create_user(module_of(app), "sam")
    await with_email(notify, alex, "alex@example.test")
    await notify.module.send(request((alex, sam), "e1"))
    rows = await deliveries(notify)
    by_user = {v[0]: (k, v) for k, v in rows.items()}
    assert by_user[str(sam)][1][1:3] == ("suppressed", "no_address")
    alex_delivery = by_user[str(alex)][0]
    async with notify.database.session() as session:
        stored = (await session.execute(text("SELECT to_hash, body_text FROM notify.email_outbox"))).one()
    assert "@" not in stored[0] and "/media" in stored[1]  # hash only; the link is part of the body
    notify.mail.fail = 1
    await notify.module.email.run({"delivery": str(alex_delivery)})  # first attempt fails, retried later
    assert (await deliveries(notify))[alex_delivery][1:] == ("pending", None, 1)
    await notify.module.email.run({"delivery": str(alex_delivery)})
    assert (await deliveries(notify))[alex_delivery][1] == "sent"
    assert [m.to for m in notify.mail.sent] == ["alex@example.test"]
    async with notify.database.session() as session:
        assert (await session.execute(text("SELECT count(*) FROM notify.email_outbox"))).scalar_one() == 0
    await notify.module.send(request((alex,), "e2"))
    second = next(k for k, v in (await deliveries(notify)).items() if v[1] == "pending")
    notify.mail.fail = 5
    for _ in range(2):
        await notify.module.email.run({"delivery": str(second)})
    assert (await deliveries(notify))[second][1:] == ("failed", None, 2)
    async with notify.database.session() as session:
        events = (
            (
                await session.execute(
                    text(
                        "SELECT payload::text FROM events.events WHERE type = 'notification.delivery_failed'"
                    )
                )
            )
            .scalars()
            .all()
        )
        portal = (
            await session.execute(
                text("SELECT count(*) FROM notify.notifications WHERE user_id = :u"), {"u": alex}
            )
        ).scalar_one()
    assert events and all("alex" not in e and "Media" not in e for e in events)
    assert portal == 2  # the portal channel is independent of e-mail failures


class Sink:
    def __init__(self) -> None:
        self.messages: list[Any] = []

    async def handle_DATA(self, server: Any, session: Any, envelope: Any) -> str:
        self.messages.append(envelope)
        return "250 OK"


async def test_smtp_adapter() -> None:
    sink = Sink()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    controller = Controller(sink, hostname="127.0.0.1", port=port)
    controller.start()
    try:
        config = NotificationsConfig(smtp_host="127.0.0.1", smtp_port=port)

        async def no_password() -> str:
            return ""

        async def named() -> str:
            return "Xénoportal"

        transport = SmtpTransport(lambda: config, no_password, named)
        await transport.send(EmailMessage("alex@example.test", "Subject\ninjected", "Hello", "<p>Hello</p>"))
        await asyncio.sleep(0)
    finally:
        controller.stop()
    assert len(sink.messages) == 1
    envelope = sink.messages[0]
    assert envelope.rcpt_tos == ["alex@example.test"]
    parsed = message_from_bytes(envelope.content)
    assert parsed["Subject"] == "Subject injected"  # no header injection
    assert parsed.is_multipart()
    # #339: the sender's name, as mail clients show it
    named = message_from_bytes(envelope.content, policy=default)
    assert str(named["From"]) == "Xénoportal <portalab@localhost>"


def test_sender_name() -> None:
    """#339: a name with the address; none (or an address it cannot carry): the bare address."""
    assert str(sender("  Star   portal ", "a@b.test")) == "Star portal <a@b.test>"
    assert sender("", "a@b.test") == "a@b.test"
    assert sender("Nova", "not an address") == "not an address"


async def test_members_email_switched_off_but_the_administrators(
    app: FastAPI, client: httpx.AsyncClient, notify: NotifyHarness
) -> None:
    """#318: one action switches the e-mails off in every member's own preferences — the administrators keep
    theirs, a mandatory channel stays; the members' digest goes off; each may change theirs again."""
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal", "email"),
        registry=notify.categories,
    )
    boss = await create_user(module_of(app), "boss")
    await make_admin(notify.ev.full, boss)
    await create_user(module_of(app), "alex")
    await login(client, "boss")
    done = await client.put("/api/v1/admin/notifications/members/email", json={"enabled": False})
    assert done.status_code == 200 and done.json() == {"changed": 1, "kept": 1}
    await login(client, "alex")
    mine = (await client.get("/api/v1/me/notification-preferences")).json()
    media = next(c for c in mine["categories"] if c["key"] == "media.new")
    assert media["channels"]["email"]["enabled"] is False and media["channels"]["portal"]["enabled"] is True
    assert mine["digest"] == "off"
    await login(client, "boss")
    own = (await client.get("/api/v1/me/notification-preferences")).json()
    assert (
        next(c for c in own["categories"] if c["key"] == "media.new")["channels"]["email"]["enabled"] is True
    )
    await login(client, "alex")  # a plain member cannot do it
    assert (
        await client.put("/api/v1/admin/notifications/members/email", json={"enabled": True})
    ).status_code == 403


async def test_smtp_carries_the_pictures_inline() -> None:
    """Issues 411/414: the pictures travel with the HTML — multipart/related > (multipart/alternative) +
    pictures, each one inline, named (never a "noname" attachment), with the Content-ID the HTML shows."""
    from portalab.capabilities.notifications import InlineImage

    sink = Sink()
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    controller = Controller(sink, hostname="127.0.0.1", port=port)
    controller.start()
    try:
        config = NotificationsConfig(smtp_host="127.0.0.1", smtp_port=port)

        async def no_password() -> str:
            return ""

        jpeg = b"\xff\xd8\xff\xe0" + b"0" * 64
        message = EmailMessage(
            "alex@example.test",
            "Edition",
            "Hello",
            '<p><img src="cid:img1.abc@portalab" alt="Poster"></p>',
            (InlineImage("img1.abc@portalab", jpeg, "image/jpeg"),),
        )
        await SmtpTransport(lambda: config, no_password).send(message)
        await asyncio.sleep(0)
    finally:
        controller.stop()
    parsed = message_from_bytes(sink.messages[0].content, policy=default)
    assert parsed.get_content_type() == "multipart/related"
    versions, picture = parsed.get_payload()
    assert versions.get_content_type() == "multipart/alternative"
    text_part, page = versions.get_payload()
    assert text_part.get_content_type() == "text/plain"
    assert page.get_content_type() == "text/html" and "cid:img1.abc@portalab" in page.get_content()
    assert picture.get_content_type() == "image/jpeg"
    assert picture["Content-ID"] == "<img1.abc@portalab>"
    assert picture["X-Attachment-Id"] == "img1.abc@portalab"
    assert picture.get_content_disposition() == "inline" and picture.get_filename() == "image1.jpg"
    assert picture.get_payload(decode=True) == jpeg


async def test_the_portals_pictures_travel_in_the_email(app: FastAPI, notify: NotifyHarness) -> None:
    """Issue 411: an e-mail showing the portal's own pictures carries them (read for its recipient); a
    picture from elsewhere stays a link."""
    from portalab.capabilities.notifications import EMAIL_IMAGES

    jpeg = b"\xff\xd8\xff\xe0" + b"x" * 200

    class Posters:
        prefix = "/api/v1/newsletters/pictures/"

        def __init__(self) -> None:
            self.readers: list[UUID | None] = []

        async def image(self, path: str, reader: UUID | None) -> bytes | None:
            self.readers.append(reader)
            return jpeg if path == "tok/poster" else None

    posters = Posters()
    notify.module.email.capabilities.provide(EMAIL_IMAGES, posters, instance_ref="test", owner="test")
    declare_category(
        "media.new", "module:media", "media:category", default_channels=("email",), registry=notify.categories
    )
    notify.module.config = dataclasses.replace(
        notify.module.config, email_enabled=True, portal_url="https://portal.test"
    )
    alex = await create_user(module_of(app), "alex")
    await with_email(notify, alex, "alex@example.test")
    html = (
        '<p><img src="https://portal.test/api/v1/newsletters/pictures/tok/poster" alt="Dune">'
        '<img src="https://image.tmdb.org/t/p/w342/x.jpg" alt="elsewhere"></p>'
    )
    await notify.module.send(
        dataclasses.replace(
            request((alex,), "pictures"), email_body={"subject": "Edition", "text": "Edition", "html": html}
        )
    )
    [delivery] = [k for k, v in (await deliveries(notify)).items() if v[1] == "pending"]
    await notify.module.email.run({"delivery": str(delivery)})
    [mail] = notify.mail.sent
    [picture] = mail.inline
    assert picture.data == jpeg and picture.mime == "image/jpeg"
    assert f'src="cid:{picture.cid}"' in (mail.html or "")
    assert 'src="https://image.tmdb.org/t/p/w342/x.jpg"' in (mail.html or "")
    assert posters.readers == [alex]


async def test_communication_policy_and_a_members_settings(
    app: FastAPI, client: httpx.AsyncClient, notify: NotifyHarness
) -> None:
    """Issue 584: the portal's defaults reach members who have not chosen; a member's own choice is kept
    (and shown as theirs on their admin card); a lock imposes the portal's; the default digest; members and
    plain members cannot read or change the policy."""
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal",),
        registry=notify.categories,
    )
    boss = await create_user(module_of(app), "boss")
    await make_admin(notify.ev.full, boss)
    alex = await create_user(module_of(app), "alex")
    sam = await create_user(module_of(app), "sam")
    await login(client, "sam")  # sam's own choice: no e-mail
    await client.put(
        "/api/v1/me/notification-preferences", json={"preferences": {"media.new": {"email": False}}}
    )

    await login(client, "boss")
    policy = (await client.get("/api/v1/admin/notifications/policy")).json()
    media = next(c for c in policy["categories"] if c["key"] == "media.new")
    assert media["declared"]["default_channels"] == ["portal"] and media["policy"]["default_channels"] is None
    assert policy["digest"] == "off"
    on = await client.put(
        "/api/v1/admin/notifications/categories/media.new", json={"default_channels": ["portal", "email"]}
    )
    assert on.status_code == 200
    assert (
        await client.put("/api/v1/admin/notifications/digest", json={"mode": "weekly"})
    ).status_code == 200
    conflict = await client.put(
        "/api/v1/admin/notifications/categories/media.new",
        json={"mandatory_channels": ["email"], "disabled_channels": ["email"]},
    )
    assert conflict.status_code == 422 and conflict.json()["code"] == "notifications.policy_conflict"

    alex_card = (await client.get(f"/api/v1/admin/users/{alex}/notification-preferences")).json()
    alex_media = next(c for c in alex_card["categories"] if c["key"] == "media.new")["channels"]
    assert alex_media["email"] == {"enabled": True, "source": "default"}
    assert alex_card["digest"] == {"mode": "weekly", "own": False, "portal": "weekly"}
    assert alex_card["has_email"] is False and alex_card["changed"] == 0
    sam_card = (await client.get(f"/api/v1/admin/users/{sam}/notification-preferences")).json()
    sam_media = next(c for c in sam_card["categories"] if c["key"] == "media.new")["channels"]
    assert sam_media["email"] == {"enabled": False, "source": "member"} and sam_card["changed"] == 1

    await client.put(
        "/api/v1/admin/notifications/categories/media.new",
        json={"default_channels": ["portal", "email"], "locked": True},
    )
    sam_card = (await client.get(f"/api/v1/admin/users/{sam}/notification-preferences")).json()
    sam_media = next(c for c in sam_card["categories"] if c["key"] == "media.new")["channels"]
    assert sam_media["email"] == {"enabled": True, "source": "locked"}
    reset = await client.put("/api/v1/admin/notifications/categories/media.new", json={})
    assert reset.status_code == 200
    policy = (await client.get("/api/v1/admin/notifications/policy")).json()
    media = next(c for c in policy["categories"] if c["key"] == "media.new")
    assert media["policy"] == {
        "mandatory_channels": [],
        "disabled_channels": [],
        "locked": False,
        "default_channels": None,
    }

    await login(client, "alex")
    mine = (await client.get("/api/v1/me/notification-preferences")).json()
    assert mine["digest"] == "weekly"  # the portal's default digest
    assert (await client.get("/api/v1/admin/notifications/policy")).status_code == 403
    assert (await client.get(f"/api/v1/admin/users/{sam}/notification-preferences")).status_code == 403
    assert (await client.put("/api/v1/admin/notifications/digest", json={"mode": "daily"})).status_code == 403


async def test_the_administrator_changes_a_members_communication(
    app: FastAPI, client: httpx.AsyncClient, notify: NotifyHarness
) -> None:
    """Issue 584: the admin switches a channel and the digest for a member (within the portal's rules), then
    puts the portal's settings back; audited; a plain member cannot."""
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal",),
        registry=notify.categories,
    )
    boss = await create_user(module_of(app), "boss")
    await make_admin(notify.ev.full, boss)
    alex = await create_user(module_of(app), "alex")
    await login(client, "boss")
    url = f"/api/v1/admin/users/{alex}/notification-preferences"
    changed = await client.put(url, json={"preferences": {"media.new": {"email": True}}, "digest": "daily"})
    assert changed.status_code == 200
    card = changed.json()
    media = next(c for c in card["categories"] if c["key"] == "media.new")["channels"]
    assert media["email"] == {"enabled": True, "source": "member"}
    assert card["digest"] == {"mode": "daily", "own": True, "portal": "off"}
    refused = await client.put(url, json={"preferences": {"account.security": {"portal": False}}})
    assert refused.status_code == 422 and refused.json()["code"] == "notifications.mandatory_channel"
    portal = await client.put(url, json={"digest": "portal"})
    assert portal.json()["digest"] == {"mode": "off", "own": False, "portal": "off"}
    await login(client, "alex")  # the member sees it as theirs, and may change it again
    mine = (await client.get("/api/v1/me/notification-preferences")).json()
    assert (
        next(c for c in mine["categories"] if c["key"] == "media.new")["channels"]["email"]["enabled"] is True
    )
    assert (await client.put(url, json={"digest": "weekly"})).status_code == 403
    assert (await client.delete(url)).status_code == 403
    await login(client, "boss")
    reset = (await client.delete(url)).json()
    media = next(c for c in reset["categories"] if c["key"] == "media.new")["channels"]
    assert media["email"] == {"enabled": False, "source": "default"} and reset["changed"] == 0
    async with notify.database.session() as session:
        actions = (
            (
                await session.execute(
                    text("SELECT action FROM audit.audit_entries WHERE action LIKE 'notifications.member%'")
                )
            )
            .scalars()
            .all()
        )
    assert sorted(set(actions)) == [
        "notifications.member_preferences",
        "notifications.member_preferences_reset",
    ]


async def test_the_sender_may_keep_a_communication_out_of_e_mail(app: FastAPI, notify: NotifyHarness) -> None:
    """An incident declared without e-mail: the portal only, whatever the member's e-mail choice; declared
    with it, the member's choice decides as before."""
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal", "email"),
        registry=notify.categories,
    )
    notify.module.config = dataclasses.replace(notify.module.config, email_enabled=True)
    alex = await create_user(module_of(app), "alex")
    await with_email(notify, alex, "alex@example.test")
    await notify.module.send(dataclasses.replace(request((alex,), "s1"), channels=("portal",)))
    await notify.module.send(request((alex,), "s2"))
    async with notify.database.session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT c.dedup_key, d.channel, d.status, d.suppress_reason FROM notify.deliveries d"
                    " JOIN notify.communications c ON c.id = d.communication_id ORDER BY 1, 2"
                )
            )
        ).all()
    told = {(r[0], r[1]): (r[2], r[3]) for r in rows}
    assert told[("s1", "email")] == ("suppressed", "sender")
    assert told[("s1", "portal")][0] != "suppressed"
    assert told[("s2", "email")][0] != "suppressed"


async def test_the_digest_is_a_summary_of_its_own(app: FastAPI, notify: NotifyHarness) -> None:
    """Issue 658: the digest never holds an e-mail back — a category's e-mail goes at once — and sums up every
    portal notification of the period (with an e-mail of its own or not); off, no summary at all."""
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal", "email"),
        registry=notify.categories,
    )
    declare_category(
        "media.quiet",
        "module:media",
        "media:category",
        default_channels=("portal",),
        registry=notify.categories,
    )
    notify.module.config = dataclasses.replace(
        notify.module.config, email_enabled=True, digest_default_mode="weekly"
    )
    alex = await create_user(module_of(app), "alex")
    await with_email(notify, alex, "alex@example.test")
    await notify.module.send(request((alex,), "loud"))
    await notify.module.send(dataclasses.replace(request((alex,), "quiet"), category="media.quiet"))
    rows = await deliveries(notify)
    assert sorted(v[1] for v in rows.values()) == ["pending", "suppressed"]  # sent now, not held
    async with notify.database.session() as session:
        assert (await session.execute(text("SELECT count(*) FROM notify.email_outbox"))).scalar_one() == 1
    assert await notify.module.email.digest() == 1
    summary = notify.mail.sent[-1]
    assert summary.to == "alex@example.test"
    assert summary.text.count("•") == 2  # both notifications, the e-mailed one and the portal-only one
    assert await notify.module.email.digest() == 0  # not before a week
    assert sum(v[1] == "pending" for v in (await deliveries(notify)).values()) == 1  # left alone
    notify.module.config = dataclasses.replace(notify.module.config, digest_default_mode="off")
    async with notify.database.unit_of_work() as uow:
        await uow.session.execute(text("DELETE FROM notify.digest_state"))
    await notify.module.send(request((alex,), "again"))
    assert await notify.module.email.digest() == 0  # off: no summary, the e-mails still go
    assert sum(v[1] == "pending" for v in (await deliveries(notify)).values()) == 2
