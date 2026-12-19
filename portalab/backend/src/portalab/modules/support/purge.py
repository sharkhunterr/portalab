"""Deleting a ticket or a feedback for good (an administrator's choice, audited).

A ticket goes with everything it holds: its messages, history, tags, files (their stored bytes too) and its
link to a request service's problem. A feedback goes with its history and conversions, and the ticket made
from it goes with it. A ticket deleted on its own leaves its feedback: the feedback is no longer « converted »
and may be converted again.

The ticket history and the feedback conversions are append-only; the database lets their rows go only for
the ticket or feedback this transaction names (``portalab.purge_ticket`` / ``portalab.purge_feedback``,
migration ``support_0010``)."""

from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.core.audit_port import AuditRecord, AuditSink
from portalab.core.authz_port import Authorizer, Principal, ResourceRef
from portalab.core.blobstore import BlobStore
from portalab.core.db import Database
from portalab.core.errors import Forbidden
from portalab.core.time import Clock, utc_now
from portalab.modules.support.feedback.service import FeedbackNotFound
from portalab.modules.support.models import (
    Attachment,
    FeedbackConversion,
    FeedbackItem,
    Ticket,
    TicketComment,
    TicketHistory,
    TicketTag,
)
from portalab.modules.support.tickets.service import TicketNotFound

TICKETS_DELETE = "tickets.delete"
FEEDBACK_DELETE = "feedback.delete"


async def _name(session: AsyncSession, setting: str, value: UUID) -> None:
    await session.execute(
        text("SELECT set_config(:setting, :value, true)"), {"setting": setting, "value": str(value)}
    )


async def _ticket_rows(session: AsyncSession, ticket_id: UUID) -> list[str]:
    """Deletes one ticket's rows (inside the caller's transaction); answers its files' stored keys."""
    keys = list(
        (
            await session.execute(select(Attachment.blob_key).where(Attachment.ticket_id == ticket_id))
        ).scalars()
    )
    await _name(session, "portalab.purge_ticket", ticket_id)
    await session.execute(delete(Attachment).where(Attachment.ticket_id == ticket_id))
    await session.execute(delete(TicketComment).where(TicketComment.ticket_id == ticket_id))
    await session.execute(delete(TicketTag).where(TicketTag.ticket_id == ticket_id))
    await session.execute(delete(TicketHistory).where(TicketHistory.ticket_id == ticket_id))
    await session.execute(delete(Ticket).where(Ticket.id == ticket_id))
    return keys


class PurgeService:
    def __init__(
        self,
        database: Database,
        audit: AuditSink,
        authorizer: Authorizer,
        blobs: BlobStore | None,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.audit = audit
        self.authorizer = authorizer
        self.blobs = blobs
        self.clock = clock

    async def _require(self, principal: Principal, permission: str) -> None:
        try:
            allowed = await self.authorizer.is_allowed(principal, permission)
        except Exception:
            allowed = False
        if not allowed:
            raise Forbidden("Only an administrator deletes this for good.")

    async def _audit(
        self,
        session: AsyncSession,
        actor: Principal,
        action: str,
        kind: str,
        ref: UUID,
        context: dict[str, Any],
    ) -> None:
        await self.audit.record(
            session,
            AuditRecord(
                action=action,
                actor=actor,
                resource=ResourceRef(kind, str(ref)),
                decision="allow",
                result="success",
                context=context,
                sensitive=True,
            ),
        )

    async def _forget(self, keys: list[str]) -> None:
        if self.blobs is None:
            return
        for key in keys:
            try:
                await self.blobs.delete(key)
            except Exception:  # noqa: S112 — a missing file is already gone
                continue

    async def delete_ticket(self, principal: Principal, ticket_id: UUID) -> None:
        await self._require(principal, TICKETS_DELETE)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            ticket = await session.get(Ticket, ticket_id, with_for_update=True)
            if ticket is None:
                raise TicketNotFound("This ticket does not exist.")
            number, feedback_id = ticket.number, ticket.feedback_id
            keys = await _ticket_rows(session, ticket_id)
            if feedback_id is not None:  # its feedback stays, no longer converted to it
                await _name(session, "portalab.purge_feedback", feedback_id)
                await session.execute(
                    delete(FeedbackConversion).where(
                        FeedbackConversion.feedback_id == feedback_id,
                        FeedbackConversion.target_kind == "ticket",
                    )
                )
                item = await session.get(FeedbackItem, feedback_id, with_for_update=True)
                if item is not None and item.status == "converted":
                    others = (
                        await session.execute(
                            select(FeedbackConversion.id).where(FeedbackConversion.feedback_id == feedback_id)
                        )
                    ).first()
                    if others is None:
                        item.status, item.updated_at = "reviewed", utc_now(self.clock)
            await self._audit(
                session,
                principal,
                "ticket.deleted",
                "ticket",
                ticket_id,
                {"number": number, "files": len(keys)},
            )
        await self._forget(keys)

    async def delete_feedback(self, principal: Principal, feedback_id: UUID) -> int:
        """Answers how many tickets made from it went with it."""
        await self._require(principal, FEEDBACK_DELETE)
        keys: list[str] = []
        async with self.database.unit_of_work() as uow:
            session = uow.session
            item = await session.get(FeedbackItem, feedback_id, with_for_update=True)
            if item is None:
                raise FeedbackNotFound("This feedback does not exist.")
            tickets = list(
                (
                    await session.execute(
                        select(Ticket.id, Ticket.number).where(Ticket.feedback_id == feedback_id)
                    )
                ).all()
            )
            for ticket_id, _ in tickets:
                keys += await _ticket_rows(session, ticket_id)
            await _name(session, "portalab.purge_feedback", feedback_id)
            await session.execute(
                delete(FeedbackConversion).where(FeedbackConversion.feedback_id == feedback_id)
            )
            await session.execute(
                delete(FeedbackItem).where(FeedbackItem.id == feedback_id)
            )  # events cascade
            await self._audit(
                session,
                principal,
                "feedback.deleted",
                "feedback",
                feedback_id,
                {"form": item.form_key, "tickets": [number for _, number in tickets]},
            )
        await self._forget(keys)
        return len(tickets)
