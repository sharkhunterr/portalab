"""#619: the problems members report on a title in Seerr and the portal's media problem tickets, kept in step
both ways — so the team answers every report in one place.

* **Seerr → portal**: each problem changed since the last pass is brought in: a new one opens a ticket of the
  type that takes media reports (``source = seerr``), about the library title it names, for the member its
  account is linked to (else no requester, the account's name in the ticket); its messages after the first
  (the report itself, the ticket's description) become the ticket's messages, written by the linked member
  or headed by the account's name; resolved or reopened there, the ticket follows.
* **portal → Seerr**: a media problem ticket opened in the portal after the sync was switched on is reported
  there too (as the member's own account when linked); the team's and the member's public messages follow
  (internal notes never leave the portal); resolving or reopening the ticket does too.

Each ticket and each message is linked to its counterpart (``ticket_links``, ``ticket_comment_links``):
nothing is brought in twice nor sent back where it came from. One Seerr service is kept in step — the one
serving the requests (the first by name when there are several). A title Seerr does not know cannot be
reported there: the ticket stays in the portal, marked so it is not tried again."""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.health import SERVICE_DIRECTORY
from portalab.capabilities.i18n import RENDERER, RESOLVER, LocaleContext
from portalab.capabilities.identity_directory import CAPABILITY as DIRECTORY
from portalab.capabilities.media import ISSUE_BRIDGE, ISSUES, ExternalIssue, IssueKind, TitleIds, unwrap
from portalab.capabilities.notifications.layout import excerpt
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.support import TicketRequest
from portalab.core.authz_port import Principal
from portalab.core.logging import get_logger
from portalab.core.time import Clock, utc_now
from portalab.modules.support.models import (
    IssueSyncState,
    Ticket,
    TicketComment,
    TicketCommentLink,
    TicketLink,
    TicketType,
)
from portalab.modules.support.tickets.notify import STATUS
from portalab.modules.support.tickets.service import TicketService

log = get_logger("portalab.support.issues")
SYSTEM = Principal(channel="system")
NOT_THERE = "-"  # a ticket Seerr cannot take (a title it does not know): marked, never tried again
OVERLAP = timedelta(minutes=2)  # changes read again around the last pass (clocks, same-second writes)
PUSH_BATCH = 50
# Seerr's kinds of problem ↔ the portal's own (#354: subtitles, sound, image, language, file, other)
PORTAL_KIND: Mapping[str, str] = {
    "video": "image",
    "audio": "sound",
    "subtitles": "subtitles",
    "other": "other",
}
WORDS: tuple[tuple[str, IssueKind], ...] = (
    (r"sous-titr|subtit|caption", "subtitles"),
    (r"\bson\b|sound|audio|volume|bruit|langu|\bvf\b|\bvo\b|doubl", "audio"),
    (r"image|picture|vid[ée]o|qualit|pixel", "video"),
)
SEERR_KIND: Mapping[str, IssueKind] = {
    "subtitles": "subtitles",
    "sound": "audio",
    "language": "audio",
    "image": "video",
}


def issue_kind_of(ticket: Ticket) -> IssueKind:
    """What is wrong, as Seerr names it: the ticket's ``problem`` choice, else the words of its title."""
    problem = str((ticket.fields or {}).get("problem") or "").strip().lower()
    if problem in SEERR_KIND:
        return SEERR_KIND[problem]
    words = f"{problem} {ticket.title}".lower()
    for pattern, kind in WORDS:
        if re.search(pattern, words):
            return kind
    return "other"


@dataclass
class SyncReport:
    brought_in: int = 0
    messages_in: int = 0
    reported: int = 0
    messages_out: int = 0
    states: int = 0
    failed: int = 0


class IssueSync:
    def __init__(
        self,
        tickets: TicketService,
        capabilities: CapabilityRegistry,
        config: Any,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.tickets = tickets
        self.database = tickets.database
        self.capabilities = capabilities
        self.config = config  # callable → SupportConfig
        self.clock = clock

    # --- what is kept in step ----------------------------------------------------------------------------
    def _tracker(self) -> tuple[UUID, Any] | None:
        providers = [p for p in self.capabilities.system_providers(ISSUES) if _uuid(p.instance_ref)]
        if not providers:
            return None
        chosen = min(providers, key=lambda p: (str(p.metadata.get("name") or ""), p.instance_ref))
        return UUID(chosen.instance_ref), chosen.provider

    def _bridge(self) -> Any:
        providers = self.capabilities.system_providers(ISSUE_BRIDGE)
        return providers[0].provider if providers else None

    async def elsewhere(self, ticket_id: UUID) -> dict[str, str] | None:
        """Where a ticket kept in step is seen in Seerr — the service's name and the problem's page at the
        address members open it by (none when it has no such address, or the ticket is not there)."""
        async with self.database.session() as session:
            link = await session.get(TicketLink, ticket_id)
        if link is None or link.external_id.startswith(NOT_THERE):
            return None
        tracker = next(
            (p for p in self.capabilities.system_providers(ISSUES) if p.instance_ref == str(link.service_id)),
            None,
        )
        services = self.capabilities.system_providers(SERVICE_DIRECTORY)
        if tracker is None or not services:
            return None
        try:
            info = await services[0].provider.service(str(link.service_id))
            page = tracker.provider.page(link.external_id)
        except Exception:
            log.debug("support.seerr_page_unavailable", exc_info=True)
            return None
        if info is None or not info.link or not info.link.startswith(("https://", "http://")):
            return None
        return {
            "service": info.name,
            "reference": link.external_id,
            "url": f"{info.link.rstrip('/')}/{page.lstrip('/')}",
        }

    async def _media_type(self) -> str | None:
        async with self.database.session() as session:
            key: str | None = await session.scalar(
                select(TicketType.key)
                .where(TicketType.media.is_(True), TicketType.enabled.is_(True))
                .limit(1)
            )
        return key

    async def _state(self, service_id: UUID) -> IssueSyncState:
        async with self.database.unit_of_work() as uow:
            state = await uow.session.get(IssueSyncState, service_id)
            if state is None:
                state = IssueSyncState(service_id=service_id, pulled_until=None, since=utc_now(self.clock))
                uow.session.add(state)
            return state

    async def run(self) -> SyncReport | None:
        if not self.config().seerr_sync:
            return None
        tracker, bridge = self._tracker(), self._bridge()
        media_type = await self._media_type()
        if tracker is None or bridge is None or media_type is None:
            return None
        service_id, provider = tracker
        state = await self._state(service_id)
        report = SyncReport()
        since = state.pulled_until - OVERLAP if state.pulled_until else None
        try:
            issues = list(unwrap(await provider.issues(since)))
        except Exception:  # Seerr unreachable: tried again on the next pass, nothing lost
            log.warning("Seerr issues not read", extra={"fields": {"service": str(service_id)}})
            return report
        if (
            state.pulled_until is None
        ):  # the first pass: what is still open, and what changed since switched on
            issues = [i for i in issues if not i.resolved or i.updated_at >= state.since]
        for issue in sorted(issues, key=lambda i: i.updated_at):
            try:
                await self._pull(issue, service_id, bridge, media_type, report)
            except Exception:
                report.failed += 1
                log.warning(
                    "a Seerr issue was not brought in", extra={"fields": {"issue": issue.external_id}}
                )
        await self._push(service_id, provider, bridge, media_type, state.since, report)
        if issues:
            newest = max(i.updated_at for i in issues)
            async with self.database.unit_of_work() as uow:
                row = await uow.session.get(IssueSyncState, service_id, with_for_update=True)
                if row is not None and (row.pulled_until is None or newest > row.pulled_until):
                    row.pulled_until = newest
        if report.failed:
            log.warning("Seerr issues sync incomplete", extra={"fields": {"failed": report.failed}})
        return report

    # --- Seerr → portal ----------------------------------------------------------------------------------
    async def _title(self, issue: ExternalIssue, title: TitleIds | None) -> str:
        name = title.title if title else f"{issue.kind} {next(iter(issue.ids.values()), '')}".strip()
        ctx, renderer = await self._renderer()
        if renderer is None:
            return f"{issue.issue_kind} — « {name} »"[:200]
        kind = PORTAL_KIND.get(issue.issue_kind, "other")
        problem = str(renderer.t(f"media.kind.{kind}", ctx, namespace="support", optional=True) or kind)
        text = renderer.t("media.ticketTitle", ctx, {"problem": problem, "title": name}, namespace="support")
        return str(text)[:200]

    async def _renderer(self) -> tuple[LocaleContext, Any]:
        ctx = LocaleContext()
        try:
            resolvers = self.capabilities.system_providers(RESOLVER)
            if resolvers:
                ctx = await resolvers[0].provider.for_user(None)
            renderers = self.capabilities.system_providers(RENDERER)
            return ctx, renderers[0].provider if renderers else None
        except Exception:
            return ctx, None

    async def _pull(
        self, issue: ExternalIssue, service_id: UUID, bridge: Any, media_type: str, report: SyncReport
    ) -> None:
        async with self.database.session() as session:
            link = await _link_by_external(session, service_id, issue.external_id)
        if link is None:
            ticket_id = await self._bring_in(issue, service_id, bridge, media_type)
            report.brought_in += 1
        else:
            ticket_id = link.ticket_id
        report.messages_in += await self._messages_in(ticket_id, issue, service_id, bridge)
        report.states += await self._state_in(ticket_id, issue, service_id)

    async def _bring_in(self, issue: ExternalIssue, service_id: UUID, bridge: Any, media_type: str) -> UUID:
        title = unwrap(await bridge.title_of(issue.kind, issue.ids))
        requester = unwrap(await bridge.member_of(service_id, issue.reporter)) if issue.reporter else None
        first = issue.comments[0].message.strip() if issue.comments else ""
        if requester is None and first:  # an account linked to no member: its name heads the report
            first = f"{issue.reporter_name or 'Seerr'} : {first}"
        where = (
            f"S{issue.season:02d}" + (f"E{issue.episode:02d}" if issue.episode else "")
            if issue.season
            else ""
        )
        description = "\n\n".join(part for part in (where, first) if part)
        context: dict[str, Any] = {
            "seerr": {
                "issue": issue.external_id,
                "kind": issue.issue_kind,
                "season": issue.season,
                "episode": issue.episode,
            }
        }
        ticket = await self.tickets.create(
            SYSTEM,
            TicketRequest(
                type_key=media_type,
                title=await self._title(issue, title),
                description=description,
                source="seerr",
                media_id=UUID(title.ids["portalab"]) if title and title.ids.get("portalab") else None,
            ),
            technical_context=context,
            requester=requester,
            trusted=True,
        )
        async with self.database.unit_of_work() as uow:
            uow.session.add(
                TicketLink(
                    ticket_id=ticket.id,
                    service_id=service_id,
                    external_id=issue.external_id,
                    external_resolved=False,  # its state is brought in next, as a change
                    external_updated_at=issue.updated_at,
                    synced_at=utc_now(self.clock),
                )
            )
        return ticket.id

    async def _messages_in(self, ticket_id: UUID, issue: ExternalIssue, service_id: UUID, bridge: Any) -> int:
        later = list(issue.comments[1:])  # the first message is the report itself: the description
        if not later:
            return 0
        async with self.database.session() as session:
            known = set(
                (
                    await session.execute(
                        select(TicketCommentLink.external_id).where(
                            TicketCommentLink.service_id == service_id,
                            TicketCommentLink.external_id.in_([c.external_id for c in later]),
                        )
                    )
                ).scalars()
            )
        count = 0
        for message in later:
            if message.external_id in known or not message.message.strip():
                continue
            author = unwrap(await bridge.member_of(service_id, message.author)) if message.author else None
            body = (
                message.message.strip() if author else f"{message.author_name or 'Seerr'} : {message.message}"
            )
            await self._write_message(ticket_id, author, body[:20000], service_id, message.external_id)
            count += 1
        return count

    async def _write_message(
        self, ticket_id: UUID, author: UUID | None, body: str, service_id: UUID, external_id: str
    ) -> None:
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            ticket = await session.get(Ticket, ticket_id, with_for_update=True)
            if ticket is None:
                return
            comment = TicketComment(
                ticket_id=ticket.id, author_id=author, body=body, internal=False, created_at=now
            )
            session.add(comment)
            await session.flush()
            session.add(
                TicketCommentLink(comment_id=comment.id, service_id=service_id, external_id=external_id)
            )
            ticket.version, ticket.updated_at = ticket.version + 1, now
            seq = await self.tickets._history(
                session,
                ticket,
                "comment_added",
                None,
                {"comment": str(comment.id), "internal": False, "via": "seerr"},
            )
            await self.tickets._event(session, ticket, "ticket.updated", seq)
            await _mark_synced(session, ticket.id, now)
            requester, assignee, number, title = (
                ticket.requester_id,
                ticket.assignee_id,
                ticket.number,
                ticket.title,
            )
        told = {"number": number, "title": title, "quote": excerpt(body)}
        if requester is not None and requester != author:
            await self.tickets.notifier.send(
                STATUS,
                "support:notify.comment",
                requester,
                f"ticket:{ticket_id}:{seq}:comment",
                told,
                f"/support/tickets/{ticket_id}",
            )
        await self.tickets.tell_assignee(
            Principal(user_id=author, channel="system"),
            ticket_id,
            assignee,
            "support:notify.comment",
            seq,
            "comment",
            told,
            besides=requester,
        )

    async def _state_in(self, ticket_id: UUID, issue: ExternalIssue, service_id: UUID) -> int:
        """Resolved or reopened in Seerr since the last pass: the ticket follows (closed, it stays so)."""
        async with self.database.session() as session:
            link = await session.get(TicketLink, ticket_id)
            ticket = await session.get(Ticket, ticket_id)
        if link is None or ticket is None or link.external_resolved == issue.resolved:
            return 0
        moved = False
        if ticket.closed_at is None and (ticket.resolved_at is not None) != issue.resolved:
            moved = await self._move(ticket, resolve=issue.resolved)
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(TicketLink, ticket_id, with_for_update=True)
            if row is not None:
                row.external_resolved = issue.resolved
                row.external_updated_at = issue.updated_at
                row.synced_at = utc_now(self.clock)
        return int(moved)

    async def _move(self, ticket: Ticket, *, resolve: bool) -> bool:
        """The ticket's own workflow, by a transition to a resolved state (or a reopening), as the team."""
        _, workflow = await self.tickets.definitions.workflow(ticket.workflow_key, ticket.workflow_version)
        moves = [t for t in workflow.transitions if ticket.state in t.from_states and "staff" in t.who]
        if resolve:
            kinds = {s.key for s in workflow.states if s.kind == "resolved"}
            moves = [t for t in moves if t.to in kinds]
        else:
            moves = [t for t in moves if t.reopen]
        if not moves:
            return False
        move = min(moves, key=lambda t: (t.comment_required, t.key != ("resolve" if resolve else "reopen")))
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            row = await session.get(Ticket, ticket.id, with_for_update=True)
            if row is None or row.state != ticket.state:
                return False
            target = workflow.state(move.to)
            if target is None:
                return False
            previous = row.state
            row.state = target.key
            row.version, row.updated_at = row.version + 1, now
            if target.kind == "resolved":
                row.resolved_at = now
            if move.reopen:
                row.resolved_at = row.closed_at = None
            seq = await self.tickets._history(
                session,
                row,
                "transition",
                None,
                {"from": previous, "to": row.state, "transition": move.key, "via": "seerr"},
            )
            await self.tickets._event(session, row, "ticket.state_changed", seq)
            if move.reopen:
                await self.tickets._event(session, row, "ticket.reopened", seq)
            if target.kind == "resolved":
                await self.tickets._event(session, row, "ticket.resolved", seq)
            await _mark_synced(session, row.id, now)
            requester, number, title = row.requester_id, row.number, row.title
        await self.tickets.notifier.send(
            STATUS,
            "support:notify.state",
            requester,
            f"ticket:{ticket.id}:{seq}:state",
            {"number": number, "state": target.label, "title": title, "previous": previous, "quote": ""},
            f"/support/tickets/{ticket.id}",
        )
        return True

    # --- portal → Seerr ----------------------------------------------------------------------------------
    async def _push(
        self,
        service_id: UUID,
        provider: Any,
        bridge: Any,
        media_type: str,
        since: datetime,
        report: SyncReport,
    ) -> None:
        async with self.database.session() as session:
            linked = select(TicketLink.ticket_id)
            fresh = list(
                (
                    await session.execute(
                        select(Ticket)
                        .where(
                            Ticket.type_key == media_type,
                            Ticket.media_id.is_not(None),
                            Ticket.source != "seerr",
                            Ticket.created_at >= since,
                            Ticket.closed_at.is_(None),
                            Ticket.id.not_in(linked),
                        )
                        .order_by(Ticket.created_at)
                        .limit(PUSH_BATCH)
                    )
                ).scalars()
            )
            unsent = (
                select(TicketComment.id)
                .where(
                    TicketComment.ticket_id == Ticket.id,
                    TicketComment.internal.is_(False),
                    TicketComment.id.not_in(select(TicketCommentLink.comment_id)),
                )
                .exists()
            )
            done = or_(Ticket.resolved_at.is_not(None), Ticket.closed_at.is_not(None))
            changed = list(
                (
                    await session.execute(
                        select(Ticket, TicketLink)
                        .join(TicketLink, TicketLink.ticket_id == Ticket.id)
                        .where(
                            TicketLink.service_id == service_id,
                            ~TicketLink.external_id.startswith(NOT_THERE),
                            or_(unsent, done != TicketLink.external_resolved),
                        )
                        .order_by(Ticket.updated_at)
                        .limit(PUSH_BATCH)
                    )
                ).all()
            )
        for ticket in fresh:
            try:
                report.reported += await self._report(ticket, service_id, provider, bridge)
            except Exception:
                report.failed += 1
                log.warning(
                    "a ticket was not reported to Seerr", extra={"fields": {"ticket": str(ticket.id)}}
                )
        for ticket, link in changed:
            try:
                report.messages_out += await self._messages_out(ticket, link, service_id, provider, bridge)
                report.states += await self._state_out(ticket.id, link.external_id, provider)
            except Exception:
                report.failed += 1
                log.warning(
                    "a ticket's change was not sent to Seerr", extra={"fields": {"ticket": str(ticket.id)}}
                )

    async def _name(self, user: UUID | None) -> str:
        if user is None:
            return ""
        try:
            providers = self.capabilities.system_providers(DIRECTORY)
            summary = await providers[0].provider.get_user_summary(user) if providers else None
        except Exception:
            return ""
        return str(summary.display_name or "") if summary else ""

    async def _report(self, ticket: Ticket, service_id: UUID, provider: Any, bridge: Any) -> int:
        title = unwrap(await bridge.ids_of(ticket.media_id)) if ticket.media_id else None
        external: ExternalIssue | None = None
        if title is not None:
            account = (
                unwrap(await bridge.account_of(service_id, ticket.requester_id))
                if ticket.requester_id
                else None
            )
            external = unwrap(
                await provider.report(
                    title.kind,
                    title.ids,
                    issue_kind_of(ticket),
                    ticket.description.strip() or ticket.title,
                    account,
                    season=title.season,
                    episode=title.episode,
                    signed=await self._name(ticket.requester_id),
                )
            )
        async with self.database.unit_of_work() as uow:
            uow.session.add(
                TicketLink(
                    ticket_id=ticket.id,
                    service_id=service_id,
                    external_id=external.external_id if external else f"{NOT_THERE}{ticket.id}"[:64],
                    external_resolved=external.resolved if external else False,
                    external_updated_at=external.updated_at if external else None,
                    synced_at=utc_now(self.clock),
                )
            )
        return int(external is not None)

    async def _messages_out(
        self, ticket: Ticket, link: TicketLink, service_id: UUID, provider: Any, bridge: Any
    ) -> int:
        async with self.database.session() as session:
            sent = select(TicketCommentLink.comment_id)
            messages = list(
                (
                    await session.execute(
                        select(TicketComment)
                        .where(
                            TicketComment.ticket_id == ticket.id,
                            TicketComment.internal.is_(False),
                            TicketComment.id.not_in(sent),
                        )
                        .order_by(TicketComment.created_at)
                    )
                ).scalars()
            )
        count = 0
        for message in messages:
            account = (
                unwrap(await bridge.account_of(service_id, message.author_id)) if message.author_id else None
            )
            external = unwrap(
                await provider.comment(
                    link.external_id, message.body, account, signed=await self._name(message.author_id)
                )
            )
            async with self.database.session() as session:
                taken = set(
                    (
                        await session.execute(
                            select(TicketCommentLink.external_id).where(
                                TicketCommentLink.service_id == service_id
                            )
                        )
                    ).scalars()
                )
            new = [c for c in external.comments[1:] if c.external_id not in taken]
            same = [c for c in new if message.body.strip()[:80] in c.message]
            new = same or new
            if new:
                async with self.database.unit_of_work() as uow:
                    uow.session.add(
                        TicketCommentLink(
                            comment_id=message.id, service_id=service_id, external_id=new[-1].external_id
                        )
                    )
            count += 1
        return count

    async def _state_out(self, ticket_id: UUID, external_id: str, provider: Any) -> int:
        async with self.database.session() as session:
            ticket = await session.get(Ticket, ticket_id)
            link = await session.get(TicketLink, ticket_id)
        if ticket is None or link is None:
            return 0
        resolved = ticket.resolved_at is not None or ticket.closed_at is not None
        if resolved == link.external_resolved:
            return 0
        external = unwrap(await provider.set_resolved(external_id, resolved, None))
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(TicketLink, ticket_id, with_for_update=True)
            if row is not None:
                row.external_resolved = resolved
                row.external_updated_at = external.updated_at
        return 1


async def _link_by_external(session: AsyncSession, service_id: UUID, external_id: str) -> TicketLink | None:
    return (
        await session.execute(
            select(TicketLink).where(
                TicketLink.service_id == service_id, TicketLink.external_id == external_id
            )
        )
    ).scalar_one_or_none()


async def _mark_synced(session: AsyncSession, ticket_id: UUID, now: datetime) -> None:
    """What the sync itself wrote on a ticket is not a change to send back."""
    link = await session.get(TicketLink, ticket_id, with_for_update=True)
    if link is not None:
        link.synced_at = now


def _uuid(value: str) -> bool:
    try:
        UUID(value)
    except (TypeError, ValueError):
        return False
    return True


__all__: Sequence[str] = ("IssueSync", "SyncReport", "issue_kind_of")
