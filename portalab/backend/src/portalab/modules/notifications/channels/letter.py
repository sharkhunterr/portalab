"""Issue 684 — ``notifications.letter``: an e-mail to one person at once, in the portal's look. Sent to a
given address (the account may be suspended by then), whatever the member's preferences."""

from collections.abc import Sequence
from uuid import UUID

from portalab.capabilities.notifications import EmailMessage
from portalab.capabilities.notifications.layout import dress, items_list, paragraphs, quote
from portalab.modules.notifications.channels.email import EmailChannel
from portalab.modules.notifications.channels.look import brand, words
from portalab.modules.notifications.observability import log


class EmailLetter:
    def __init__(self, channel: EmailChannel) -> None:
        self.channel = channel

    async def ready(self) -> bool:
        config = self.channel.config()
        return bool(config.email_enabled and config.smtp_host.strip() and config.email_from.strip())

    async def send(
        self, user: UUID, address: str, subject: str, body: str, *, said: str = "", points: Sequence[str] = ()
    ) -> bool:
        if not address or not await self.ready():
            return False
        provider = self.channel._provider
        ctx = await self.channel._locale(user)
        site = await brand(provider, self.channel.config().portal_url, ctx.language)
        text = "\n\n".join(
            part
            for part in (body, "\n".join(f"• {p}" for p in points), f"« {said} »" if said else "")
            if part
        )
        html = dress(
            site,
            title=subject,
            body_html=paragraphs(body)
            + (items_list(points) if points else "")
            + (quote(said) if said else ""),
            kicker=words(provider, "notifications:email.account", ctx),
            note="",
            language=ctx.language,
        )
        try:
            message = await self.channel.with_pictures(EmailMessage(address, subject, text, html), user)
            await self.channel.transport.send(message)
        except Exception as exc:
            log.warning("letter not sent", extra={"error": type(exc).__name__})
            return False
        return True
