"""Issue 679: how each play of a Plex server is streamed (``/status/sessions``) — as the file is, repackaged
or converted (``TranscodeSession``), by the graphics card or not, with which codecs, quality and bandwidth,
and from where.

While a play is converted, its session tells what is *sent*: the file's own quality is read on the title. The
place of a public address is asked of plex.tv, which knows it already (the player signs in there).
"""

import asyncio
import time
from collections.abc import Mapping, Sequence
from contextlib import suppress
from typing import Any
from urllib.parse import quote

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import PORTAL_PLAYER, TechnicalStream
from portalab.capabilities.media.playing import (
    Handling,
    Network,
    Place,
    PlayDetails,
    PlayedTrack,
    coordinate,
    country_code,
    ip_of,
    is_public,
    number,
    rows,
)
from portalab.connectors.http_base import HttpConnector, safe_id
from portalab.connectors.plex.technical import stream_of

CLIENT = "portalab"
KEPT_S = 600.0  # a file does not change while it plays
_items: dict[tuple[str, str], tuple[float, Mapping[str, Any]]] = {}
HANDLINGS: dict[str, Handling] = {
    "directplay": "direct",
    "copy": "copy",
    "transcode": "transcode",
    "burn": "burn",
}


def _chosen(found: Any) -> Mapping[str, Any]:
    """The version, the part or the stream that plays: the one marked so, else the first."""
    choices = rows(found)
    return next((c for c in choices if c.get("selected")), choices[0] if choices else {})


def _stream(part: Mapping[str, Any], kind: int) -> Mapping[str, Any]:
    streams = [s for s in rows(part.get("Stream")) if number(s.get("streamType")) == kind]
    if kind == 3:  # subtitles are not always on: only those marked
        streams = [s for s in streams if s.get("selected") or s.get("decision") or s.get("burn")]
    return _chosen(streams)


def _track(stream: Mapping[str, Any], codec: Any = None) -> PlayedTrack | None:
    told: TechnicalStream | None = stream_of(stream) if stream else None
    if told is None:
        return PlayedTrack(codec=str(codec)[:40]) if codec else None
    return PlayedTrack(
        codec=told.codec or (str(codec)[:40] if codec else None),
        resolution=told.resolution,
        dynamic_range=told.dynamic_range,
        channels=told.channels,
        language=told.language,
    )


def _handling(value: Any, otherwise: Handling) -> Handling:
    return HANDLINGS.get(str(value or "").lower(), otherwise)


def _network(item: Mapping[str, Any], player: Mapping[str, Any]) -> tuple[Network, str | None]:
    own, public = ip_of(player.get("address")), ip_of(player.get("remotePublicAddress"))
    if player.get("product") == PORTAL_PLAYER:
        return "portal", own
    if player.get("relayed"):  # the address told is then the relay's
        return "relay", public or own
    place = str((item.get("Session") or {}).get("location") or "")
    local = place == "lan" if place else bool(player.get("local"))
    if local:
        return "local", own or public
    return "remote", own if is_public(own) else public or own


def details_of(item: Mapping[str, Any], title: Mapping[str, Any] | None = None) -> PlayDetails:
    """One session; ``title``: the library's own item, for what the file is when it is converted."""
    media = _chosen(item.get("Media"))
    part = _chosen(media.get("Part"))
    video, audio, subtitle = (_stream(part, kind) for kind in (1, 2, 3))
    player = item.get("Player") or {}
    job = item.get("TranscodeSession") or {}
    as_is: Handling = "copy" if job else "direct"
    picture = _handling(job.get("videoDecision") or video.get("decision"), as_is) if video else None
    sound = _handling(job.get("audioDecision") or audio.get("decision"), as_is) if audio else None
    words: Handling | None = None
    if subtitle:
        burnt = subtitle.get("burn") or job.get("subtitleDecision") == "burn"
        words = "burn" if burnt else _handling(job.get("subtitleDecision") or subtitle.get("decision"), as_is)
    converted = "transcode" in (picture, sound)

    # the file: the same version of the title, the same sound track
    versions = rows((title or {}).get("Media"))
    version = next((m for m in versions if str(m.get("id")) == str(media.get("id"))), None)
    file = _chosen((version or {}).get("Part"))
    tracks = rows(file.get("Stream"))
    file_audio = next((s for s in tracks if s.get("id") and str(s["id"]) == str(audio.get("id"))), {})
    network, address = _network(item, player)
    hardware = picture == "transcode"
    return PlayDetails(
        session_key=str(item.get("sessionKey")),
        method="transcode" if converted else "copy" if job else "direct",
        video=picture,
        audio=sound,
        subtitles=words,
        video_sent=_track(video),
        video_file=_track(_stream(file, 1), job.get("sourceVideoCodec")) if picture == "transcode" else None,
        audio_sent=_track(audio),
        audio_file=_track(file_audio, job.get("sourceAudioCodec")) if sound == "transcode" else None,
        subtitles_file=_track(subtitle),
        container=str(job.get("container") or media.get("container") or "")[:20] or None,
        bitrate=number(media.get("bitrate")),
        file_bitrate=number((version or {}).get("bitrate")) if converted else None,
        bandwidth=number((item.get("Session") or {}).get("bandwidth")),
        decoder=_engine(job, "Decoding") if hardware else None,
        encoder=_engine(job, "Encoding") if hardware else None,
        speed=_speed(job.get("speed")),
        throttled=bool(job.get("throttled")),
        app=str(player.get("product") or "")[:80] or None,
        platform=str(player.get("platform") or "")[:80] or None,
        secure=bool(player["secure"]) if "secure" in player else None,
        network=network,
        address=address,
    )


def _engine(job: Mapping[str, Any], step: str) -> str | None:
    """The graphics card's part that decodes (or encodes): « Intel (VAAPI) »."""
    key = job.get(f"transcodeHw{step}")
    return str(job.get(f"transcodeHw{step}Title") or key)[:60] if key else None


def _speed(value: Any) -> float | None:
    try:
        speed = float(value or 0)
    except (TypeError, ValueError):
        return None
    return round(speed, 1) if 0 < speed < 10_000 else None


class PlexDetails:
    def __init__(self, connector: HttpConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def details(self) -> Sequence[PlayDetails]:
        body = await self.connector.get_json(self.service, "/status/sessions")
        container = body.get("MediaContainer") if isinstance(body, Mapping) else None
        sessions = rows((container or {}).get("Metadata"))
        titles = await asyncio.gather(*(self._title(item) for item in sessions))
        return [details_of(item, title) for item, title in zip(sessions, titles, strict=True)]

    async def _title(self, item: Mapping[str, Any]) -> Mapping[str, Any] | None:
        """The library's item, for a play that is converted (a live TV programme is in no library)."""
        key = item.get("ratingKey")
        if not item.get("TranscodeSession") or item.get("live") in (1, "1", True) or not key:
            return None
        with suppress(Exception):  # the play is told all the same, without what its file is
            known, now = (str(self.service.service_id), safe_id(key)), time.monotonic()
            held = _items.get(known)
            if held is not None and now - held[0] < KEPT_S:
                return held[1]
            body = await self.connector.get_json(self.service, f"/library/metadata/{known[1]}")
            title = _chosen((body.get("MediaContainer") or {}).get("Metadata"))
            while len(_items) >= 200:
                _items.pop(next(iter(_items)))
            _items[known] = (now, title)
            return title
        return None

    async def place(self, address: str) -> Place | None:
        from portalab.connectors.plex.streaming import plex_tv

        if not is_public(ip_of(address)):
            return None
        found = await plex_tv(self.service, f"/api/v2/geoip?ip_address={quote(address)}", CLIENT)
        city, region, country = (
            str(found.get(name) or "").strip()[:80] or None for name in ("city", "subdivisions", "country")
        )
        latitude, _, longitude = str(found.get("coordinates") or "").partition(",")
        return (
            Place(
                city,
                region,
                country,
                country_code(found.get("code")),
                coordinate(latitude, 90),
                coordinate(longitude, 180),
            )
            if city or country
            else None
        )
