"""Issue 679: how each play of a Jellyfin server is streamed (``/Sessions``): its play method, what it is
converted to (``TranscodingInfo``) and by what, the file's own streams, and the viewer's address. The address
is told as it is: nothing says where it is without sending it to a third party."""

from collections.abc import Mapping, Sequence
from typing import Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import video_resolution
from portalab.capabilities.media.playing import (
    Handling,
    Place,
    PlayDetails,
    PlayedTrack,
    ip_of,
    is_public,
    number,
    rows,
)
from portalab.capabilities.results import InvalidPayload
from portalab.connectors.http_base import HttpConnector
from portalab.connectors.jellyfin.technical import stream_of


def _file(streams: list[Mapping[str, Any]], kind: str, index: Any) -> PlayedTrack | None:
    """The stream that plays: the one the session names, else the default one, else the first."""
    found = [s for s in streams if s.get("Type") == kind]
    if kind == "Subtitle":
        found = [s for s in found if index is not None and s.get("Index") == index]
    chosen = next((s for s in found if index is not None and s.get("Index") == index), None)
    chosen = chosen or next((s for s in found if s.get("IsDefault")), found[0] if found else None)
    told = stream_of(chosen) if chosen else None
    if told is None:
        return None
    return PlayedTrack(told.codec, told.resolution, told.dynamic_range, told.channels, told.language)


def _kbps(value: Any) -> int | None:
    bits = number(value)
    return bits // 1000 if bits else None


def _hardware(job: Mapping[str, Any]) -> str | None:
    kind = str(job.get("HardwareAccelerationType") or "").lower()
    return None if kind in ("", "none") else kind.upper()[:60]


def details_of(session: Mapping[str, Any]) -> PlayDetails:
    item, state = session.get("NowPlayingItem") or {}, session.get("PlayState") or {}
    job = session.get("TranscodingInfo") or {}
    streams = rows(item.get("MediaStreams"))
    video = _file(streams, "Video", None)
    audio = _file(streams, "Audio", state.get("AudioStreamIndex"))
    subtitle = _file(streams, "Subtitle", state.get("SubtitleStreamIndex"))
    method = str(state.get("PlayMethod") or "")
    as_is: Handling = "direct" if method == "DirectPlay" or not (job or method) else "copy"
    converting = as_is != "direct" and bool(job)
    picture: Handling = "transcode" if converting and job.get("IsVideoDirect") is False else as_is
    sound: Handling = "transcode" if converting and job.get("IsAudioDirect") is False else as_is
    burnt = "SubtitleCodecNotSupported" in (job.get("TranscodeReasons") or []) and picture == "transcode"
    sent_video, sent_audio = video, audio
    if picture == "transcode":
        size = video_resolution(number(job.get("Width")), number(job.get("Height")))
        sent_video = PlayedTrack(codec=str(job.get("VideoCodec") or "")[:40] or None, resolution=size)
    if sound == "transcode":
        channels = number(job.get("AudioChannels"))
        sent_audio = PlayedTrack(
            codec=str(job.get("AudioCodec") or "")[:40] or None,
            channels=str(channels) if channels else None,
            language=audio.language if audio else None,
        )
    converted = "transcode" in (picture, sound)
    address = ip_of(session.get("RemoteEndPoint"))
    engine = _hardware(job) if picture == "transcode" else None
    file_bitrate = sum(_kbps(s.get("BitRate")) or 0 for s in streams) or None
    sent = _kbps(job.get("Bitrate")) if converted else None
    return PlayDetails(
        session_key=str(session.get("Id")),
        method="transcode" if converted else "copy" if as_is == "copy" else "direct",
        video=picture if video else None,
        audio=sound if audio or job.get("AudioCodec") else None,
        subtitles=("burn" if burnt else as_is) if subtitle else None,
        video_sent=sent_video if video else None,
        video_file=video if picture == "transcode" else None,
        audio_sent=sent_audio,
        audio_file=audio if sound == "transcode" else None,
        subtitles_file=subtitle,
        container=str((job.get("Container") if converting else None) or item.get("Container") or "")[:20]
        or None,
        bitrate=sent or (None if converted else file_bitrate),
        file_bitrate=file_bitrate if converted else None,
        decoder=engine,
        encoder=engine,
        app=str(session.get("Client") or "")[:80] or None,
        network=None if address is None else "remote" if is_public(address) else "local",
        address=address,
    )


class JellyfinDetails:
    def __init__(self, connector: HttpConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def details(self) -> Sequence[PlayDetails]:
        sessions = await self.connector.get_json(self.service, "/Sessions", ActiveWithinSeconds=120)
        if not isinstance(sessions, list):
            raise InvalidPayload("unexpected /Sessions payload")
        return [details_of(session) for session in rows(sessions) if session.get("NowPlayingItem")]

    async def place(self, address: str) -> Place | None:
        return None
