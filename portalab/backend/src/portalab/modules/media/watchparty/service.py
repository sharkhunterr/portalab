"""Spec 033: watch parties — a member gathers members and household profiles to choose together, by swiping,
a film or a series of the libraries to watch at the screening time, when the party closes.

Every answer is the acting user's (a household profile when one is active). A party is told only to its
participants; nobody learns another's vote on a title before it is a match or the party is closed."""

from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.household import CAPABILITY as HOUSEHOLD
from portalab.capabilities.identity_directory import CAPABILITY as DIRECTORY
from portalab.capabilities.identity_directory import MEMBERS
from portalab.capabilities.notifications import NOTIFY, CommunicationRequest, Users
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.authz_port import Principal
from portalab.core.db import Database
from portalab.core.errors import BadRequest, Conflict, Forbidden, NotFound
from portalab.core.event_port import EventPublisher, SubjectRef
from portalab.core.time import Clock, utc_now
from portalab.core.visibility_port import OwnerOnlyVisibility, Redacted, VisibilityFilter
from portalab.modules.media.events import WATCHPARTY_CLOSED, WATCHPARTY_FINISHED, WATCHPARTY_MATCHED
from portalab.modules.media.models import (
    MediaObject,
    ObjectMetadata,
    WatchParty,
    WatchPartyMember,
    WatchPartyTitle,
    WatchPartyVote,
)
from portalab.modules.media.permissions import MEDIA_WATCHPARTY
from portalab.modules.media.providers.insight_widgets import details, posters
from portalab.modules.media.restrictions import TitleGate
from portalab.modules.media.watchparty import rules
from portalab.modules.media.watchparty.library import Library

CATEGORY = "media.watchparty"
MEMBER_LISTING = "member_listing"  # the community's datum for « shown in the members directory » (021)
PROGRESSION = "progression"  # owned by gamification (013): « public » or « anonymous » in the community
ACTIVE = ("invited", "joined")
CLOSED_SHOWN = 20  # the last closed or cancelled parties kept in « my parties »


def me_of(principal: Principal) -> UUID:
    user = principal.acting_for or principal.user_id
    if user is None:
        raise Forbidden("Only a member takes part in a watch party.")
    return user


@dataclass(frozen=True, slots=True)
class Invitable:
    members: list[dict[str, Any]]
    profiles: list[dict[str, Any]]


class WatchParties:
    def __init__(
        self,
        database: Database,
        events: EventPublisher,
        capabilities: CapabilityRegistry,
        gate: TitleGate,
        *,
        visibility: VisibilityFilter | None = None,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.events = events
        self.capabilities = capabilities
        self.gate = gate
        self.library = Library(database, gate)
        self.visibility = visibility or OwnerOnlyVisibility()
        self.clock = clock

    # --- who -----------------------------------------------------------------------------------------------
    def _provider(self, name: str) -> Any:
        providers = self.capabilities.system_providers(name)
        return providers[0].provider if providers else None

    async def household_of(self, me: UUID) -> tuple[UUID, frozenset[UUID]]:
        """My household's master and its members (the master and every profile); a member alone: itself."""
        household = self._provider(HOUSEHOLD)
        if household is None:
            return me, frozenset({me})
        try:
            owner = await household.owner_of(me) or me
            return owner, frozenset({owner, *await household.profiles_of(owner)})
        except Exception:
            return me, frozenset({me})

    async def _hidden(self) -> frozenset[UUID]:
        household = self._provider(HOUSEHOLD)
        if household is None:
            return frozenset()
        try:
            return frozenset(await household.hidden())
        except Exception:
            return frozenset()

    async def _listed(self, viewer: Principal, member: UUID) -> bool:
        try:
            result = await self.visibility.filter(  # type: ignore[call-arg]
                viewer, member, MEMBER_LISTING, None, True, surface="listing"
            )
        except TypeError:
            result = await self.visibility.filter(viewer, member, MEMBER_LISTING, None, True)
        return not isinstance(result, Redacted)

    async def _named(self, viewer: Principal, member: UUID) -> bool:
        """Issue 527: as in the members directory (issues 347, 443), an anonymous member (progression kept
        to themself, a dispatched profile its master shows anonymously) is never found nor invited by name."""
        if member == (viewer.acting_for or viewer.user_id):
            return True
        result = await self.visibility.filter(viewer, member, PROGRESSION, None, True)
        return not isinstance(result, Redacted)

    async def _invitable(self, viewer: Principal, member: UUID) -> bool:
        return await self._listed(viewer, member) and await self._named(viewer, member)

    async def names(self, users: Iterable[UUID]) -> dict[UUID, str]:
        directory = self._provider(DIRECTORY)
        out: dict[UUID, str] = {}
        for user in set(users):
            summary = None
            if directory is not None:
                with suppress(Exception):
                    summary = await directory.get_user_summary(user)
            out[user] = (summary.display_name if summary is not None else None) or "?"
        return out

    async def invitable(self, viewer: Principal, query: str | None = None) -> Invitable:
        """The members I can see in the community (not those of my household) and my household's profiles."""
        me = me_of(viewer)
        _, mine = await self.household_of(me)
        hidden = await self._hidden()
        listing = self._provider(MEMBERS)
        members: list[dict[str, Any]] = []
        if listing is not None:
            page = await listing.active_members(query=(query or "").strip()[:80] or None, limit=30)
            for entry in page.items:
                if entry.id in mine or entry.id in hidden or not await self._invitable(viewer, entry.id):
                    continue
                members.append({"id": entry.id, "display_name": entry.display_name})
        names = await self.names(mine - {me})
        profiles = [{"id": p, "display_name": names[p]} for p in sorted(mine - {me}, key=lambda p: names[p])]
        return Invitable(members=members, profiles=profiles)

    async def _check_invitees(
        self, viewer: Principal, members: Sequence[UUID], profiles: Sequence[UUID]
    ) -> tuple[list[UUID], list[UUID]]:
        me = me_of(viewer)
        _, mine = await self.household_of(me)
        hidden = await self._hidden()
        members = [m for m in dict.fromkeys(members) if m != me]
        profiles = [p for p in dict.fromkeys(profiles) if p != me]
        for profile in profiles:
            if profile not in mine:
                raise BadRequest(
                    "Only your household's profiles join as profiles.", code="watchparty.invitee"
                )
        listing = self._provider(MEMBERS)
        directory = self._provider(DIRECTORY)
        for member in members:
            if member in mine or member in hidden:
                raise BadRequest("This member cannot be invited.", code="watchparty.invitee")
            summary = await directory.get_user_summary(member) if directory is not None else None
            if summary is None or not summary.is_active or listing is None:
                raise BadRequest("This member cannot be invited.", code="watchparty.invitee")
            if not await self._invitable(viewer, member):
                raise BadRequest("This member cannot be invited.", code="watchparty.invitee")
        if len(members) + len(profiles) + 1 > rules.MAX_PARTICIPANTS:
            raise BadRequest("Too many participants.", code="watchparty.invitee")
        return members, profiles

    # --- the pool ------------------------------------------------------------------------------------------
    async def _blocked(self, users: Iterable[UUID]) -> frozenset[UUID]:
        out: set[UUID] = set()
        for user in set(users):
            out |= await self.gate.blocked(user)
        return frozenset(out)

    async def _kept(self, kind: str, filters: rules.Filters, people: Iterable[UUID]) -> list[UUID]:
        """The titles the filters keep, narrowed by ``people``'s restrictions and history — issue 527: only
        those joining from the start (the creator and their household's profiles); an invited member's
        restrictions apply when they accept, never their history, so that comparing the counts with and
        without someone tells nothing of what they saw nor of a child's age limit."""
        people = list(set(people))
        blocked = await self._blocked(people)
        kept = [
            c.id
            for c in await self.library.candidates(kind)
            if c.id not in blocked and rules.keeps(filters, c)
        ]
        if not filters.include_seen:
            seen = await self.library.seen_by_all(kind, people, kept)
            kept = [k for k in kept if k not in seen]
        return kept

    async def facets(self, kind: str) -> dict[str, Any]:
        _kind(kind)
        return await self.library.facets(kind)

    async def preview(
        self,
        viewer: Principal,
        kind: str,
        raw_filters: Mapping[str, Any] | None,
        members: Sequence[UUID] = (),
        profiles: Sequence[UUID] = (),
    ) -> int:
        me = me_of(viewer)
        _kind(kind)
        filters = rules.Filters.parse(raw_filters)
        members, profiles = await self._check_invitees(viewer, members, profiles)
        return len(await self._kept(kind, filters, [me, *profiles]))

    # --- creating ------------------------------------------------------------------------------------------
    async def create(
        self,
        viewer: Principal,
        *,
        kind: str,
        raw_filters: Mapping[str, Any] | None,
        deck_size: int,
        rule_min: int | None,
        screening_at: datetime,
        members: Sequence[UUID] = (),
        profiles: Sequence[UUID] = (),
    ) -> UUID:
        me = me_of(viewer)
        now = utc_now(self.clock)
        _kind(kind)
        filters = rules.Filters.parse(raw_filters)
        rules.check_deck_size(deck_size)
        rules.check_screening(screening_at, now)
        members, profiles = await self._check_invitees(viewer, members, profiles)
        rules.check_rule(rule_min, 1 + len(members) + len(profiles))
        kept = await self._kept(kind, filters, [me, *profiles])
        if len(kept) < rules.POOL_MIN:
            raise BadRequest(
                "Too few titles match: widen the filters.",
                code="watchparty.too_few",
                extensions={"count": len(kept)},
            )
        party = WatchParty(
            creator_id=me,
            kind=kind,
            filters=filters.dump(),
            deck_size=deck_size,
            rule_min=rule_min,
            screening_at=screening_at,
            state="open",
            reminded=False,
            created_at=now,
            updated_at=now,
        )
        async with self.database.unit_of_work() as uow:
            session = uow.session
            session.add(party)
            await session.flush()
            for object_id in rules.draw(kept, deck_size, str(party.id)):
                session.add(WatchPartyTitle(party_id=party.id, object_id=object_id))
            session.add(_member(party.id, me, "joined", None, now))
            for profile in profiles:
                session.add(_member(party.id, profile, "joined", me, now))
            for member in members:
                session.add(_member(party.id, member, "invited", None, now))
            party_id = party.id
        names = await self.names([me])
        await self._notify(
            members,
            "invited",
            party_id,
            {"name": names[me], "kind": kind, "at": screening_at.isoformat()},
            dedup=f"invited:{party_id}",
        )
        return party_id

    # --- reading -------------------------------------------------------------------------------------------
    async def _party(
        self, session: AsyncSession, party_id: UUID, me: UUID
    ) -> tuple[WatchParty, WatchPartyMember]:
        party = await session.get(WatchParty, party_id)
        member = await session.get(WatchPartyMember, (party_id, me))
        # issue 527: who declined or left sees the party no more (its titles were never gated for them)
        if party is None or member is None or member.state not in ACTIVE:
            raise NotFound("No such watch party.", code="watchparty.not_found")
        return party, member

    async def _shown(self, me: UUID, kind: str, ids: Sequence[UUID]) -> dict[UUID, dict[str, Any]]:
        """Issue 527: the cards of these titles my restrictions allow — gated when read, whatever happened
        since the pool was drawn (an invitation not answered yet, a profile's restrictions tightened)."""
        blocked = await self.gate.blocked(me)
        return await self.cards(kind, [i for i in ids if i not in blocked])

    async def _joined(self, session: AsyncSession, party_id: UUID) -> list[UUID]:
        rows = await session.execute(
            select(WatchPartyMember.user_id).where(
                WatchPartyMember.party_id == party_id, WatchPartyMember.state == "joined"
            )
        )
        return list(rows.scalars())

    async def _pool(self, session: AsyncSession, party_id: UUID) -> list[WatchPartyTitle]:
        rows = await session.execute(
            select(WatchPartyTitle).where(
                WatchPartyTitle.party_id == party_id, WatchPartyTitle.withdrawn.is_(False)
            )
        )
        return list(rows.scalars())

    async def _answered(self, session: AsyncSession, party_id: UUID, user: UUID) -> set[UUID]:
        rows = await session.execute(
            select(WatchPartyVote.object_id)
            .join(
                WatchPartyTitle,
                (WatchPartyTitle.party_id == WatchPartyVote.party_id)
                & (WatchPartyTitle.object_id == WatchPartyVote.object_id),
            )
            .where(
                WatchPartyVote.party_id == party_id,
                WatchPartyVote.user_id == user,
                WatchPartyTitle.withdrawn.is_(False),
            )
        )
        return set(rows.scalars())

    async def _likes(self, session: AsyncSession, party_id: UUID, joined: Sequence[UUID]) -> Counter[UUID]:
        if not joined:
            return Counter()
        rows = await session.execute(
            select(WatchPartyVote.object_id, func.count())
            .where(
                WatchPartyVote.party_id == party_id,
                WatchPartyVote.liked.is_(True),
                WatchPartyVote.user_id.in_(joined),
            )
            .group_by(WatchPartyVote.object_id)
        )
        return Counter({object_id: int(count) for object_id, count in rows.all()})

    async def cards(self, kind: str, ids: Sequence[UUID]) -> dict[UUID, dict[str, Any]]:
        """What a card shows of each title: poster, year, genres, overview, rating, length, age."""
        if not ids:
            return {}
        facts = await details(self.database, ids)
        images = await posters(self.database, ids)
        known = {c.id: c for c in await self.library.candidates(kind)}
        async with self.database.session() as session:
            titles = await _titles(session, ids)
            described = {
                object_id: data or {}
                for object_id, data in (
                    await session.execute(
                        select(ObjectMetadata.object_id, ObjectMetadata.data).where(
                            ObjectMetadata.object_id.in_(list(ids)), ObjectMetadata.status == "found"
                        )
                    )
                ).all()
            }
        out: dict[UUID, dict[str, Any]] = {}
        for object_id in ids:
            fact, candidate = facts.get(object_id, {}), known.get(object_id)
            data = described.get(object_id, {})
            out[object_id] = {
                "id": object_id,
                "kind": kind,
                "title": titles.get(object_id, "?"),
                "year": fact.get("year"),
                "image_id": images.get(object_id),
                "genres": fact.get("genres") or [],
                "overview": fact.get("overview"),
                "rating": fact.get("rating"),
                "runtime": candidate.runtime if candidate else None,
                "seasons": candidate.seasons if candidate else None,
                "age": candidate.age if candidate else None,
                # the metadata's own pictures (finer than the library's): poster, backdrop, first roles
                "poster": _ref(data.get("poster")),
                "backdrop": _ref(data.get("backdrop")),
                "cast": _cast(data.get("people")),
            }
        return out

    async def mine(self, viewer: Principal) -> list[dict[str, Any]]:
        me = me_of(viewer)
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(WatchParty, WatchPartyMember)
                    .join(WatchPartyMember, WatchPartyMember.party_id == WatchParty.id)
                    .where(WatchPartyMember.user_id == me, WatchPartyMember.state.in_(("invited", "joined")))
                    .order_by(WatchParty.screening_at.desc())
                )
            ).all()
            opened = sorted((r for r in rows if r[0].state == "open"), key=lambda r: r[0].screening_at)
            ended = [r for r in rows if r[0].state != "open"][:CLOSED_SHOWN]
            return [await self._summary(session, party, member) for party, member in [*opened, *ended]]

    async def _summary(
        self, session: AsyncSession, party: WatchParty, member: WatchPartyMember
    ) -> dict[str, Any]:
        pool = await self._pool(session, party.id)
        answered = await self._answered(session, party.id, member.user_id)
        counts: dict[str, int] = {
            state: int(count)
            for state, count in (
                await session.execute(
                    select(WatchPartyMember.state, func.count())
                    .where(WatchPartyMember.party_id == party.id)
                    .group_by(WatchPartyMember.state)
                )
            ).all()
        }
        matches = sum(1 for t in pool if t.matched_at is not None)
        names = await self.names([party.creator_id])
        chosen = (
            (await self._shown(member.user_id, party.kind, [party.chosen_id])).get(party.chosen_id)
            if party.chosen_id
            else None
        )
        return {
            "id": party.id,
            "kind": party.kind,
            "state": party.state,
            "screening_at": party.screening_at,
            "creator": {"id": party.creator_id, "display_name": names[party.creator_id]},
            "me": {
                "id": member.user_id,
                "state": member.state,
                "answered": len(answered),
                "total": len(pool),
                "finished": member.finished_at is not None,
            },
            "participants": int(counts.get("joined", 0)),
            "invited": int(counts.get("invited", 0)),
            "matches": matches,
            "chosen": chosen,
        }

    async def view(self, viewer: Principal, party_id: UUID) -> dict[str, Any]:
        me = me_of(viewer)
        async with self.database.session() as session:
            party, member = await self._party(session, party_id, me)
            summary = await self._summary(session, party, member)
            people = (
                (
                    await session.execute(
                        select(WatchPartyMember)
                        .where(WatchPartyMember.party_id == party_id)
                        .order_by(WatchPartyMember.created_at)
                    )
                )
                .scalars()
                .all()
            )
            pool = await self._pool(session, party_id)
            joined = [p.user_id for p in people if p.state == "joined"]
            likes = await self._likes(session, party_id, joined)
        names = await self.names(p.user_id for p in people)
        _, mine = await self.household_of(me)
        matched = sorted(
            (t for t in pool if t.matched_at is not None), key=lambda t: (-(likes[t.object_id]), t.matched_at)
        )
        ids = [t.object_id for t in matched]
        result_ids: list[UUID] = []
        if party.result:
            result_ids = [
                UUID(x["id"]) for x in [*party.result.get("matches", []), *party.result.get("closest", [])]
            ]
        cards = await self._shown(me, party.kind, list(dict.fromkeys([*ids, *result_ids])))
        out = summary | {
            "rule_min": party.rule_min,
            "deck_size": party.deck_size,
            "filters": party.filters,
            "can_manage": party.creator_id == me and party.state == "open",
            # « Pass the phone »: my household's profiles that take part (their turn on this device)
            "household": [
                p.user_id for p in people if p.state == "joined" and p.user_id in mine and p.user_id != me
            ],
            "participants_list": [
                {
                    "id": p.user_id,
                    "display_name": names[p.user_id],
                    "state": p.state,
                    "finished": p.finished_at is not None,
                    "profile": p.via is not None,
                }
                for p in people
                if p.state in ("invited", "joined")
            ],
            "match_list": [
                {"card": cards[t.object_id], "likes": likes[t.object_id], "matched_at": t.matched_at}
                for t in matched
                if t.object_id in cards
            ],
            "result": None,
        }
        if party.result:
            out["result"] = {
                "nobody": bool(party.result.get("nobody")),
                "matches": [
                    {"card": cards[UUID(x["id"])], "likes": x["likes"]}
                    for x in party.result.get("matches", [])
                    if UUID(x["id"]) in cards
                ],
                "closest": [
                    {"card": cards[UUID(x["id"])], "likes": x["likes"]}
                    for x in party.result.get("closest", [])
                    if UUID(x["id"]) in cards
                ],
            }
        return out

    async def deck(self, viewer: Principal, party_id: UUID) -> dict[str, Any]:
        me = me_of(viewer)
        blocked = await self.gate.blocked(me)  # issue 527: restrictions tightened since joining
        async with self.database.session() as session:
            party, member = await self._party(session, party_id, me)
            if member.state != "joined":
                raise Forbidden("Join the party to swipe.", code="watchparty.not_joined")
            pool = [t for t in await self._pool(session, party_id) if t.object_id not in blocked]
            answered = await self._answered(session, party_id, me) & {t.object_id for t in pool}
        left = [t for t in rules.order_for((t.object_id for t in pool), party_id, me) if t not in answered]
        cards = await self.cards(party.kind, left) if party.state == "open" else {}
        return {
            "total": len(pool),
            "answered": len(answered),
            "cards": [cards[t] for t in left if t in cards],
        }

    # --- swiping -------------------------------------------------------------------------------------------
    async def vote(self, viewer: Principal, party_id: UUID, object_id: UUID, liked: bool) -> dict[str, Any]:
        me = me_of(viewer)
        now = utc_now(self.clock)
        matched: list[tuple[UUID, int]] = []
        finished_now = False
        blocked = await self.gate.blocked(me)  # issue 527: restrictions tightened since joining
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party, member = await self._party(session, party_id, me)
            _open(party)
            if member.state != "joined":
                raise Forbidden("Join the party to swipe.", code="watchparty.not_joined")
            title = await session.get(WatchPartyTitle, (party_id, object_id))
            if title is None or title.withdrawn or object_id in blocked:
                raise NotFound("This title is not in the party.", code="watchparty.not_in_pool")
            existing = await session.get(WatchPartyVote, (party_id, me, object_id))
            if existing is None:
                session.add(
                    WatchPartyVote(party_id=party_id, user_id=me, object_id=object_id, liked=liked, at=now)
                )
            else:
                existing.liked, existing.at = liked, now
            await session.flush()
            matched = await self._evaluate(session, party, [object_id], now)
            pool = [t for t in await self._pool(session, party_id) if t.object_id not in blocked]
            answered = await self._answered(session, party_id, me) & {t.object_id for t in pool}
            if member.finished_at is None and len(answered) >= len(pool):
                member.finished_at = now
                member.updated_at = now
                finished_now = True
                await self.events.publish(
                    session,
                    WATCHPARTY_FINISHED,
                    {"party": str(party_id), "titles": len(pool)},
                    occurred_at=now,
                    subject=SubjectRef("user", str(me)),
                    source="media",
                    dedup_key=f"{WATCHPARTY_FINISHED}:{party_id}:{me}",
                )
            joined = await self._joined(session, party_id)
            kind = party.kind
        await self._announce(party_id, kind, matched, joined)
        match = None
        if matched:
            cards = await self.cards(kind, [matched[0][0]])
            match = {"card": cards[matched[0][0]], "likes": matched[0][1], "matched_at": now}
        return {
            "answered": len(answered),
            "total": len(pool),
            "finished": finished_now or len(answered) >= len(pool),
            "match": match,
        }

    async def undo(self, viewer: Principal, party_id: UUID) -> UUID:
        me = me_of(viewer)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party, member = await self._party(session, party_id, me)
            _open(party)
            last = (
                await session.execute(
                    select(WatchPartyVote)
                    .where(WatchPartyVote.party_id == party_id, WatchPartyVote.user_id == me)
                    .order_by(WatchPartyVote.at.desc())
                    .limit(1)
                )
            ).scalar_one_or_none()
            if last is None:
                raise NotFound("Nothing to undo.", code="watchparty.nothing_to_undo")
            title = await session.get(WatchPartyTitle, (party_id, last.object_id))
            if title is not None and title.matched_at is not None and last.liked:
                raise Conflict("That vote made a match: it stays.", code="watchparty.undo_match")
            object_id = last.object_id
            await session.delete(last)
            if member.finished_at is not None:
                member.finished_at = None
        return object_id

    async def _evaluate(
        self, session: AsyncSession, party: WatchParty, object_ids: Sequence[UUID] | None, now: datetime
    ) -> list[tuple[UUID, int]]:
        """The titles that just reached the rule (``object_ids``: only these), marked matched for good."""
        joined = await self._joined(session, party.id)
        likes = await self._likes(session, party.id, joined)
        pool = await self._pool(session, party.id)
        out = []
        for title in pool:
            if title.matched_at is not None or (object_ids is not None and title.object_id not in object_ids):
                continue
            if rules.is_match(likes[title.object_id], party.rule_min, len(joined)):
                title.matched_at = now
                out.append((title.object_id, likes[title.object_id]))
                await self.events.publish(
                    session,
                    WATCHPARTY_MATCHED,
                    {"party": str(party.id), "object": str(title.object_id), "likes": likes[title.object_id]},
                    occurred_at=now,
                    subject=SubjectRef("user", str(party.creator_id)),
                    source="media",
                    dedup_key=f"{WATCHPARTY_MATCHED}:{party.id}:{title.object_id}",
                )
        return out

    async def _announce(
        self, party_id: UUID, kind: str, matched: list[tuple[UUID, int]], joined: Sequence[UUID]
    ) -> None:
        if not matched:
            return
        cards = await self.cards(kind, [m[0] for m in matched])
        for object_id, _likes in matched:
            await self._notify(
                joined,
                "matched",
                party_id,
                {"title": str(cards[object_id]["title"])[:200]},
                dedup=f"matched:{party_id}:{object_id}",
            )

    # --- joining, leaving, managing ------------------------------------------------------------------------
    async def answer(
        self, viewer: Principal, party_id: UUID, accept: bool, profiles: Sequence[UUID] = ()
    ) -> None:
        me = me_of(viewer)
        now = utc_now(self.clock)
        _, mine = await self.household_of(me)
        brought = [p for p in dict.fromkeys(profiles) if p != me]
        if any(p not in mine for p in brought):
            raise BadRequest("Only your household's profiles join with you.", code="watchparty.invitee")
        joiners = [me, *brought] if accept else []
        blocked = await self._blocked(joiners)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party, member = await self._party(session, party_id, me)
            _open(party)
            if member.state != "invited":
                raise Conflict("This invitation was already answered.", code="watchparty.answered")
            member.state = "joined" if accept else "declined"
            member.updated_at = now
            for profile in brought if accept else []:
                existing = await session.get(WatchPartyMember, (party_id, profile))
                if existing is None:
                    session.add(_member(party_id, profile, "joined", me, now))
                elif existing.state != "joined":
                    existing.state, existing.via, existing.updated_at = "joined", me, now
            if blocked:
                await session.execute(
                    update(WatchPartyTitle)
                    .where(WatchPartyTitle.party_id == party_id, WatchPartyTitle.object_id.in_(blocked))
                    .values(withdrawn=True)
                )
                if party.chosen_id in blocked:
                    party.chosen_id = None  # issue 527: « the one » withdrawn is chosen no more
            await session.flush()
            matched = await self._evaluate(session, party, None, now)
            joined = await self._joined(session, party_id)
            creator, kind = party.creator_id, party.kind
        names = await self.names([me])
        await self._notify(
            [creator],
            "answered",
            party_id,
            {"name": names[me], "accepted": "yes" if accept else "no"},
            dedup=f"answered:{party_id}:{me}",
        )
        await self._announce(party_id, kind, matched, joined)

    async def leave(self, viewer: Principal, party_id: UUID) -> None:
        me = me_of(viewer)
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party, member = await self._party(session, party_id, me)
            _open(party)
            if party.creator_id == me:
                raise Conflict("The creator cancels the party instead.", code="watchparty.creator_leaves")
            member.state = "left" if member.state == "joined" else "declined"
            member.updated_at = now
            await session.flush()
            matched = await self._evaluate(session, party, None, now)
            joined = await self._joined(session, party_id)
            kind = party.kind
        await self._announce(party_id, kind, matched, joined)

    async def _manage(self, session: AsyncSession, party_id: UUID, me: UUID) -> WatchParty:
        party, _ = await self._party(session, party_id, me)
        if party.creator_id != me:
            raise Forbidden("Only the party's creator does this.", code="watchparty.not_creator")
        _open(party)
        return party

    async def add(
        self, viewer: Principal, party_id: UUID, members: Sequence[UUID], profiles: Sequence[UUID]
    ) -> None:
        me = me_of(viewer)
        now = utc_now(self.clock)
        members, profiles = await self._check_invitees(viewer, members, profiles)
        blocked = await self._blocked(profiles)
        fresh: list[UUID] = []
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party = await self._manage(session, party_id, me)
            count = (
                await session.execute(
                    select(func.count()).where(
                        WatchPartyMember.party_id == party_id, WatchPartyMember.state.in_(ACTIVE)
                    )
                )
            ).scalar_one()
            if count + len(members) + len(profiles) > rules.MAX_PARTICIPANTS:
                raise BadRequest("Too many participants.", code="watchparty.invitee")
            for user, state, via in [
                *((m, "invited", None) for m in members),
                *((p, "joined", me) for p in profiles),
            ]:
                existing = await session.get(WatchPartyMember, (party_id, user))
                if existing is None:
                    session.add(_member(party_id, user, state, via, now))
                elif existing.state in ("declined", "left"):
                    existing.state, existing.via, existing.updated_at = state, via, now
                else:
                    continue
                if state == "invited":
                    fresh.append(user)
            if blocked:
                await session.execute(
                    update(WatchPartyTitle)
                    .where(WatchPartyTitle.party_id == party_id, WatchPartyTitle.object_id.in_(blocked))
                    .values(withdrawn=True)
                )
                if party.chosen_id in blocked:
                    party.chosen_id = None  # issue 527: « the one » withdrawn is chosen no more
            kind, at = party.kind, party.screening_at
        names = await self.names([me])
        await self._notify(
            fresh,
            "invited",
            party_id,
            {"name": names[me], "kind": kind, "at": at.isoformat()},
            dedup=f"invited:{party_id}",
        )

    async def change(
        self,
        viewer: Principal,
        party_id: UUID,
        *,
        screening_at: datetime | None = None,
        chosen_id: UUID | None = None,
    ) -> None:
        me = me_of(viewer)
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party = await self._manage(session, party_id, me)
            if chosen_id is not None:
                title = await session.get(WatchPartyTitle, (party_id, chosen_id))
                if title is None or title.matched_at is None or title.withdrawn:
                    raise BadRequest("« The one » is one of the matches.", code="watchparty.not_a_match")
                party.chosen_id = chosen_id
            moved = screening_at is not None and screening_at != party.screening_at
            if screening_at is not None:
                party.screening_at = rules.check_screening(screening_at, now)
                if moved:
                    party.reminded = False
            party.updated_at = now
            joined = await self._joined(session, party_id)
        if moved and screening_at is not None:
            await self._notify(
                [u for u in joined if u != me],
                "moved",
                party_id,
                {"at": screening_at.isoformat()},
                dedup=f"moved:{party_id}:{screening_at.isoformat()}",
            )

    async def close_with(self, viewer: Principal, party_id: UUID, chosen_id: UUID) -> None:
        await self.change(viewer, party_id, chosen_id=chosen_id)
        await self._close(party_id)

    async def cancel(self, viewer: Principal, party_id: UUID) -> None:
        me = me_of(viewer)
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party = await self._manage(session, party_id, me)
            party.state, party.closed_at, party.updated_at = "cancelled", now, now
            people = list(
                (
                    await session.execute(
                        select(WatchPartyMember.user_id).where(
                            WatchPartyMember.party_id == party_id, WatchPartyMember.state.in_(ACTIVE)
                        )
                    )
                ).scalars()
            )
        await self._notify(
            [u for u in people if u != me], "cancelled", party_id, {}, dedup=f"cancelled:{party_id}"
        )

    # --- the screening -------------------------------------------------------------------------------------
    async def _close(self, party_id: UUID) -> bool:
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            session = uow.session
            party = await session.get(WatchParty, party_id, with_for_update=True)
            if party is None or party.state != "open":
                return False
            joined = await self._joined(session, party_id)
            pool = await self._pool(session, party_id)
            likes = await self._likes(session, party_id, joined)
            ratings = {c.id: c.rating for c in await self.library.candidates(party.kind)}
            titles = await _titles(session, [t.object_id for t in pool])
            tallies = [
                rules.Tally(
                    t.object_id,
                    titles.get(t.object_id, ""),
                    likes[t.object_id],
                    ratings.get(t.object_id),
                    t.matched_at is not None,
                )
                for t in pool
            ]
            outcome = rules.result(tallies, party.chosen_id, len(joined))
            party.result = {
                "nobody": outcome.nobody,
                "matches": [{"id": str(t.id), "likes": t.likes} for t in outcome.matches],
                "closest": [{"id": str(t.id), "likes": t.likes} for t in outcome.closest],
            }
            if outcome.chosen is None and outcome.matches:
                party.chosen_id = outcome.matches[0].id
            party.state, party.closed_at, party.updated_at = "closed", now, now
            voters = set(
                (
                    await session.execute(
                        select(WatchPartyVote.user_id).where(
                            WatchPartyVote.party_id == party_id, WatchPartyVote.user_id.in_(joined)
                        )
                    )
                ).scalars()
            )
            for user in voters:
                await self.events.publish(
                    session,
                    WATCHPARTY_CLOSED,
                    {
                        "party": str(party_id),
                        "matched": bool(outcome.matches),
                        "matches": len(outcome.matches),
                    },
                    occurred_at=now,
                    subject=SubjectRef("user", str(user)),
                    source="media",
                    dedup_key=f"{WATCHPARTY_CLOSED}:{party_id}:{user}",
                )
            chosen = party.chosen_id
            kind = party.kind
        title = ""
        if chosen is not None:
            title = str((await self.cards(kind, [chosen]))[chosen]["title"])[:200]
        await self._notify(
            joined,
            "closed",
            party_id,
            {"title": title, "outcome": "match" if title else ("nobody" if outcome.nobody else "closest")},
            dedup=f"closed:{party_id}",
        )
        return True

    async def tick(self) -> dict[str, int]:
        """Every minute: the two-hour reminder to those still swiping, titles gone from the libraries
        marked, and the parties whose screening time came closed."""
        now = utc_now(self.clock)
        reminded = closed = 0
        async with self.database.unit_of_work() as uow:
            session = uow.session
            due = list(
                (
                    await session.execute(
                        select(WatchParty).where(
                            WatchParty.state == "open",
                            WatchParty.reminded.is_(False),
                            WatchParty.screening_at <= now + rules.REMIND_BEFORE,
                            WatchParty.screening_at > now,
                        )
                    )
                ).scalars()
            )
            late: dict[UUID, list[UUID]] = {}
            for party in due:
                party.reminded = True
                late[party.id] = list(
                    (
                        await session.execute(
                            select(WatchPartyMember.user_id).where(
                                WatchPartyMember.party_id == party.id,
                                WatchPartyMember.state.in_(ACTIVE),
                                WatchPartyMember.finished_at.is_(None),
                            )
                        )
                    ).scalars()
                )
            await session.execute(
                update(WatchPartyTitle)
                .where(
                    WatchPartyTitle.unavailable.is_(False),
                    WatchPartyTitle.party_id.in_(select(WatchParty.id).where(WatchParty.state == "open")),
                    WatchPartyTitle.object_id.in_(
                        select(MediaObject.id).where(MediaObject.available.is_(False))
                    ),
                )
                .values(unavailable=True)
            )
            ending = list(
                (
                    await session.execute(
                        select(WatchParty.id).where(
                            WatchParty.state == "open", WatchParty.screening_at <= now
                        )
                    )
                ).scalars()
            )
        for party_id, users in late.items():
            if users:
                await self._notify(users, "reminder", party_id, {}, dedup=f"reminder:{party_id}")
                reminded += 1
        for party_id in ending:
            if await self._close(party_id):
                closed += 1
        return {"reminded": reminded, "closed": closed}

    async def calendar(self, viewer: Principal, start: datetime, end: datetime) -> list[dict[str, Any]]:
        me = me_of(viewer)
        async with self.database.session() as session:
            rows = (
                (
                    await session.execute(
                        select(WatchParty)
                        .join(WatchPartyMember, WatchPartyMember.party_id == WatchParty.id)
                        .where(
                            WatchPartyMember.user_id == me,
                            WatchPartyMember.state.in_(ACTIVE),
                            WatchParty.state != "cancelled",
                            WatchParty.screening_at >= start,
                            WatchParty.screening_at <= end,
                        )
                    )
                )
                .scalars()
                .all()
            )
        out = []
        for party in rows:
            chosen = (
                (await self._shown(me, party.kind, [party.chosen_id])).get(party.chosen_id)
                if party.chosen_id
                else None
            )
            out.append({"id": party.id, "at": party.screening_at, "state": party.state, "chosen": chosen})
        return out

    # --- notifications -------------------------------------------------------------------------------------
    async def _notify(
        self, users: Iterable[UUID], what: str, party_id: UUID, params: Mapping[str, Any], *, dedup: str
    ) -> None:
        notifier = self._provider(NOTIFY)
        for user in dict.fromkeys(users):
            if notifier is None:
                return
            with suppress(Exception):  # a notice lost never breaks the party
                await notifier.send(
                    CommunicationRequest(
                        category=CATEGORY,
                        template_key=f"media:notify.watchparty.{what}",
                        audience=Users((user,)),
                        dedup_key=f"media.watchparty:{dedup}:{user}",
                        params=dict(params),
                        source="module",
                        subject_ref=f"watchparty:{party_id}",
                        required_permission=MEDIA_WATCHPARTY,
                        action_url=f"/media/watch-parties/{party_id}",
                    )
                )


def _kind(kind: str) -> None:
    if kind not in rules.KINDS:
        raise BadRequest("A party is for films or for series.", code="watchparty.kind")


def _open(party: WatchParty) -> None:
    if party.state != "open":
        raise Conflict("This party is over.", code="watchparty.closed")


def _member(party_id: UUID, user: UUID, state: str, via: UUID | None, now: datetime) -> WatchPartyMember:
    return WatchPartyMember(
        party_id=party_id, user_id=user, state=state, via=via, created_at=now, updated_at=now
    )


async def _titles(session: AsyncSession, ids: Sequence[UUID]) -> dict[UUID, str]:
    rows = await session.execute(
        select(MediaObject.id, MediaObject.title).where(MediaObject.id.in_(list(ids)))
    )
    return {object_id: title for object_id, title in rows.all()}


CAST_SHOWN = 5  # the first roles shown on a card


def _ref(value: Any) -> str | None:
    """A metadata image's reference (``/abc.jpg``), as the metadata-images route takes it."""
    return value if isinstance(value, str) and value.startswith("/") and len(value) <= 70 else None


def _cast(people: Any) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    for person in people if isinstance(people, list) else []:
        if not isinstance(person, Mapping) or person.get("department") != "cast" or not person.get("name"):
            continue
        out.append({"name": str(person["name"])[:120], "image": _ref(person.get("image"))})
        if len(out) == CAST_SHOWN:
            break
    return out
