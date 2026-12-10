"""Issue 588 — the e-mail side of « Forgot password? »: ready only with e-mail on and a public address; the
link is built from that address (never a request's), carries its token after « # », leaves at once (nothing
kept in the outbox) in the member's language and Portalab's look; and a reset is always confirmed on the
portal *and* by e-mail, even where the administrators turned the security e-mails off."""

import dataclasses
from datetime import timedelta
from uuid import UUID

import pytest
from fastapi import FastAPI
from sqlalchemy import text

from portalab.capabilities.identity_directory import PASSWORD_RESET_MAIL
from portalab.core.authz_port import Principal
from portalab.core.event_port import SubjectRef
from portalab.core.time import FixedClock
from portalab.modules.administration.config.service import Change
from portalab.modules.notifications.channels.email import EMAIL_JOB
from portalab.modules.notifications.channels.recovery import EmailPasswordResetMail
from tests.integration.identity.helpers import create_user, module_of
from tests.integration.notifications.conftest import NotifyHarness

pytestmark = pytest.mark.integration

TOKEN = "t" * 43  # test fixture value, not a real token


def provider(notify: NotifyHarness) -> EmailPasswordResetMail:
    found = notify.module.capabilities.system_providers(PASSWORD_RESET_MAIL)[0].provider
    assert isinstance(found, EmailPasswordResetMail)
    return found


def configure(notify: NotifyHarness, **values: object) -> None:
    notify.module.config = dataclasses.replace(notify.module.config, **values)  # type: ignore[arg-type]


async def test_ready_only_with_e_mail_and_a_public_address(notify: NotifyHarness) -> None:
    mail = provider(notify)
    assert not await mail.ready()  # e-mail is off by default
    configure(notify, email_enabled=True, portal_url="")
    assert not await mail.ready()  # no address to build the link from
    configure(notify, portal_url="portal.example.org")
    assert not await mail.ready()  # not an absolute address
    configure(notify, portal_url="https://portal.example.org/")
    assert await mail.ready()
    configure(notify, smtp_host=" ")
    assert not await mail.ready()


async def test_the_link_leaves_at_once_in_the_member_s_language(
    app: FastAPI, notify: NotifyHarness, clock: FixedClock
) -> None:
    configure(notify, email_enabled=True, portal_url="https://portal.example.org/")
    alex = await create_user(module_of(app), "alex")
    mail = provider(notify)
    expires = clock.now() + timedelta(minutes=30)
    assert await mail.deliver(alex, TOKEN, expires, address="alex@example.org", login="alex")
    message = notify.mail.sent[-1]
    assert message.to == "alex@example.org"
    assert message.subject.startswith("Choose a new password")
    link = f"https://portal.example.org/reset-password#token={TOKEN}"
    assert link in message.text and "« alex »" in message.text
    assert message.html is not None and link in message.html and "fonts.googleapis" in message.html
    async with notify.database.session() as session:  # sent directly: the link never rests in a table
        assert (await session.execute(text("SELECT count(*) FROM notify.email_outbox"))).scalar() == 0

    bea = await create_user(module_of(app), "bea")
    await notify.ev.full.administration.config.apply(
        [Change("i18n.language", "fr", "user", str(bea))], Principal(user_id=bea), admin_change=False
    )
    assert await mail.deliver(bea, TOKEN, expires, address="bea@example.org", login="bea")
    french = notify.mail.sent[-1]
    assert french.subject.startswith("Choisissez un nouveau mot de passe")
    assert "le lien ne sert qu" in french.text

    notify.mail.fail = 1
    assert not await mail.deliver(alex, TOKEN, expires, address="alex@example.org", login="alex")
    configure(notify, email_enabled=False)
    assert not await mail.deliver(alex, TOKEN, expires, address="alex@example.org", login="alex")


async def emails(notify: NotifyHarness, user: UUID) -> list[tuple[str, str]]:
    async with notify.database.session() as session:
        rows = await session.execute(
            text(
                "SELECT c.category, d.status FROM notify.deliveries d"
                " JOIN notify.communications c ON c.id = d.communication_id"
                " WHERE d.user_id = :u AND d.channel = 'email' ORDER BY c.category"
            ),
            {"u": user},
        )
        return [(r[0], r[1]) for r in rows]


async def test_a_reset_is_always_confirmed_by_e_mail(
    app: FastAPI, notify: NotifyHarness, clock: FixedClock
) -> None:
    configure(notify, email_enabled=True, portal_url="https://portal.example.org")
    alex = await create_user(module_of(app), "alex")
    async with notify.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE identity.users SET email = 'alex@example.org' WHERE id = :u"), {"u": alex}
        )
    # the administrators: no security e-mails (``notifications.categoryPolicy``) — not even the recovery's
    policy = {"disabled_channels": ["email"]}
    configure(notify, category_policy={"account.security": policy, "account.recovery": policy})
    subject = SubjectRef("user", str(alex))
    await notify.publish("user.password_changed", {"by": "self"}, at=clock.now(), subject=subject)
    await notify.publish("user.password_changed", {"by": "reset"}, at=clock.now(), subject=subject)
    await notify.dispatch()
    assert await emails(notify, alex) == [("account.recovery", "pending"), ("account.security", "suppressed")]
    async with notify.database.session() as session:
        titles = (
            (
                await session.execute(
                    text("SELECT title FROM notify.notifications WHERE user_id = :u ORDER BY title"),
                    {"u": alex},
                )
            )
            .scalars()
            .all()
        )
        job = (
            await session.execute(
                text("SELECT payload FROM core.job WHERE kind = :k ORDER BY created_at DESC LIMIT 1"),
                {"k": EMAIL_JOB},
            )
        ).scalar_one()
    assert titles == ["Your password was changed", "Your password was reset"]
    await notify.module.email.run(dict(job))
    sent = notify.mail.sent[-1]
    assert sent.to == "alex@example.org" and sent.subject == "Your password was reset"
    assert "secure your mailbox" in sent.text
    assert (await emails(notify, alex))[0] == ("account.recovery", "sent")
