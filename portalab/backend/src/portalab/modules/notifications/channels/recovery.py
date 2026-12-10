"""Issue 588: identity's ``PasswordResetMail`` over e-mail — the « Forgot password? » link, in Portalab's look
and the member's language, sent at once (never through the outbox: the link must not rest in a table), built
from the portal's public address (``notifications.email.portalUrl``), never from a request.

The link carries its token after « # » (``/reset-password#token=…``): a browser never sends that part to a
server, so it is in no log and no Referer; the page takes it out of the address bar and posts it."""

from datetime import datetime
from uuid import UUID

from portalab.capabilities.i18n import TIME
from portalab.capabilities.notifications import EmailMessage
from portalab.capabilities.notifications.layout import button, dress, paragraphs
from portalab.modules.notifications.channels.email import EmailChannel
from portalab.modules.notifications.channels.look import brand, words
from portalab.modules.notifications.observability import log

ROUTE = "/reset-password"


def public_address(portal: str) -> str | None:
    """The configured public address when it can carry a link (an absolute http(s) URL), else ``None``."""
    portal = (portal or "").strip()
    if not portal.startswith(("https://", "http://")) or any(c.isspace() for c in portal):
        return None
    return portal.rstrip("/")


class EmailPasswordResetMail:
    def __init__(self, channel: EmailChannel) -> None:
        self.channel = channel

    async def ready(self) -> bool:
        config = self.channel.config()
        return bool(
            config.email_enabled
            and config.smtp_host.strip()
            and config.email_from.strip()
            and public_address(config.portal_url)
        )

    async def deliver(
        self, user_id: UUID, token: str, expires_at: datetime, *, address: str, login: str
    ) -> bool:
        portal = public_address(self.channel.config().portal_url)
        if not await self.ready() or portal is None or not address:
            return False
        provider = self.channel._provider
        ctx = await self.channel._locale(user_id)
        time = provider(TIME)
        try:  # the moment in the reader's language and time zone
            expires = str(time.render_instant(expires_at, ctx, "medium")) if time else expires_at.isoformat()
        except Exception:
            expires = expires_at.isoformat()
        site = await brand(provider, portal, ctx.language)
        link = site.link(f"{ROUTE}#token={token}")
        subject = words(provider, "notifications:passwordReset.subject", ctx, {"site": site.name})
        body = words(provider, "notifications:passwordReset.body", ctx, {"login": login, "expires": expires})
        ignore = words(provider, "notifications:passwordReset.ignore", ctx)
        text = f"{body}\n\n{link}\n\n{ignore}"
        html = dress(
            site,
            title=subject,
            body_html=paragraphs(body)
            + button(words(provider, "notifications:passwordReset.action", ctx), link)
            + paragraphs(ignore),
            kicker=words(provider, "notifications:email.account", ctx),
            note=words(provider, "notifications:passwordReset.note", ctx),
            language=ctx.language,
        )
        try:
            message = await self.channel.with_pictures(EmailMessage(address, subject, text, html), user_id)
            await self.channel.transport.send(message)
        except Exception as exc:
            log.warning("password reset e-mail not sent", extra={"error": type(exc).__name__})
            return False
        return True
