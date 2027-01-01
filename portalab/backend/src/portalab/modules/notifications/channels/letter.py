"""Issue 684 — ``notifications.letter``: an e-mail to one person at once, in the portal's look. Sent to a
given address (the account may be suspended by then), whatever the member's preferences."""

from collections.abc import Sequence
from uuid import UUID

from portalab.capabilities.conduct import Block
from portalab.capabilities.notifications import EmailMessage
from portalab.capabilities.notifications.layout import button, dress, explained, paragraphs, quote, section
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
        self,
        user: UUID,
        address: str,
        subject: str,
        body: str,
        *,
        blocks: Sequence[Block] = (),
        said: tuple[str, str] | None = None,
        link: str | None = None,
    ) -> bool:
        if not address or not await self.ready():
            return False
        provider = self.channel._provider
        ctx = await self.channel._locale(user)
        site = await brand(provider, self.channel.config().portal_url, ctx.language)
        portal = self.channel.config().portal_url.rstrip("/")
        href = f"{portal}{link}" if link and portal else None
        opens = words(provider, "notifications:email.open", ctx, {"site": site.name})
        written = [
            "\n".join([block.title, *(f"• {a}" + (f" — {b}" if b else "") for a, b in block.lines)])
            for block in blocks
        ]
        text = "\n\n".join(
            [
                body,
                *written,
                *([f"{said[0]}\n« {said[1]} »"] if said else []),
                *([f"{opens} : {href}"] if href else []),
            ]
        )
        html = dress(
            site,
            title=subject,
            body_html=paragraphs(body)
            + "".join(section(block.title) + explained(block.lines) for block in blocks)
            + (section(said[0]) + quote(said[1]) if said else "")
            + (button(opens, href) if href else ""),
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
