"""``media.livetv`` for Plex (issue 553): the server's Live TV — the channels of its DVR (a tuner such as
Tunarr, seen as an HDHomeRun), their guide, and a channel's stream through the universal transcoder.

* **Channels.** The DVR's enabled channel mappings (``/livetv/dvrs``): the guide's id of each channel
  (``C6.54.tunarr.com``), its number on the tuner and its name (``/media/grabbers/devices/<key>/channels``).
* **Guide.** The DVR's electronic programme guide (``/<epg>/grid``, every kind of airing at once).
* **A channel's stream.** ``POST /livetv/dvrs/<dvr>/channels/<channel>/tune`` opens a live session
  (``/livetv/sessions/<uuid>``), which the universal transcoder plays like a library item: an HLS stream
  without end, transcoded as the browser needs (a tuner's HEVC becomes H.264). It is relayed, kept alive
  and stopped through the service's ``media.streaming`` channel, as the server's own account — members'
  accounts need not have Live TV shared with them.
* **Pictures.** The logos and posters the guide refers to are served by the tuner itself (Plex's photo
  transcoder refuses other hosts): only an address read in the guide, on the tuner's own host, is fetched.
"""

import hashlib
import re
import time
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any
from urllib.parse import urlsplit

from portalab.capabilities.connector_http import ConnectorHttpClient, ConnectorHttpError
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import (
    QUALITIES,
    LiveAiring,
    LiveChannel,
    LiveTunerBusy,
    StreamOptions,
    StreamStart,
)
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import HttpConnector, safe_id
from portalab.connectors.plex.streaming import SEGMENT, TRANSCODER, PlexChannel

CHANNEL = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
LIVE_SESSION = re.compile(r"^/livetv/sessions/[A-Za-z0-9-]{8,80}$")
EPG = re.compile(r"^[A-Za-z0-9._:-]{1,120}$")
IMAGE_REF = re.compile(r"^[0-9a-f]{24}$")
IMAGES_KEPT = 2000
DVR_TTL = 300.0
_IMAGES: dict[str, dict[str, str]] = {}  # service id → {ref: the picture's address on the tuner}
_DVRS: dict[str, tuple[float, "Dvr"]] = {}


class Dvr:
    def __init__(self, key: str, epg: str, tuner: str | None, mappings: list[tuple[str, str]]) -> None:
        self.key, self.epg, self.tuner = key, epg, tuner
        self.mappings = mappings  # (the guide's id of a channel, its number on the tuner), enabled ones


def _container(document: Any) -> Mapping[str, Any]:
    if not isinstance(document, Mapping) or not isinstance(document.get("MediaContainer"), Mapping):
        raise InvalidPayload("not a Plex MediaContainer")
    container: Mapping[str, Any] = document["MediaContainer"]
    return container


def _int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _enabled(mapping: Mapping[str, Any]) -> bool:
    return str(mapping.get("enabled", "1")) in ("1", "true", "True")


class PlexLiveTv:
    def __init__(self, connector: HttpConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.line = PlexChannel(connector, service, None)  # the server's own account

    # --- the DVR -------------------------------------------------------------------------------------------
    async def _dvr(self) -> Dvr:
        key = str(self.service.service_id)
        kept = _DVRS.get(key)
        if kept and time.monotonic() - kept[0] < DVR_TTL:
            return kept[1]
        dvrs = [d for d in _container(await self.line._call("GET", "/livetv/dvrs")).get("Dvr") or [] if d]
        if not dvrs:
            raise ProviderNotFound("this server has no live TV")
        dvr = dvrs[0]
        epg = str(dvr.get("epgIdentifier") or "")
        if not EPG.match(epg):
            raise InvalidPayload("the server did not tell its guide")
        mappings: list[tuple[str, str]] = []
        tuner = None
        for device in dvr.get("Device") or []:
            tuner = tuner or device.get("uri")
            for mapping in device.get("ChannelMapping") or []:
                channel, number = mapping.get("channelKey"), mapping.get("deviceIdentifier")
                if channel and number is not None and _enabled(mapping) and CHANNEL.match(str(channel)):
                    mappings.append((str(channel), str(number)))
        found = Dvr(str(dvr.get("key")), epg, str(tuner) if tuner else None, mappings)
        _DVRS[key] = (time.monotonic(), found)
        return found

    def _image_ref(self, url: Any, dvr: Dvr) -> str | None:
        """An opaque ref for a picture of the guide — only one on the tuner's own host."""
        if not isinstance(url, str) or not dvr.tuner:
            return None
        parts, tuner = urlsplit(url), urlsplit(dvr.tuner)
        if parts.scheme not in ("http", "https") or parts.netloc != tuner.netloc:
            return None
        ref = hashlib.sha256(f"{self.service.service_id}:{url}".encode()).hexdigest()[:24]
        kept = _IMAGES.setdefault(str(self.service.service_id), {})
        if ref not in kept and len(kept) >= IMAGES_KEPT:
            kept.pop(next(iter(kept)))
        kept[ref] = url
        return ref

    # --- channels and guide --------------------------------------------------------------------------------
    async def _grid(self, dvr: Dvr, start: int, end: int) -> list[Mapping[str, Any]]:
        params = {"beginsAt<": end, "endsAt>": start}  # every kind of airing (films, episodes…) at once
        # « ./ »: the guide's id holds a colon, which a bare relative path would read as a scheme
        grid = _container(await self.line._call("GET", f"./{dvr.epg}/grid", params))
        return [m for m in grid.get("Metadata") or [] if isinstance(m, Mapping)]

    async def channels(self) -> Sequence[LiveChannel]:
        dvr = await self._dvr()
        names: dict[str, str] = {}
        devices = _container(await self.line._call("GET", "/livetv/dvrs")).get("Dvr") or []
        for device in (devices[0].get("Device") or []) if devices else []:
            listed = _container(
                await self.line._call(
                    "GET", f"/media/grabbers/devices/{safe_id(str(device.get('key')))}/channels"
                )
            )
            for channel in listed.get("DeviceChannel") or []:
                if channel.get("identifier") is not None:
                    names[str(channel["identifier"])] = str(channel.get("name") or "")[:120]
        now = int(time.time())
        logos: dict[str, str | None] = {}
        for airing in await self._grid(dvr, now, now + 60):
            for media in airing.get("Media") or []:
                channel = str(media.get("channelIdentifier") or "")
                if channel and channel not in logos:
                    logos[channel] = self._image_ref(media.get("channelThumb"), dvr)
        return [
            LiveChannel(key=channel, number=number, name=names.get(number) or number, logo=logos.get(channel))
            for channel, number in sorted(dvr.mappings, key=lambda m: (_int(m[1]) or 0, m[1]))
        ]

    async def airings(self, start: datetime, end: datetime) -> Sequence[LiveAiring]:
        dvr = await self._dvr()
        known = {channel for channel, _ in dvr.mappings}
        out: list[LiveAiring] = []
        for item in await self._grid(dvr, int(start.timestamp()), int(end.timestamp())):
            kind = item.get("type")
            season, episode = _int(item.get("parentIndex")), _int(item.get("index"))
            for media in item.get("Media") or []:
                channel = str(media.get("channelIdentifier") or "")
                begins, ends = _int(media.get("beginsAt")), _int(media.get("endsAt"))
                if channel not in known or begins is None or ends is None or ends <= begins:
                    continue
                series = item.get("grandparentTitle") if kind == "episode" else None
                out.append(
                    LiveAiring(
                        channel=channel,
                        title=str(item.get("title") or series or "?")[:300],
                        begins_at=datetime.fromtimestamp(begins, UTC),
                        ends_at=datetime.fromtimestamp(ends, UTC),
                        kind=kind if kind in ("movie", "episode") else "other",
                        series=str(series)[:300] if series else None,
                        label=f"S{season:02d}E{episode:02d}"
                        if kind == "episode" and season is not None and episode is not None
                        else None,
                        summary=str(item.get("summary") or "")[:2000] or None,
                        year=_int(item.get("year")),
                        rating=item.get("contentRating") or None,
                        image=self._image_ref(item.get("thumb") or item.get("grandparentThumb"), dvr),
                    )
                )
        out.sort(key=lambda a: (a.channel, a.begins_at))
        return out

    def tuner(self) -> "PlexLiveTv":
        """The streams and pictures, called directly — a tune is never retried nor answered from a cache."""
        return self

    # --- a channel's stream --------------------------------------------------------------------------------
    async def start(self, channel: str, options: StreamOptions, session: str) -> StreamStart:
        if not CHANNEL.match(channel):
            raise ProviderNotFound("no such channel")
        dvr = await self._dvr()
        if channel not in {c for c, _ in dvr.mappings}:
            raise ProviderNotFound("no such channel")
        tuned = _container(
            await self.line._call(
                "POST", f"/livetv/dvrs/{safe_id(dvr.key)}/channels/{channel}/tune", session=session
            )
        )
        subscription = (tuned.get("MediaSubscription") or [{}])[0]
        grab = (subscription.get("MediaGrabOperation") or [{}])[0]
        live = str((grab.get("Metadata") or {}).get("key") or "")
        if not LIVE_SESSION.match(live):
            raise LiveTunerBusy(str(tuned.get("message") or "the server could not tune the channel"))
        params: dict[str, Any] = {
            "path": live,
            "mediaIndex": 0,
            "partIndex": 0,
            "protocol": "hls",
            "fastSeek": 1,
            "directPlay": 0,
            "directStream": 1,
            "directStreamAudio": 1,
            "location": "lan",
            "session": session,
            "X-Plex-Session-Identifier": session,
        }
        cap = QUALITIES.get(options.quality)
        if cap is None:
            params.update(videoQuality=100, maxVideoBitrate=20_000, videoResolution="1920x1080")
        else:
            kbps, width, height = cap
            params.update(videoQuality=100, maxVideoBitrate=kbps, videoResolution=f"{width}x{height}")
        decision = _container(await self.line._call("GET", f"{TRANSCODER}/decision", params, session=session))
        media = ((decision.get("Metadata") or [{}])[0].get("Media") or [None])[0]
        if not isinstance(media, Mapping):
            raise ConnectionError(str(decision.get("generalDecisionText") or "the server cannot play this"))
        streams = (media.get("Part") or [{}])[0].get("Stream") or []
        video: Mapping[str, Any] = next((s for s in streams if s.get("streamType") == 1), {})
        audio: Mapping[str, Any] = next((s for s in streams if s.get("streamType") == 2), {})
        master = await self.line._text(f"{TRANSCODER}/start.m3u8", params, session)
        playlist = next(
            (ln.strip() for ln in master.splitlines() if ln.strip() and not ln.startswith("#")), ""
        )
        match = SEGMENT.match(playlist)
        if not match or match.group(1) != session:
            raise InvalidPayload("unexpected playlist from the transcoder")
        return StreamStart(
            session=session,
            playlist=playlist,
            video="copy" if video.get("decision") == "copy" else "transcode",
            audio="copy" if audio.get("decision") == "copy" else "transcode",
            subtitles="none",
            width=_int(media.get("width")),
            height=_int(media.get("height")),
            bitrate_kbps=_int(media.get("bitrate")),
            video_codec=media.get("videoCodec"),
            audio_codec=media.get("audioCodec"),
        )

    # --- pictures ------------------------------------------------------------------------------------------
    async def image(self, ref: str) -> bytes:
        url = _IMAGES.get(str(self.service.service_id), {}).get(ref) if IMAGE_REF.match(ref) else None
        dvr = await self._dvr()
        if url is None or not dvr.tuner or urlsplit(url).netloc != urlsplit(dvr.tuner).netloc:
            raise ProviderNotFound("no such picture")
        parts = urlsplit(url)
        client = ConnectorHttpClient(
            f"{parts.scheme}://{parts.netloc}",
            timeout_seconds=10,
            retries=0,
            max_response_bytes=4 * 1024 * 1024,
            transport=getattr(self.service.http, "transport", None),  # a test's fake network
        )
        try:
            response = await client.get(parts.path + (f"?{parts.query}" if parts.query else ""))
        except ConnectorHttpError as exc:
            raise ConnectionError(str(exc)) from exc
        kind = response.headers.get("content-type", "")
        if response.status_code >= 400 or not kind.startswith("image/") or not response.content:
            raise ProviderNotFound("no such picture")
        return response.content
