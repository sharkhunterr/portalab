"""Issue 679: how past plays were streamed. Tautulli keeps it for every play — the address in its history
(``get_history``), the codecs, the qualities and the conversion of each (``get_stream_data``) — so the portal
reads it there when an administrator looks, and keeps nothing itself."""

import asyncio
from collections.abc import Mapping
from datetime import UTC, date, datetime, timedelta
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import PORTAL_PLAYER, video_resolution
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
from portalab.capabilities.results import InvalidPayload, ProviderNotFound

if TYPE_CHECKING:
    from portalab.connectors.tautulli import TautulliConnector

PAGE = 500
PAGES = 4  # of one run of days: a busier one is told without its addresses
AT_ONCE = 6
GPU = "GPU"  # Tautulli only keeps that the graphics card worked, not which
HANDLINGS: dict[str, Handling] = {
    "direct play": "direct",
    "copy": "copy",
    "direct stream": "copy",
    "transcode": "transcode",
    "burn": "burn",
}


def _text(value: Any, limit: int = 40) -> str | None:
    return str(value)[:limit] if value not in (None, "") else None


def _yes(value: Any) -> bool:
    return str(value) in ("1", "True", "true")


def _handling(value: Any) -> Handling | None:
    return HANDLINGS.get(str(value or "").lower())


def _picture(data: Mapping[str, Any], sent: str) -> PlayedTrack | None:
    codec = _text(data.get(f"{sent}video_codec"))
    if codec is None:
        return None
    told = str(data.get(f"{sent}video_full_resolution") or "").lower()
    size = video_resolution(number(data.get(f"{sent}video_width")), number(data.get(f"{sent}video_height")))
    return PlayedTrack(
        codec=codec,
        resolution=size or _text(told),
        dynamic_range=_text(data.get(f"{sent}video_dynamic_range")),
    )


def _sound(data: Mapping[str, Any], sent: str) -> PlayedTrack | None:
    codec = _text(data.get(f"{sent}audio_codec"))
    if codec is None:
        return None
    return PlayedTrack(
        codec=codec,
        channels=_text(data.get(f"{sent}audio_channels")),
        language=_text(data.get(f"{sent}audio_language"), 60),
    )


def network_of(row: Mapping[str, Any]) -> tuple[Network | None, str | None]:
    address = ip_of(row.get("ip_address"))
    if row.get("product") == PORTAL_PLAYER:
        return "portal", address
    if _yes(row.get("relayed")):
        return "relay", address
    where = str(row.get("location") or "")
    if where in ("lan", "wan"):
        return "local" if where == "lan" else "remote", address
    return (None if address is None else "remote" if is_public(address) else "local"), address


def details_of(ref: str, data: Mapping[str, Any], row: Mapping[str, Any]) -> PlayDetails:
    """A play: its stream's data, and its line of the history."""
    picture, sound = (
        _handling(data.get("stream_video_decision")),
        _handling(data.get("stream_audio_decision")),
    )
    words = _handling(data.get("stream_subtitle_decision")) if _yes(data.get("subtitles")) else None
    whole = {picture, sound, _handling(data.get("stream_container_decision"))}
    converted = "transcode" in (picture, sound)
    network, address = network_of(row)
    hardware = picture == "transcode"
    return PlayDetails(
        session_key=ref,
        method="transcode" if converted else "copy" if whole & {"copy", "transcode"} else "direct",
        video=picture,
        audio=sound,
        subtitles=words,
        video_sent=_picture(data, "stream_"),
        video_file=_picture(data, "") if hardware else None,
        audio_sent=_sound(data, "stream_"),
        audio_file=_sound(data, "") if sound == "transcode" else None,
        subtitles_file=PlayedTrack(
            codec=_text(data.get("subtitle_codec")), language=_text(data.get("subtitle_language"), 60)
        )
        if words
        else None,
        container=_text(data.get("stream_container") or data.get("container"), 20),
        bitrate=number(data.get("stream_bitrate") or data.get("bitrate")),
        file_bitrate=number(data.get("bitrate")) if converted else None,
        decoder=GPU if hardware and _yes(data.get("transcode_hw_decoding")) else None,
        encoder=GPU if hardware and _yes(data.get("transcode_hw_encoding")) else None,
        app=_text(row.get("product"), 80),
        platform=_text(row.get("platform"), 80),
        secure=_yes(row["secure"]) if row.get("secure") not in (None, "") else None,
        network=network,
        address=address,
    )


def runs_of(days: set[date]) -> list[tuple[date, date]]:
    """Days as runs of days that follow one another: the first and the last of each."""
    runs: list[tuple[date, date]] = []
    for day in sorted(days):
        if runs and day - runs[-1][1] <= timedelta(days=1):
            runs[-1] = (runs[-1][0], day)
        else:
            runs.append((day, day))
    return runs


class TautulliDetails:
    def __init__(self, connector: "TautulliConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def played(self, plays: Mapping[str, datetime]) -> dict[str, PlayDetails]:
        """How these plays were streamed, by their row in Tautulli's history (with when each began); one it
        no longer has is left out."""
        wanted = {ref: at for ref, at in plays.items() if ref.isdigit()}
        if not wanted:
            return {}
        gate = asyncio.Semaphore(AT_ONCE)

        async def stream(ref: str) -> Mapping[str, Any]:
            async with gate:
                try:
                    data = await self.connector.command(self.service, "get_stream_data", row_id=ref)
                except (InvalidPayload, ProviderNotFound):  # one play it cannot tell: the others are
                    return {}
                return data if isinstance(data, Mapping) else {}

        async def lines(first: date, last: date) -> dict[str, Mapping[str, Any]]:
            async with gate:
                return await self._lines(first, last, set(wanted))

        # Tautulli counts its days in its own time zone, unknown here: a day more on each side
        margin = timedelta(days=1)
        days = {at.astimezone(UTC).date() + shift for at in wanted.values() for shift in (-margin, margin)}
        days |= {at.astimezone(UTC).date() for at in wanted.values()}
        refs = list(wanted)
        streams, histories = await asyncio.gather(
            asyncio.gather(*(stream(ref) for ref in refs)),
            asyncio.gather(*(lines(first, last) for first, last in runs_of(days))),
        )
        told = {ref: row for history in histories for ref, row in history.items()}
        return {
            ref: details_of(ref, data, told.get(ref, {}))
            for ref, data in zip(refs, streams, strict=True)
            if data or ref in told
        }

    async def _lines(self, first: date, last: date, wanted: set[str]) -> dict[str, Mapping[str, Any]]:
        found: dict[str, Mapping[str, Any]] = {}
        for page in range(PAGES):
            data = await self.connector.command(
                self.service,
                "get_history",
                after=first.isoformat(),
                before=last.isoformat(),
                grouping=0,
                include_activity=0,
                order_column="date",
                order_dir="desc",
                start=page * PAGE,
                length=PAGE,
            )
            history = rows(data.get("data") if isinstance(data, Mapping) else data)
            found |= {ref: r for r in history if (ref := str(r.get("id") or r.get("row_id"))) in wanted}
            if len(history) < PAGE:
                break
        return found

    async def place(self, address: str) -> Place | None:
        """Tautulli asks plex.tv, which knows the address already: the player signs in there."""
        if not is_public(ip_of(address)):
            return None
        try:
            found = await self.connector.command(self.service, "get_geoip_lookup", ip_address=address)
        except (ConnectionError, InvalidPayload):
            # it answers « HTTP 400 » for an address plex.tv did not place (or did not want to, asked too
            # fast): no outage — its other calls go on
            return None
        if not isinstance(found, Mapping):
            return None
        city, region, country = (_text(found.get(name), 80) for name in ("city", "region", "country"))
        return (
            Place(
                city,
                region,
                country,
                country_code(found.get("code")),
                coordinate(found.get("latitude"), 90),
                coordinate(found.get("longitude"), 180),
            )
            if city or country
            else None
        )
