"""How a play is streamed right now by its media server (issue 679): as the file is, repackaged or converted,
with which codecs and quality, how much of the network it takes, and from where.

Read on demand for an administrator, never polled nor stored — past plays too, where their source kept it:
the viewer's address is personal data, kept out of the database, of the events and of every ``repr`` (so of
the logs too).
"""

import ipaddress
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol, runtime_checkable

PLAYBACK_DETAILS = "media.playback_details"
PLAYED_DETAILS = "media.played_details"

#: « direct »: the file as it is; « copy »: repackaged, untouched; « transcode »: converted; « burn »:
#: subtitles drawn on the picture (which is then converted)
Handling = Literal["direct", "copy", "transcode", "burn"]
#: « portal »: Portalab's own player, which relays the stream — the address is then the portal's
Network = Literal["local", "remote", "relay", "portal"]


@dataclass(frozen=True, slots=True)
class PlayedTrack:
    """A picture, a sound or subtitles, as sent or as the file holds it."""

    codec: str | None = None
    resolution: str | None = None  # 2160p, 1080p…
    dynamic_range: str | None = None  # HDR10, Dolby Vision…
    channels: str | None = None  # 5.1, stereo…
    language: str | None = None


@dataclass(frozen=True, slots=True)
class PlayDetails:
    session_key: str  # as ``MediaPlayback.now_playing`` tells it
    method: Literal["direct", "copy", "transcode"]
    video: Handling | None = None
    audio: Handling | None = None
    subtitles: Handling | None = None
    video_sent: PlayedTrack | None = None
    video_file: PlayedTrack | None = None  # when it is not what is sent, and the server tells it
    audio_sent: PlayedTrack | None = None
    audio_file: PlayedTrack | None = None
    subtitles_file: PlayedTrack | None = None
    container: str | None = None
    bitrate: int | None = None  # kb/s, what is sent
    file_bitrate: int | None = None  # kb/s, the file's own
    bandwidth: int | None = None  # kb/s the server sets aside for this play
    # the picture converted: by which part of the graphics card (``None``: by the processor)
    decoder: str | None = None
    encoder: str | None = None
    speed: float | None = None  # 1.0: as fast as it plays
    throttled: bool = False  # far enough ahead: the conversion waits
    app: str | None = None
    platform: str | None = None
    secure: bool | None = None
    network: Network | None = None
    address: str | None = field(default=None, repr=False)


@dataclass(frozen=True, slots=True)
class Place:
    """Roughly where an address is: its provider's city, never a street."""

    city: str | None = field(default=None, repr=False)
    region: str | None = field(default=None, repr=False)
    country: str | None = None
    # issue 682: where to draw it on the world map — the provider's city too, kept to a tenth of a degree
    code: str | None = None  # the country's, ISO 3166
    latitude: float | None = field(default=None, repr=False)
    longitude: float | None = field(default=None, repr=False)


def coordinate(value: Any, limit: float) -> float | None:
    """A latitude (``limit`` 90) or a longitude (180), rounded to about ten kilometres."""
    try:
        found = float(value)
    except (TypeError, ValueError):
        return None
    return round(found, 1) if -limit <= found <= limit else None


def country_code(value: Any) -> str | None:
    text = str(value or "").strip().upper()
    return text if len(text) == 2 and text.isalpha() and text.isascii() else None


@runtime_checkable
class PlaybackDetails(Protocol):
    async def details(self) -> Sequence[PlayDetails]:
        """How each play under way on the server is streamed."""
        ...

    async def place(self, address: str) -> Place | None:
        """Where a public address is, for a server whose own service tells it; ``None`` otherwise: an
        address is never sent to someone who does not know it already."""
        ...


@runtime_checkable
class PlayedDetails(Protocol):
    async def played(self, plays: Mapping[str, datetime]) -> Mapping[str, PlayDetails]:
        """How past plays were streamed: asked by their reference in the source's own history (with when
        each began), answered by it (``session_key`` too). One it does not know is left out."""
        ...

    async def place(self, address: str) -> Place | None:
        """As ``PlaybackDetails.place``."""
        ...


def ip_of(value: Any) -> str | None:
    """An address as a server writes it (« ::ffff:10.0.0.2 », « [::1]:8096 », « 10.0.0.2:5000 ») on its own;
    ``None`` for anything else."""
    text = str(value or "").strip()
    if text.startswith("["):
        text = text[1:].partition("]")[0]
    elif text.count(":") == 1:
        text = text.partition(":")[0]
    try:
        address = ipaddress.ip_address(text.partition("%")[0])
    except ValueError:
        return None
    mapped = getattr(address, "ipv4_mapped", None)
    return str(mapped or address)


def is_public(address: str | None) -> bool:
    return address is not None and ipaddress.ip_address(address).is_global


def number(value: Any) -> int | None:
    try:
        found = int(float(value)) if value not in (None, "") else 0
    except (TypeError, ValueError, OverflowError):
        return None
    return found if found > 0 else None


def rows(value: Any) -> list[Mapping[str, Any]]:
    """The objects of a server's list, whatever it answered."""
    return [row for row in value if isinstance(row, Mapping)] if isinstance(value, list) else []
