"""``PlayerService`` (027, #2): watch a film or an episode in the portal, transcoded by its media server.

* **Which copy.** A catalog object plays from an active source item on a service that offers
  ``media.streaming`` (Plex) — a series or a season from its next episode for the member.
* **As whom.** The member's verified account on that service (``media.user_links``): their rights, resume
  points and history stay theirs. Without one, the player says so — unless the administrator lets such
  members play through the service's own account (``media.player.ownerFallback``).
* **Relayed.** Playlists, segments and subtitles go through the portal under a signed ticket
  (:mod:`.tickets`): no address or token of the service reaches the browser.
* **Quality.** Members pick among Plex's qualities, up to ``media.player.maxQuality``.
"""

import asyncio
import uuid
from collections.abc import Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass, replace
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select

from portalab.capabilities.media import (
    QUALITIES,
    STREAMING,
    PlayableItem,
    ResumePoint,
    StreamBody,
    StreamOptions,
    StreamStart,
    SubtitleCue,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.core.db import Database
from portalab.core.errors import Conflict, Forbidden, NotFound, PortalError, Unavailable
from portalab.core.event_port import EventPublisher, SubjectRef
from portalab.core.time import Clock, utc_now
from portalab.modules.media.links.household import link_holder, profiles_of
from portalab.modules.media.live_sittings import LIVE, LiveSittings
from portalab.modules.media.models import Activity, PortalStream, SourceItem, UserLink
from portalab.modules.media.player.subtitles import SubtitleFeeds
from portalab.modules.media.player.tickets import (
    LIFETIME_S,
    REMOTE_LIFETIME_S,
    Ticket,
    read,
    remote_key,
    sign,
)
from portalab.modules.media.settings import MediaConfig

PLAYABLE = ("movie", "episode", "series", "season")
STATES = ("playing", "paused", "buffering", "stopped")
TIMEOUT_S = 30.0
SEGMENT_TIMEOUT_S = 90.0
CREDITS_TIMEOUT_S = 5.0  # #101: asked as a play ends — never holds it long
CREDITS_REMEMBERED = 2000
KEPT = timedelta(days=2)  # 032: who started a stream, for its live session
# issue 440: a resume point this close to a profile's sitting in the portal is that sitting's
THEIRS_BEFORE, THEIRS_AFTER = timedelta(hours=6), timedelta(minutes=15)
THEIRS_DAYS = timedelta(days=90)


class PlayerOff(Forbidden):
    default_code = "media.player_disabled"
    default_title = "The player is turned off"


class PlayerUnlinked(Conflict):
    default_code = "media.player_unlinked"
    default_title = "Link your account on the media server first"


class PlayerDenied(Forbidden):
    default_code = "media.player_denied"
    default_title = "Your account on the media server cannot play this"


class NothingToPlay(NotFound):
    default_code = "media.player_nothing"
    default_title = "Nothing to play here"


class PlayerFailed(Unavailable):
    default_code = "media.player_unavailable"
    default_title = "The media server did not answer"


@dataclass(frozen=True, slots=True)
class Continuing:
    """027 (#23): the services' own « Continue watching » for a member — with the catalog object of each
    title — and which services and history families it speaks for (their history no longer decides)."""

    points: list[tuple[ResumePoint, UUID | None]]
    services: set[UUID]
    families: set[str]


@dataclass(frozen=True, slots=True)
class AutoTuning:
    """Issue 655: how the player's « Auto » quality moves — the administrator's profile, or their values."""

    raise_margin: int  # % of the measured throughput a higher quality may use
    lower_margin: int  # % of it the quality falls to after stalls
    hold_s: int  # seconds on a quality before a higher one is tried
    mobile_start_kbps: int  # the highest start on a phone's network


AUTO_PROFILES = {
    "careful": AutoTuning(raise_margin=60, lower_margin=70, hold_s=60, mobile_start_kbps=4_000),
    "quality": AutoTuning(raise_margin=80, lower_margin=85, hold_s=25, mobile_start_kbps=8_000),
}


def auto_tuning(config: Any) -> AutoTuning:
    profile = AUTO_PROFILES.get(config.player_auto_profile)
    if profile is not None:
        return profile
    return AutoTuning(
        raise_margin=config.player_auto_raise_margin,
        lower_margin=config.player_auto_lower_margin,
        hold_s=config.player_auto_hold_seconds,
        mobile_start_kbps=config.player_auto_mobile_start_kbps,
    )


@dataclass(frozen=True, slots=True)
class PlayerInfo:
    service_id: UUID
    service_name: str | None
    linked: bool  # played as the member's own account on the service
    item: PlayableItem
    qualities: list[str]
    cast_base_url: str | None = None  # 027 (#11): where casting devices reach the portal, when not its own
    auto: AutoTuning = AUTO_PROFILES["careful"]


async def _call[T](operation: Any, limit: float = TIMEOUT_S) -> T:
    """A provider call, its failures as the player's problems."""
    try:
        result: T = await asyncio.wait_for(operation, timeout=limit)
    except PortalError:
        raise
    except ProviderAuthError as exc:
        raise PlayerDenied("Your account on the media server cannot play this.") from exc
    except ProviderNotFound as exc:
        raise NothingToPlay("The media server has nothing to play here.") from exc
    except (TimeoutError, ConnectionError, InvalidPayload) as exc:
        raise PlayerFailed("The media server did not answer.") from exc
    return result


class PlayerService:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        config: Callable[[], MediaConfig],
        key: bytes,
        *,
        events: EventPublisher | None = None,
        clock: Clock | None = None,
        extras: Any = None,
        live: LiveSittings | None = None,
    ) -> None:
        self.database = database
        self.live = live  # issue 558: the portal's live TV sittings, kept by the player's reports
        self.capabilities = capabilities
        self.config = config
        self.key = key
        self.events = events
        self.clock = clock
        self.extras = extras  # issue 465: a title's extras, played through it
        self.feeds = SubtitleFeeds()
        self.credits: dict[UUID, float | None] = {}  # #101: where each title's end credits begin
        self.items: dict[tuple[UUID, str], bool] = {}  # issue 466: items found to belong to a title

    # --- where and as whom --------------------------------------------------------------------------------
    def _providers(self) -> dict[str, tuple[Any, str | None]]:
        try:
            registrations = self.capabilities.system_providers(STREAMING)
        except Exception:
            return {}
        return {r.instance_ref: (r.provider, r.metadata.get("name")) for r in registrations}

    def _enabled(self) -> None:
        if not self.config().player_enabled:
            raise PlayerOff("The administrator turned the player off.")

    async def _source(self, object_id: UUID) -> SourceItem:
        providers = self._providers()
        if not providers:
            raise NothingToPlay("No media server can play in the portal.")
        async with self.database.session() as session:
            rows = (
                (
                    await session.execute(
                        select(SourceItem)
                        .where(
                            SourceItem.object_id == object_id,
                            SourceItem.active.is_(True),
                            SourceItem.kind.in_(PLAYABLE),
                        )
                        .order_by(SourceItem.last_seen_at.desc())
                    )
                )
                .scalars()
                .all()
            )
        row = next((r for r in rows if str(r.service_id) in providers), None)
        if row is None:
            raise NothingToPlay("This title cannot be played in the portal.")
        return row

    async def _account(self, user: UUID, service_id: UUID) -> str | None:
        holder = await link_holder(
            self.capabilities, user
        )  # 032: a profile watches with its master's account
        async with self.database.session() as session:
            account = (
                await session.execute(
                    select(UserLink.external_user_id).where(
                        UserLink.user_id == holder,
                        UserLink.service_id == service_id,
                        UserLink.verified.is_(True),
                    )
                )
            ).scalar_one_or_none()
        if account:
            return str(account)
        if self.config().player_owner_fallback:
            return None
        raise PlayerUnlinked("Link your account on the media server to watch here.")

    async def _remember(self, user: UUID, service_id: UUID, account: str | None, item: str) -> None:
        """032: who started this stream — the live session the server reports is a household profile's when
        the profile started it (the account is its master's). Kept two days."""
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(delete(PortalStream).where(PortalStream.started_at < now - KEPT))
            uow.session.add(
                PortalStream(
                    user_id=user, service_id=service_id, account=account, item=item[:200], started_at=now
                )
            )

    def _registrations(self) -> dict[str, tuple[Any, str]]:
        """Streaming providers by service, with their connector (the history family they speak for)."""
        try:
            registrations = self.capabilities.system_providers(STREAMING)
        except Exception:
            return {}
        return {r.instance_ref: (r.provider, str(r.metadata.get("connector") or "")) for r in registrations}

    def _channel(self, service_id: UUID | str, account: str | None) -> Any:
        provider = self._providers().get(str(service_id))
        if provider is None:
            raise PlayerFailed("This media server is not available.")
        return provider[0].channel(account)

    async def credits_start(self, object_id: UUID) -> float | None:
        """#101: where a film's or an episode's end credits begin, as its media server marks them (``None``
        when it does not, or does not answer) — remembered, it is asked once per title."""
        if object_id in self.credits:
            return self.credits[object_id]
        providers = self._providers()
        if not providers:
            return None
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(SourceItem.service_id, SourceItem.external_id).where(
                        SourceItem.object_id == object_id,
                        SourceItem.active.is_(True),
                        SourceItem.kind.in_(("movie", "episode")),
                    )
                )
            ).all()
        source = next((r for r in rows if str(r.service_id) in providers), None)
        if source is None:
            return None
        try:
            item: PlayableItem = await asyncio.wait_for(
                self._channel(source.service_id, None).playable(source.external_id), timeout=CREDITS_TIMEOUT_S
            )
        except Exception:
            return None  # not remembered: asked again next time
        duration = item.duration_s or 0.0
        # the end credits: the first credits marker past the middle (an opening one does not end anything)
        starts = [m.start_s for m in item.markers if m.kind == "credits" and m.start_s >= duration / 2]
        found = min(starts) if starts else None
        if len(self.credits) >= CREDITS_REMEMBERED:
            self.credits.pop(next(iter(self.credits)))
        self.credits[object_id] = found
        return found

    def qualities(self) -> list[str]:
        keys = list(QUALITIES)
        cap = self.config().player_max_quality
        return keys[keys.index(cap) :] if cap in keys else keys

    async def _belongs(
        self, object_id: UUID, source: SourceItem, account: str | None, item: str | None
    ) -> None:
        """Issue 466: an item played through a title is the title itself, one of its episodes (of the same
        series) or one of its extras — never any other item of the media server: the title's own age rating
        and screen time are what was checked."""
        if item is None or item == source.external_id or self.items.get((object_id, item)):
            return
        channel = self._channel(source.service_id, account)
        asked: PlayableItem = await _call(channel.playable(item))
        allowed = False
        if asked.kind == "episode" and asked.series_id:
            series = source.external_id if source.kind == "series" else None
            if series is None and source.kind in ("season", "episode"):
                series = (await _call(channel.playable(source.external_id))).series_id
            allowed = asked.series_id == series
        elif asked.kind == "clip" and self.extras is not None:
            allowed = await self.extras.service_video(object_id, item)
        if not allowed:
            raise NothingToPlay("This is not part of this title.")
        if len(self.items) >= CREDITS_REMEMBERED:
            self.items.pop(next(iter(self.items)))
        self.items[(object_id, item)] = True

    # --- before playing -----------------------------------------------------------------------------------
    async def info(self, user: UUID, object_id: UUID, item: str | None = None) -> PlayerInfo:
        self._enabled()
        source = await self._source(object_id)
        account = await self._account(user, source.service_id)
        await self._belongs(object_id, source, account, item)
        playable: PlayableItem = await _call(
            self._channel(source.service_id, account).playable(item or source.external_id)
        )
        return PlayerInfo(
            service_id=source.service_id,
            service_name=self._providers()[str(source.service_id)][1],
            linked=account is not None,
            item=playable,
            qualities=self.qualities(),
            cast_base_url=self.config().player_cast_base_url.strip().rstrip("/") or None,
            auto=auto_tuning(self.config()),
        )

    async def start(
        self,
        user: UUID,
        object_id: UUID,
        item: str,
        options: StreamOptions,
        duration_s: float | None,
        *,
        remote: bool = False,
    ) -> tuple[str, str | None, StreamStart]:
        """The stream's ticket — and, for a ``remote`` device (Chromecast, AirPlay), a remote ticket its
        playlist and segments are fetched with, without a session."""
        self._enabled()
        source = await self._source(object_id)
        account = await self._account(user, source.service_id)
        allowed = self.qualities()
        if options.quality not in allowed:
            options = replace(options, quality=allowed[0])
        await self._belongs(object_id, source, account, item)
        session = uuid.uuid4().hex[:24]
        started: StreamStart = await _call(
            self._channel(source.service_id, account).start(item, options, session)
        )
        await self._remember(user, source.service_id, account, item)
        ticket = Ticket(
            user=user,
            service=source.service_id,
            account=account,
            item=item,
            session=started.session,
            # the subtitle feed only serves subtitles drawn by the player
            options=options if started.subtitles == "text" else replace(options, subtitle=None),
            duration_s=duration_s,
            expires=int(utc_now(self.clock).timestamp()) + LIFETIME_S,
        )
        remote_ticket = None
        if remote:
            expires = int(utc_now(self.clock).timestamp()) + REMOTE_LIFETIME_S
            remote_ticket = sign(remote_key(self.key), replace(ticket, expires=expires))
            await self._cast(user, object_id, source.kind, started.session)
        return sign(self.key, ticket), remote_ticket, started

    async def _cast(self, user: UUID, object_id: UUID, kind: str, session: str) -> None:
        """#103: a title sent to a casting device — an event of the member's (their achievements)."""
        if self.events is None:
            return
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await self.events.publish(
                uow.session,
                "media.cast_started",
                {
                    "object": str(object_id),
                    "kind": "movie" if kind == "movie" else "episode",
                    "session": session[:64],
                },
                occurred_at=now,
                subject=SubjectRef("user", str(user)),
                source="media",
                dedup_key=f"media.cast_started:{session[:64]}",
            )

    async def continuing(self, user: UUID, limit: int = 12) -> Continuing:
        """What the member is in the middle of, as each media server they are linked to keeps it (Plex's
        « Continue watching »): exact, at once, and empty again after « Back to zero ». A server that does
        not answer leaves the decision to the imported history."""
        providers = self._registrations()
        if not providers:
            return Continuing([], set(), set())
        if await link_holder(self.capabilities, user) != user:
            # 032: a household profile — the server's « Continue » is the shared account's (its master's
            # and the whole family's): its own sittings in the portal tell what it is in the middle of
            return Continuing([], set(), set())
        async with self.database.session() as session:
            links = (
                await session.execute(
                    select(UserLink.service_id, UserLink.external_user_id).where(
                        UserLink.user_id == user, UserLink.verified.is_(True)
                    )
                )
            ).all()
        points: list[tuple[ResumePoint, UUID]] = []
        services: set[UUID] = set()
        families: set[str] = set()
        for service_id, account in links:
            registration = providers.get(str(service_id))
            if registration is None:
                continue
            try:
                found = await asyncio.wait_for(registration[0].channel(account).continuing(limit), timeout=8)
            except Exception:  # noqa: S112 — this server's say is skipped: the history still speaks
                continue
            services.add(service_id)
            families.add(registration[1])
            points.extend((point, service_id) for point in found)
        async with self.database.session() as session:
            objects = {
                (row.service_id, row.external_id): row.object_id
                for row in (
                    await session.execute(
                        select(SourceItem).where(
                            SourceItem.service_id.in_(services or {UUID(int=0)}),
                            SourceItem.external_id.in_(
                                [p.external_id for p, _ in points]
                                + [p.series_id for p, _ in points if p.series_id]
                                or [""]
                            ),
                        )
                    )
                ).scalars()
            }
        points.sort(key=lambda p: p[0].at.timestamp() if p[0].at else 0.0, reverse=True)

        def card_of(point: ResumePoint, service: UUID) -> UUID | None:
            # an episode shows its series (its poster; its page offers the episode to resume)
            series = objects.get((service, point.series_id)) if point.series_id else None
            return series or objects.get((service, point.external_id))

        cards = [(point, card_of(point, service)) for point, service in points]
        theirs = await self._profiles_sittings(user)
        return Continuing(
            [(point, card) for point, card in cards if not _theirs(point, card, theirs)][:limit],
            services,
            families,
        )

    async def _profiles_sittings(self, user: UUID) -> list[tuple[UUID, UUID | None, Any]]:
        """Issue 440: what ``user``'s household profiles watched, read or listened to in the portal lately
        (each sitting's object, work and end) — with its account, so in its server's « Continue »."""
        profiles = await profiles_of(self.capabilities, user)
        if not profiles:
            return []
        async with self.database.session() as session:
            rows = await session.execute(
                select(Activity.object_id, Activity.work_id, Activity.stopped_at).where(
                    Activity.user_id.in_(profiles),
                    Activity.ref.like("portal:%"),
                    Activity.object_id.is_not(None),
                    Activity.started_at >= utc_now(self.clock) - THEIRS_DAYS,
                )
            )
            return [(o, w, at) for o, w, at in rows.tuples().all() if o is not None]

    async def objects_on(self, services: set[UUID], object_ids: list[UUID]) -> set[UUID]:
        """The objects among ``object_ids`` that the given services hold."""
        if not services or not object_ids:
            return set()
        async with self.database.session() as session:
            rows = await session.execute(
                select(SourceItem.object_id).where(
                    SourceItem.service_id.in_(services), SourceItem.object_id.in_(object_ids)
                )
            )
            return {r[0] for r in rows if r[0] is not None}

    async def reset(self, user: UUID, object_id: UUID, item: str | None = None) -> None:
        """« Back to zero » without playing: the member's resume point on the service is forgotten."""
        self._enabled()
        source = await self._source(object_id)
        account = await self._account(user, source.service_id)
        await self._belongs(object_id, source, account, item)
        await _call(self._channel(source.service_id, account).reset(item or source.external_id))

    # --- while playing ------------------------------------------------------------------------------------
    def ticket(self, user: UUID, token: str) -> Ticket:
        return read(self.key, token, user=user, now=utc_now(self.clock))

    async def open(self, user: UUID, token: str, path: str, stack: AsyncExitStack) -> StreamBody:
        """A playlist or segment, entered on ``stack`` (closed by the caller once relayed)."""
        ticket = self.ticket(user, token)
        channel = self._channel(ticket.service, ticket.account)
        try:
            body: StreamBody = await _call(
                stack.enter_async_context(channel.open(ticket.session, path)), SEGMENT_TIMEOUT_S
            )
        except BaseException:
            await stack.aclose()
            raise
        return body

    async def open_remote(self, token: str, path: str, stack: AsyncExitStack) -> StreamBody:
        """027 (#11): the same stream for a casting device, addressed by the remote ticket alone."""
        ticket = read(remote_key(self.key), token, user=None, now=utc_now(self.clock))
        channel = self._channel(ticket.service, ticket.account)
        try:
            body: StreamBody = await _call(
                stack.enter_async_context(channel.open(ticket.session, path)), SEGMENT_TIMEOUT_S
            )
        except BaseException:
            await stack.aclose()
            raise
        return body

    async def subtitles(self, user: UUID, token: str, at: float, *, seek: bool) -> list[SubtitleCue]:
        ticket = self.ticket(user, token)
        if ticket.options.subtitle is None:
            return []
        channel = self._channel(ticket.service, ticket.account)
        feed = self.feeds.get(
            ticket.session, lambda: channel.subtitles(ticket.item, ticket.options, ticket.session)
        )
        feed.ensure(at, seek=seek)
        return feed.window(at)

    async def report(
        self, user: UUID, token: str, state: str, position_s: float, duration_s: float | None
    ) -> None:
        ticket = self.ticket(user, token)
        if self.live is not None and ticket.item.startswith(LIVE):
            await self.live.heard(ticket.user, ticket.session, state)
        channel = self._channel(ticket.service, ticket.account)
        await _call(
            channel.report(
                ticket.item,
                ticket.session,
                state if state in STATES else "playing",
                position_s,
                duration_s or ticket.duration_s,
            )
        )

    async def image(self, user: UUID, token: str, ref: str, at_s: float | None) -> bytes:
        """A chapter's picture or a seek-bar preview of the stream's title, as the member's account."""
        ticket = self.ticket(user, token)
        channel = self._channel(ticket.service, ticket.account)
        data: bytes = await _call(channel.image(ref, at_s), 15.0)
        return data

    async def stop(self, user: UUID, token: str) -> None:
        ticket = self.ticket(user, token)
        self.feeds.close(ticket.session)
        if self.live is not None and ticket.item.startswith(LIVE):
            await self.live.closed(ticket.user, ticket.session)
        channel = self._channel(ticket.service, ticket.account)
        await _call(channel.stop(ticket.session))


def _theirs(point: ResumePoint, card: UUID | None, sittings: list[tuple[UUID, UUID | None, Any]]) -> bool:
    """Issue 440: a resume point of the shared account a household profile left there — the same title (an
    episode: its series) as its sitting in the portal, at the time it ended. The master's own later play
    moves the point on: it is the master's again."""
    if card is None:
        return False
    for object_id, work_id, ended in sittings:
        if card not in (object_id, work_id):
            continue
        if point.at is None or ended is None or ended - THEIRS_BEFORE <= point.at <= ended + THEIRS_AFTER:
            return True
    return False
