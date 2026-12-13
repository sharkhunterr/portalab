"""#619 — the problems members report in Seerr and the portal's media problem tickets, kept in step both ways:
a problem reported there opens a ticket here (for the member its account is linked to, on the library title it
names), its later messages and its resolution follow; a ticket opened here is reported there as the member;
the team's public messages and resolutions go there, internal notes never; nothing comes back twice nor is
sent back where it came from; a title Seerr does not have stays here, tried once; switched off, nothing."""

from dataclasses import replace
from datetime import datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import select

from portalab.capabilities.health import SERVICE_DIRECTORY
from portalab.capabilities.media import (
    ISSUE_BRIDGE,
    ISSUES,
    ExternalIssue,
    ExternalIssueComment,
    TitleIds,
)
from portalab.capabilities.support import TicketRequest
from portalab.core.time import FixedClock
from portalab.modules.support.models import Ticket, TicketComment, TicketLink
from tests.integration.privacy.conftest import NOW
from tests.integration.support.conftest import SupportHarness

pytestmark = pytest.mark.integration

SERVICE = UUID(int=619)
ALIEN = uuid4()  # the library's « Alien »
DUNE = uuid4()  # a library title Seerr does not have


class FakeSeerr:
    """Seerr's issues, in memory — every write recorded."""

    def __init__(self, clock: FixedClock) -> None:
        self.clock = clock
        self.rows: dict[str, ExternalIssue] = {}
        self.writes: list[tuple[str, Any]] = []
        self.next = 100

    def _id(self) -> str:
        self.next += 1
        return str(self.next)

    def put(
        self,
        number: str,
        *,
        resolved: bool = False,
        messages: list[tuple[str | None, str, str]],
        at: datetime,
        reporter: str | None = "7",
    ) -> None:
        old = self.rows.get(number)
        known = list(old.comments) if old else []
        for author, name, text in messages[len(known) :]:
            known.append(ExternalIssueComment(self._id(), author, name, text, at))
        self.rows[number] = ExternalIssue(
            external_id=number,
            kind="movie",
            ids={"tmdb": "348"},
            issue_kind="subtitles",
            resolved=resolved,
            season=0,
            episode=0,
            reporter=reporter,
            reporter_name="Ursula on Seerr",
            comments=tuple(known),
            created_at=old.created_at if old else at,
            updated_at=at,
        )

    async def issues(self, since: datetime | None) -> list[ExternalIssue]:
        rows = [i for i in self.rows.values() if since is None or i.updated_at >= since]
        return sorted(rows, key=lambda i: i.updated_at, reverse=True)

    async def report(
        self,
        kind: str,
        ids: Any,
        issue_kind: str,
        message: str,
        as_account: str | None,
        *,
        season: int = 0,
        episode: int = 0,
        signed: str = "",
    ) -> ExternalIssue | None:
        self.writes.append(("report", (kind, dict(ids), issue_kind, message, as_account, signed)))
        number = self._id()
        self.put(number, messages=[(as_account, signed, message)], at=self.clock.now(), reporter=as_account)
        return self.rows[number]

    async def comment(
        self, external_id: str, message: str, as_account: str | None, *, signed: str = ""
    ) -> ExternalIssue:
        self.writes.append(("comment", (external_id, message, as_account, signed)))
        old = self.rows[external_id]
        texts = [(c.author, c.author_name, c.message) for c in old.comments]
        self.put(
            external_id,
            resolved=old.resolved,
            messages=[*texts, (as_account, signed, message)],
            at=self.clock.now(),
            reporter=old.reporter,
        )
        return self.rows[external_id]

    def page(self, external_id: str) -> str:
        return f"issues/{external_id}"

    async def set_resolved(self, external_id: str, resolved: bool, as_account: str | None) -> ExternalIssue:
        self.writes.append(("resolved", (external_id, resolved)))
        old = self.rows[external_id]
        self.rows[external_id] = replace(old, resolved=resolved, updated_at=self.clock.now())
        return self.rows[external_id]


class FakeBridge:
    def __init__(self, ursula: UUID) -> None:
        self.ursula = ursula

    async def title_of(self, kind: str, ids: Any) -> TitleIds | None:
        if ids.get("tmdb") == "348":
            return TitleIds(kind="movie", ids={"tmdb": "348", "portalab": str(ALIEN)}, title="Alien")
        return None

    async def ids_of(self, object_id: UUID) -> TitleIds | None:
        return TitleIds(kind="movie", ids={"tmdb": "348"}, title="Alien") if object_id == ALIEN else None

    async def member_of(self, service_id: UUID, account: str) -> UUID | None:
        return self.ursula if (service_id, account) == (SERVICE, "7") else None

    async def account_of(self, service_id: UUID, member: UUID) -> str | None:
        return "7" if member == self.ursula else None


@pytest.fixture
def seerr(support: SupportHarness, people: dict[str, UUID], clock: FixedClock) -> FakeSeerr:
    fake = FakeSeerr(clock)
    capabilities = support.module.capabilities
    capabilities.provide(ISSUES, fake, instance_ref=str(SERVICE), owner="test", metadata={"name": "Seerr"})
    capabilities.provide(ISSUE_BRIDGE, FakeBridge(people["ursula"]), instance_ref="media", owner="test")
    support.module.config = replace(support.module.config, seerr_sync=True)
    return fake


async def _tickets(support: SupportHarness) -> list[Ticket]:
    async with support.full.database.session() as session:
        return list((await session.execute(select(Ticket).order_by(Ticket.number))).scalars())


async def _messages(support: SupportHarness, ticket: UUID) -> list[TicketComment]:
    async with support.full.database.session() as session:
        rows = await session.execute(
            select(TicketComment).where(TicketComment.ticket_id == ticket).order_by(TicketComment.created_at)
        )
        return list(rows.scalars())


async def test_a_problem_reported_in_seerr_becomes_a_ticket_and_follows(
    support: SupportHarness, people: dict[str, UUID], seerr: FakeSeerr, clock: FixedClock
) -> None:
    before = NOW - timedelta(days=3)
    seerr.put("1", messages=[("7", "Ursula", "No French subtitles")], at=NOW + timedelta(minutes=1))
    seerr.put(
        "1",
        messages=[("7", "Ursula", "No French subtitles"), ("1", "Admin", "Looking")],
        at=NOW + timedelta(minutes=2),
    )
    seerr.put("2", resolved=True, messages=[("7", "Ursula", "Old one")], at=before)  # before: left out
    seerr.put(
        "3",
        resolved=True,
        messages=[("9", "Stranger", "Fixed already")],
        at=NOW + timedelta(minutes=5),  # resolved after the sync was switched on: brought in
        reporter="9",
    )
    clock.advance(timedelta(minutes=5))
    report = await support.module.issues.run()
    assert report is not None and report.brought_in == 2 and report.failed == 0

    first, third = await _tickets(support)
    assert first.source == "seerr" and first.media_id == ALIEN and first.type_key == "media_issue"
    assert first.requester_id == people["ursula"] and first.description == "No French subtitles"
    assert "Alien" in first.title
    assert [m.body for m in await _messages(support, first.id)] == ["Admin : Looking"]
    assert third.requester_id is None and third.resolved_at is not None  # resolved there: resolved here
    assert third.description == "Ursula on Seerr : Fixed already"  # an account linked to no member
    assert seerr.writes == []  # nothing sent back

    again = await support.module.issues.run()  # the same issues once more: nothing new, nothing sent
    assert again is not None and (again.brought_in, again.messages_in, again.states) == (0, 0, 0)
    assert seerr.writes == [] and len(await _tickets(support)) == 2

    # the team answers (an internal note stays here) and resolves; Seerr hears it
    tickets = support.module.tickets
    await tickets.comment(support.p("sam"), first.id, "Subtitles added", internal=False)
    await tickets.comment(support.p("sam"), first.id, "Was missing in Bazarr", internal=True)
    await tickets.transition(support.p("sam"), first.id, "resolve")
    clock.advance(timedelta(minutes=2))
    await support.module.issues.run()
    kinds = [w[0] for w in seerr.writes]
    assert kinds == ["comment", "resolved"]
    assert seerr.writes[0][1][1] == "Subtitles added" and seerr.writes[0][1][2] is None  # sam has no account
    assert seerr.writes[0][1][3]  # signed with the team member's name
    assert seerr.writes[1][1] == ("1", True)

    # Ursula reopens it in Seerr and says why: the ticket reopens, her message is hers
    old = seerr.rows["1"]
    texts = [(c.author, c.author_name, c.message) for c in old.comments]
    clock.advance(timedelta(minutes=2))
    seerr.put(
        "1", resolved=False, messages=[*texts, ("7", "Ursula", "Still missing on episode 2")], at=clock.now()
    )
    clock.advance(timedelta(minutes=1))
    writes = len(seerr.writes)
    await support.module.issues.run()
    reopened = next(t for t in await _tickets(support) if t.id == first.id)
    assert reopened.resolved_at is None
    last = (await _messages(support, first.id))[-1]
    assert last.author_id == people["ursula"] and last.body == "Still missing on episode 2"
    assert len(seerr.writes) == writes  # nothing echoed back


async def test_a_ticket_opened_here_is_reported_in_seerr_as_the_member(
    support: SupportHarness, people: dict[str, UUID], seerr: FakeSeerr, clock: FixedClock
) -> None:
    await support.module.issues.run()  # switched on now: tickets from now on are reported
    ursula = support.p("ursula")
    tickets = support.module.tickets
    sound = await tickets.create(
        ursula,
        TicketRequest(
            type_key="media_issue", title="Son — « Alien »", description="No sound after 1h", media_id=ALIEN
        ),
    )
    elsewhere = await tickets.create(
        ursula, TicketRequest(type_key="media_issue", title="Image — « Dune »", description="", media_id=DUNE)
    )
    await tickets.create(
        ursula, TicketRequest(type_key="question", title="How do I?", description="")
    )  # not a media
    clock.advance(timedelta(minutes=1))
    report = await support.module.issues.run()
    assert report is not None and report.reported == 1
    assert len(seerr.writes) == 1 and seerr.writes[0][0] == "report"
    assert seerr.writes[0][1][:5] == ("movie", {"tmdb": "348"}, "audio", "No sound after 1h", "7")
    async with support.full.database.session() as session:
        links = {r.ticket_id: r.external_id for r in (await session.execute(select(TicketLink))).scalars()}
    assert links[sound.id].isdigit() and links[elsewhere.id].startswith("-")  # Seerr has no « Dune »
    assert await support.module.issues.elsewhere(elsewhere.id) is None  # not there: no page to open

    clock.advance(timedelta(minutes=3))
    await support.module.issues.run()  # its own report read back: no new ticket, no new message
    assert len(seerr.writes) == 1 and len(await _tickets(support)) == 3
    assert await _messages(support, sound.id) == []


class FakeDirectory:
    def __init__(self, link: str | None) -> None:
        self.link = link

    async def services(self) -> list[Any]:
        return []

    async def service(self, service_id: str) -> Any:
        return SimpleNamespace(name="Seerr", link=self.link) if service_id == str(SERVICE) else None


async def test_a_ticket_kept_in_step_tells_its_page_in_seerr(
    support: SupportHarness, seerr: FakeSeerr, clock: FixedClock
) -> None:
    seerr.put("1", messages=[("7", "Ursula", "No French subtitles")], at=NOW + timedelta(minutes=1))
    clock.advance(timedelta(minutes=2))
    await support.module.issues.run()
    (ticket,) = await _tickets(support)
    sync = support.module.issues
    capabilities = support.module.capabilities
    for registration in capabilities.system_providers(SERVICE_DIRECTORY):
        capabilities.withdraw(SERVICE_DIRECTORY, registration.instance_ref)
    assert await sync.elsewhere(ticket.id) is None  # no directory: no address to open it by

    directory = FakeDirectory("https://requests.example/")
    capabilities.provide(SERVICE_DIRECTORY, directory, instance_ref="connectors", owner="test")
    assert await sync.elsewhere(ticket.id) == {
        "service": "Seerr",
        "reference": "1",
        "url": "https://requests.example/issues/1",
    }
    directory.link = None  # an internal address only: nothing offered
    assert await sync.elsewhere(ticket.id) is None

    alone = await support.module.tickets.create(
        support.p("ursula"),
        TicketRequest(type_key="question", title="How do I?", description=""),
    )
    assert await sync.elsewhere(alone.id) is None  # not kept in step


async def test_switched_off_nothing_moves(
    support: SupportHarness, people: dict[str, UUID], seerr: FakeSeerr
) -> None:
    support.module.config = replace(support.module.config, seerr_sync=False)
    seerr.put("1", messages=[("7", "Ursula", "x")], at=NOW)
    assert await support.module.issues.run() is None
    assert await _tickets(support) == [] and seerr.writes == []


async def test_without_a_type_for_media_reports_nothing_is_brought_in(
    support: SupportHarness, people: dict[str, UUID], seerr: FakeSeerr
) -> None:
    from sqlalchemy import update

    from portalab.modules.support.models import TicketType

    async with support.full.database.unit_of_work() as uow:
        await uow.session.execute(update(TicketType).values(media=False))
    seerr.put("1", messages=[("7", "Ursula", "x")], at=NOW)
    assert await support.module.issues.run() is None
    assert await _tickets(support) == []
