"""Issue 553 — HTTP API of live TV: the channels and what they show (``GET /media/live``), a channel's stream
started (``POST /media/live/{channel}/start``: the player's ticket — its playlists, segments, keep-alive and
end go through ``/media/player/{ticket}/…`` as a title's), and the guide's pictures."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Path, Query, Response
from pydantic import BaseModel, Field

from portalab.capabilities.media import QUALITIES, LiveAiring
from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.modules.media.api.player import StreamStartOut
from portalab.modules.media.api.router import Module, _me
from portalab.modules.media.livetv import LiveNotFound, LiveRestricted
from portalab.modules.media.permissions import MEDIA_MANAGE, MEDIA_PLAY

router = APIRouter(prefix="/api/v1", tags=["media"])
Player = Annotated[Principal, require(MEDIA_PLAY)]
Manager = Annotated[Principal, require(MEDIA_MANAGE)]
CHANNEL = r"^[A-Za-z0-9._-]{1,120}$"
IMAGE_TYPES = (
    (b"\x89PNG\r\n\x1a\n", "image/png"),
    (b"\xff\xd8\xff", "image/jpeg"),
    (b"GIF8", "image/gif"),
    (b"RIFF", "image/webp"),
)


class LiveAiringOut(BaseModel):
    title: str
    begins_at: datetime
    ends_at: datetime
    kind: str
    series: str | None
    label: str | None
    summary: str | None
    year: int | None
    rating: str | None
    image: str | None


class LiveChannelOut(BaseModel):
    key: str
    number: str
    name: str
    logo: str | None
    airings: list[LiveAiringOut]  # the one on air first


class LiveGuideOut(BaseModel):
    enabled: bool
    reason: str | None = None  # « disabled », « restricted »: why there is nothing to watch
    channels: list[LiveChannelOut]
    qualities: list[str]


class LiveStartIn(BaseModel):
    quality: str = Field(default="original", max_length=20)


def _airing(airing: LiveAiring) -> LiveAiringOut:
    return LiveAiringOut(
        title=airing.title,
        begins_at=airing.begins_at,
        ends_at=airing.ends_at,
        kind=airing.kind,
        series=airing.series,
        label=airing.label,
        summary=airing.summary,
        year=airing.year,
        rating=airing.rating,
        image=airing.image,
    )


async def _restricted(principal: Principal, module: Module) -> bool:
    """A household profile held to restrictions: a channel airs whatever it airs, so not offered."""
    return await module.gate.restrictions(principal) is not None


@router.get("/media/live", response_model=LiveGuideOut)
async def live_guide(principal: Player, module: Module) -> LiveGuideOut:
    if not await module.livetv.opened():
        return LiveGuideOut(enabled=False, reason="disabled", channels=[], qualities=[])
    if await _restricted(principal, module):
        return LiveGuideOut(enabled=False, reason="restricted", channels=[], qualities=[])
    guide = await module.livetv.guide()
    return LiveGuideOut(
        enabled=True,
        channels=[
            LiveChannelOut(
                key=listing.channel.key,
                number=listing.channel.number,
                name=listing.channel.name,
                logo=listing.channel.logo,
                airings=[_airing(a) for a in listing.airings],
            )
            for listing in guide.channels
        ],
        qualities=module.player.qualities(),
    )


@router.post("/media/live/{channel}/start", response_model=StreamStartOut)
async def live_start(
    principal: Player,
    module: Module,
    body: LiveStartIn,
    channel: Annotated[str, Path(pattern=CHANNEL)],
) -> StreamStartOut:
    if await _restricted(principal, module):
        raise LiveRestricted("Live TV is not open to this profile.")
    await module.gate.check_screen(principal)  # 032: a household profile's screen time of the day
    ticket, started = await module.livetv.start(
        _me(principal), channel, body.quality if body.quality in QUALITIES else "original"
    )
    return StreamStartOut(
        ticket=ticket,
        playlist=started.playlist,
        video=started.video,
        audio=started.audio,
        subtitles=started.subtitles,
        width=started.width,
        height=started.height,
        bitrate_kbps=started.bitrate_kbps,
        video_codec=started.video_codec,
        audio_codec=started.audio_codec,
    )


@router.get("/media/live/image", response_class=Response)
async def live_image(
    principal: Player, module: Module, ref: Annotated[str, Query(pattern=r"^[0-9a-f]{24}$")]
) -> Response:
    """A channel's logo or an airing's picture, as the tuner serves it (images only)."""
    if await _restricted(principal, module):
        raise LiveRestricted("Live TV is not open to this profile.")
    data = await module.livetv.image(ref)
    kind = next((mime for magic, mime in IMAGE_TYPES if data.startswith(magic)), None)
    if kind is None:
        raise LiveNotFound("No such picture.")
    return Response(
        content=data,
        media_type=kind,
        headers={"Cache-Control": "private, max-age=3600", "X-Content-Type-Options": "nosniff"},
    )


class LiveChannelAdminOut(BaseModel):
    key: str
    number: str
    name: str
    logo: str | None
    shown: bool


@router.get("/admin/media/live/channels", response_model=list[LiveChannelAdminOut])
async def live_channels_admin(_: Manager, module: Module) -> list[LiveChannelAdminOut]:
    """Every channel of the media server, and whether members are offered it (``media.livetv.hiddenChannels``
    — set through the configuration)."""
    if not await module.livetv.opened():
        return []
    guide = await module.livetv.guide(everything=True)
    hidden = await module.livetv_hidden()
    return [
        LiveChannelAdminOut(
            key=listing.channel.key,
            number=listing.channel.number,
            name=listing.channel.name,
            logo=listing.channel.logo,
            shown=listing.channel.key not in hidden,
        )
        for listing in guide.channels
    ]
