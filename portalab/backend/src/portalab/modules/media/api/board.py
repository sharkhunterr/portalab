"""HTTP API of the administrators' dashboard, its media part (issue 671): what plays now — and stopping it —,
the whole history of the plays and what each member is in the middle of. ``media.manage`` only."""

import asyncio
import hashlib
from collections.abc import Iterable
from contextlib import suppress
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field

from portalab.capabilities.identity_directory import CAPABILITY as IDENTITY_DIRECTORY
from portalab.capabilities.media import not_found
from portalab.capabilities.results import CapabilityResult
from portalab.core.errors import Conflict, NotFound, Unavailable
from portalab.modules.media.api.router import (
    INSIGHT_CATEGORY,
    INSIGHT_PERIOD,
    Manager,
    Module,
    _audit,
)
from portalab.modules.media.board import session_of
from portalab.modules.media.insights.stats import CATEGORIES
from portalab.modules.media.module import MediaModule
from portalab.modules.media.providers.insight_widgets import with_posters

router = APIRouter(prefix="/api/v1", tags=["media"])


Handled = Literal["direct", "copy", "transcode", "burn"]


class PlayedTrackOut(BaseModel):
    codec: str | None = None
    resolution: str | None = None
    dynamic_range: str | None = None
    channels: str | None = None
    language: str | None = None


class PlaceOut(BaseModel):
    city: str | None = None
    region: str | None = None
    country: str | None = None


class PlayStreamOut(BaseModel):
    """Issue 679 — how a play is streamed; bitrates and bandwidth in kb/s. Read live, never stored."""

    method: Literal["direct", "copy", "transcode"]
    video: Handled | None = None
    audio: Handled | None = None
    subtitles: Handled | None = None
    video_sent: PlayedTrackOut | None = None
    video_file: PlayedTrackOut | None = None  # the file's own, when it is converted
    audio_sent: PlayedTrackOut | None = None
    audio_file: PlayedTrackOut | None = None
    subtitles_file: PlayedTrackOut | None = None
    container: str | None = None
    bitrate: int | None = None
    file_bitrate: int | None = None
    bandwidth: int | None = None
    decoder: str | None = None  # the graphics card's; none: the processor's work
    encoder: str | None = None
    speed: float | None = None
    throttled: bool = False
    app: str | None = None
    platform: str | None = None
    secure: bool | None = None
    network: Literal["local", "remote", "relay", "portal"] | None = None
    address: str | None = None
    place: PlaceOut | None = None


class NowPlayingOut(BaseModel):
    key: str
    source: Literal["server", "portal"]
    id: UUID | None = None
    title: str
    subtitle: str | None = None
    episode: str | None = None
    kind: str
    state: str
    position_s: float | None = None
    duration_s: float | None = None
    progress: float | None = None
    channel: str | None = None
    device: str | None = None
    service: str | None = None
    started_at: datetime | None = None
    user_id: UUID | None = None
    member: str | None = None
    account: str | None = None  # the service's account, when no member is linked to it
    stoppable: bool = False
    image_id: UUID | None = None
    poster_ref: str | None = None
    cover: str | None = None
    stream: PlayStreamOut | None = None  # a media server's plays, when it tells


class StopPlayIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=1, max_length=300)
    reason: str = Field(default="", max_length=200)


class PlayOut(BaseModel):
    id: UUID
    object_id: UUID | None
    work_id: UUID | None
    kind: str
    title: str
    parent_title: str | None
    episode: str | None
    year: int | None
    user_id: UUID | None
    member: str | None = None
    account: str | None
    started_at: datetime
    stopped_at: datetime | None
    watched_s: float
    duration_s: float | None
    progress: float | None
    device: str | None
    platform: str | None
    stream: str | None
    quality: str | None
    service: str | None


class PlayTotalsOut(BaseModel):
    plays: int
    seconds: float
    titles: int
    members: int


class PlayHistoryOut(BaseModel):
    items: list[PlayOut]
    totals: PlayTotalsOut | None  # with the first page only
    next_cursor: str | None


class PlayDetailOut(PlayOut):
    others: list[PlayOut]
    image_id: UUID | None = None
    poster_ref: str | None = None


class UnderWayOut(BaseModel):
    id: UUID | None
    user_id: UUID
    member: str | None = None
    title: str
    kind: str
    subtitle: str | None
    episode: str | None
    progress: float | None
    plays: int
    at: datetime
    image_id: UUID | None = None
    poster_ref: str | None = None


async def _names(module: MediaModule, users: Iterable[UUID]) -> dict[UUID, str]:
    """The members' names — a household profile's too, which the accounts' list leaves out."""
    providers = module.capabilities.system_providers(IDENTITY_DIRECTORY)
    if not providers:
        return {}
    directory, gate = providers[0].provider, asyncio.Semaphore(4)

    async def name(user: UUID) -> tuple[UUID, str | None]:
        async with gate:
            with suppress(Exception):  # unreadable: shown without a name
                summary = await directory.get_user_summary(user)
                return user, summary.display_name if summary is not None else None
            return user, None

    found = await asyncio.gather(*(name(user) for user in set(users)))
    return {user: display for user, display in found if display}


async def _named(module: MediaModule, rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    names = await _names(module, (UUID(r["user_id"]) for r in rows if r.get("user_id")))
    for row in rows:
        row["member"] = names.get(UUID(row["user_id"])) if row.get("user_id") else None
    return rows


@router.get("/admin/media/playing", response_model=list[NowPlayingOut])
async def playing_now(_: Manager, module: Module) -> list[dict[str, Any]]:
    """What plays now: the media servers' sessions, then what is read, listened to and watched live in the
    portal itself — with who, on what, and whether it can be stopped from here."""
    rows = [
        {**row, "source": "server"} for row in await module.board.now(await module.accounts.service_names())
    ]
    for user, card in await module.server_playing.portal(None, False):
        known = hashlib.sha256(f"{user}:{card['kind']}:{card['title']}".encode()).hexdigest()[:16]
        rows.append({**card, "source": "portal", "key": f"portal:{known}", "user_id": str(user)})
    return await _named(module, await with_posters(module.database, module.enricher, rows))


@router.post("/admin/media/playing/stop", status_code=204)
async def stop_play(principal: Manager, body: StopPlayIn, module: Module) -> None:
    """Stop a play on its media server, its viewer told why when their player shows it. Audited."""
    row = await module.board.playing(body.key)
    if row is None:
        raise NotFound("This play is over.", code="media.play_over")
    control = module.board.controls().get(str(row.service_id))
    if control is None:
        raise Conflict("This service does not let a play be stopped.", code="media.play_not_stoppable")
    try:
        result = await control.stop(session_of(row), body.reason.strip())
    except Exception as exc:
        if not_found(exc):
            raise NotFound("This play is over.", code="media.play_over") from exc
        raise Unavailable("The service did not answer.", code="media.play_stop_failed") from exc
    if isinstance(result, CapabilityResult):
        if result.state == "not_found":
            raise NotFound("This play is over.", code="media.play_over")
        if result.state != "available":  # a past answer kept in memory is not this one's
            raise Unavailable("The service did not answer.", code="media.play_stop_failed")
        result = result.value  # type: ignore[attr-defined]
    if not result:
        raise Conflict("The service refused to stop this play.", code="media.play_stop_refused")
    await _audit(
        module,
        principal,
        "media.play_stopped",
        f"session:{body.key}"[:200],
        {"member": str(row.played_by or row.user_id or ""), "reason": body.reason.strip()},
    )


@router.get("/admin/media/plays", response_model=PlayHistoryOut)
async def plays(
    _: Manager,
    module: Module,
    period: Annotated[str, Query(pattern=INSIGHT_PERIOD)] = "30d",
    category: Annotated[str, Query(pattern=INSIGHT_CATEGORY)] = "all",
    user_id: UUID | None = None,
    unknown: bool = False,
    q: Annotated[str | None, Query(max_length=120)] = None,
    cursor: Annotated[str | None, Query(max_length=200)] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> dict[str, Any]:
    """The whole history of the plays, the latest first; ``unknown``: those no member is linked to."""
    page = await module.board.plays(
        await module.accounts.service_names(),
        period=period,
        kinds=CATEGORIES[category],
        user=user_id,
        unknown=unknown,
        text=q,
        cursor=cursor,
        limit=limit,
    )
    await _named(module, page["items"])
    return page


class PlayedStreamOut(PlayStreamOut):
    play_id: UUID


@router.get("/admin/media/plays/streams", response_model=list[PlayedStreamOut])
async def plays_streams(
    _: Manager, module: Module, id: Annotated[list[UUID], Query(min_length=1, max_length=100)]
) -> list[dict[str, Any]]:
    """How past plays were streamed, read from the source that kept it (Tautulli) and never stored here;
    asked apart from the history, which does not wait for it."""
    return [{**told, "play_id": play} for play, told in (await module.board.played(id)).items()]


@router.get("/admin/media/last-plays", response_model=list[PlayOut])
async def last_plays(_: Manager, module: Module) -> list[dict[str, Any]]:
    """What each member played last, and when (one play per member)."""
    return await _named(module, await module.board.last_plays(await module.accounts.service_names()))


@router.get("/admin/media/plays/{play_id}", response_model=PlayDetailOut)
async def play_detail(_: Manager, play_id: UUID, module: Module) -> dict[str, Any]:
    """One play in full, and who else played this title."""
    row = await module.board.play(play_id, await module.accounts.service_names())
    if row is None:
        raise NotFound("This play does not exist.", code="media.play_not_found")
    await _named(module, [row, *row["others"]])
    [card] = await with_posters(
        module.database, module.enricher, [{"id": row["work_id"] or row["object_id"]}], lookups=0
    )
    return {**row, "image_id": card["image_id"], "poster_ref": card.get("poster_ref")}


@router.get("/admin/media/under-way", response_model=list[UnderWayOut])
async def under_way(_: Manager, module: Module) -> list[dict[str, Any]]:
    """The series each member follows now, the films and books they have not finished."""
    rows = await module.board.under_way()
    return await _named(module, await with_posters(module.database, module.enricher, rows))
