"""Issue 553 — live TV in the portal: the media server's channels (Plex Live TV and its tuner, Tunarr), what
they show, and a channel watched in the portal's own player, the phone app and the TV app.

* **Opened by the administrator** (``media.livetv.enabled``, off by default), for members who may play; a
  household profile held to restrictions is not offered it (a channel shows whatever it airs).
* **As the server's own account**: members' accounts need not have Live TV shared with them.
* **A ticket as a title's**: the stream is relayed, kept alive and stopped by the player's ticket routes
  (``/media/player/{ticket}/…``); its item is ``live:<channel>`` — no resume point, no history of its own.
* **The guide** is asked once a minute at most (every member's page reads the same).
"""

import asyncio
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from portalab.capabilities.media import (
    LIVE_TV,
    LiveAiring,
    LiveChannel,
    LiveTunerBusy,
    SourceUnavailable,
    StreamOptions,
    StreamStart,
    unwrap,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.core.errors import Conflict, Forbidden, NotFound, PortalError, Unavailable
from portalab.core.time import Clock, utc_now
from portalab.modules.media.live_sittings import LIVE, LiveSittings
from portalab.modules.media.player.tickets import LIFETIME_S, Ticket, sign

GUIDE_TTL = timedelta(seconds=60)
GUIDE_SPAN = timedelta(hours=8)  # the TV guide's span
AIRINGS_PER_CHANNEL = 80  # a channel of clips airs dozens an hour
TIMEOUT_S = 30.0


class LiveOff(Forbidden):
    default_code = "media.live_disabled"
    default_title = "Live TV is not open on this portal"


class LiveRestricted(Forbidden):
    default_code = "media.live_restricted"
    default_title = "Live TV is not open to this profile"


class LiveBusy(Conflict):
    default_code = "media.live_busy"
    default_title = "No tuner is free right now"


class LiveNotFound(NotFound):
    default_code = "media.live_nothing"
    default_title = "No such channel"


class LiveFailed(Unavailable):
    default_code = "media.live_unavailable"
    default_title = "The media server did not answer"


@dataclass(frozen=True, slots=True)
class LiveListing:
    channel: LiveChannel
    airings: list[LiveAiring]  # from the one on air, in order


@dataclass(frozen=True, slots=True)
class LiveGuide:
    service_id: UUID | None
    channels: list[LiveListing]
    at: datetime


async def _call(operation: Awaitable[Any], limit: float = TIMEOUT_S) -> Any:
    """A provider call — a guarded one's result unwrapped — its failures as live TV's problems."""
    try:
        return unwrap(await asyncio.wait_for(operation, timeout=limit))
    except PortalError:
        raise
    except LiveTunerBusy as exc:
        raise LiveBusy("Every tuner is in use: try again in a moment.") from exc
    except ProviderNotFound as exc:
        raise LiveNotFound("The media server has no such channel.") from exc
    except (TimeoutError, ConnectionError, InvalidPayload, ProviderAuthError, SourceUnavailable) as exc:
        raise LiveFailed("The media server did not answer.") from exc


class LiveTv:
    def __init__(
        self,
        capabilities: CapabilityRegistry,
        key: bytes,
        enabled: Callable[[], Awaitable[bool]],
        player_enabled: Callable[[], bool],
        hidden: Callable[[], Awaitable[set[str]]],
        qualities: Callable[[], list[str]],
        *,
        clock: Clock | None = None,
        sittings: LiveSittings | None = None,
    ) -> None:
        self.capabilities = capabilities
        self.sittings = sittings  # issue 558: who watches which channel now
        self.key = key  # the player's ticket key: the stream's ticket opens the player's relay
        self.enabled = enabled
        self.player_enabled = player_enabled
        self.hidden = hidden
        self.qualities = qualities
        self.clock = clock
        self._guide: LiveGuide | None = None
        self._lock = asyncio.Lock()

    def _provider(self) -> tuple[Any, UUID] | None:
        try:
            registrations = self.capabilities.system_providers(LIVE_TV)
        except Exception:
            return None
        for registration in registrations:
            try:
                return registration.provider, UUID(registration.instance_ref)
            except ValueError:
                continue
        return None

    async def opened(self) -> bool:
        return self.player_enabled() and await self.enabled()

    async def _check(self) -> tuple[Any, UUID]:
        if not await self.opened():
            raise LiveOff("The administrator has not opened live TV.")
        found = self._provider()
        if found is None:
            raise LiveNotFound("No media server offers live TV.")
        return found

    # --- the guide -----------------------------------------------------------------------------------------
    async def guide(self, *, everything: bool = False) -> LiveGuide:
        """The channels and what they show — those the administrator hides left out, unless ``everything``
        (the administrator's own list)."""
        full = await self._load()
        if everything:
            return full
        hidden = await self.hidden()
        return replace(full, channels=[c for c in full.channels if c.channel.key not in hidden])

    async def _load(self) -> LiveGuide:
        provider, service = await self._check()
        now = utc_now(self.clock)
        kept = self._guide
        if kept is not None and kept.service_id == service and now - kept.at < GUIDE_TTL:
            return kept
        async with self._lock:
            kept = self._guide
            if kept is not None and kept.service_id == service and now - kept.at < GUIDE_TTL:
                return kept
            channels: Sequence[LiveChannel] = await _call(provider.channels())
            airings: Sequence[LiveAiring] = await _call(provider.airings(now, now + GUIDE_SPAN))
            by_channel: dict[str, list[LiveAiring]] = {}
            for airing in airings:
                if airing.ends_at > now:
                    by_channel.setdefault(airing.channel, []).append(airing)
            listings = [
                LiveListing(
                    channel=channel,
                    airings=sorted(by_channel.get(channel.key, []), key=lambda a: a.begins_at)[
                        :AIRINGS_PER_CHANNEL
                    ],
                )
                for channel in channels
            ]
            self._guide = LiveGuide(service_id=service, channels=listings, at=now)
            return self._guide

    # --- a channel -----------------------------------------------------------------------------------------
    async def start(self, user: UUID, channel: str, quality: str) -> tuple[str, StreamStart]:
        provider, service = await self._check()
        if channel in await self.hidden():
            raise LiveNotFound("No such channel.")
        allowed = self.qualities()
        options = StreamOptions(quality=quality if quality in allowed else allowed[0])
        session = uuid.uuid4().hex[:24]
        started: StreamStart = await _call(provider.tuner().start(channel, options, session))
        ticket = Ticket(
            user=user,
            service=service,
            account=None,  # the server's own account
            item=f"{LIVE}{channel}",
            session=started.session,
            options=replace(options, subtitle=None),
            duration_s=None,
            expires=int(utc_now(self.clock).timestamp()) + LIFETIME_S,
        )
        if self.sittings is not None:
            await self.sittings.opened(user, started.session, channel)
        return sign(self.key, ticket), started

    async def image(self, ref: str) -> bytes:
        provider, _ = await self._check()
        try:
            data: bytes = await _call(provider.tuner().image(ref), 15.0)
        except LiveNotFound as exc:
            raise LiveNotFound("The media server has no such picture.") from exc
        return data
