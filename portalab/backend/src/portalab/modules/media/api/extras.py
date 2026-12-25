"""Issue 465: a title's videos and extra pictures, on its page — told by the services that know them, every
picture served by the portal (``img-src 'self'``)."""

from collections.abc import AsyncIterator, Awaitable
from contextlib import AsyncExitStack
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Header, Path, Query, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from portalab.capabilities.media import not_found
from portalab.core.errors import NotFound, Unavailable
from portalab.modules.media.api.player import Player
from portalab.modules.media.api.router import Module, Reader
from portalab.modules.media.extras import ExtraNotFound, TitleExtras, background
from portalab.modules.media.observability import log

router = APIRouter(prefix="/api/v1", tags=["media"])
INDEX = Annotated[int, Path(ge=0, le=999)]
PICTURE_HEADERS = {
    "Cache-Control": "private, max-age=86400",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "default-src 'none'",
}


class ExtraVideoOut(BaseModel):
    index: int
    site: Literal["youtube", "service"]
    youtube: str | None = None  # the YouTube video's id (played by YouTube's privacy-enhanced player)
    play: str | None = None  # a media server's extra: the portal's player route
    name: str
    kind: str
    language: str | None = None
    duration_s: float | None = None
    picture: str | None = None  # a ready URL, through the portal


class ExtraImageOut(BaseModel):
    index: int
    kind: str
    preview: str  # ready URLs, through the portal
    full: str


class BackgroundTrailerOut(BaseModel):
    """Issue 667: a trailer to play behind the title's page — YouTube's, or the media server's file."""

    youtube: str | None = None
    stream: str | None = None  # a ready URL, through the portal


class MediaExtrasOut(BaseModel):
    videos: list[ExtraVideoOut] = []
    images: list[ExtraImageOut] = []
    background: list[BackgroundTrailerOut] = []  # the first that plays


@router.get("/media/{object_id}/extras", response_model=MediaExtrasOut)
async def title_extras(principal: Reader, object_id: UUID, module: Module) -> MediaExtrasOut:
    """Issue 465: a title's videos (trailers first, the member's language first) and extra pictures."""
    await module.catalog.get(principal, object_id)  # a title the member may see
    await module.gate.check(principal, object_id)  # 032: and open (a household profile's age rating)
    extras = await module.extras.of(object_id, await module.member_language(principal))
    source = await module.trailer_source()
    return _out(extras, f"/api/v1/media/{object_id}/extras", "", object_id, source)


GAME_REF = Annotated[str, Query(min_length=1, max_length=20, pattern=r"^[0-9]+$")]


@router.get("/media/game-extras", response_model=MediaExtrasOut)
async def game_extras(principal: Reader, module: Module, ref: GAME_REF) -> MediaExtrasOut:
    """Issue 501: a game the library lacks — its videos and pictures as on a library game's page, by its id
    in the game database (IGDB)."""
    extras = await module.extras.of_title("game", {"igdb": ref}, await module.member_language(principal))
    return _out(extras, "/api/v1/media/game-extras", f"ref={ref}", None)


@router.get("/media/game-extras/images/{index}")
async def game_extra_image(
    principal: Reader,
    index: INDEX,
    module: Module,
    ref: GAME_REF,
    preview: Annotated[bool, Query()] = False,
) -> Response:
    """Issue 501: one of a game's pictures (a game the library lacks), small (``preview``) or large."""
    extras = await module.extras.of_title("game", {"igdb": ref}, await module.member_language(principal))
    return await _picture(module.extras.image_of(extras, index, preview=preview))


@router.get("/media/game-extras/videos/{index}/picture")
async def game_extra_video_picture(
    principal: Reader, index: INDEX, module: Module, ref: GAME_REF
) -> Response:
    """Issue 501: a game's video's picture (a game the library lacks), fetched by the portal."""
    extras = await module.extras.of_title("game", {"igdb": ref}, await module.member_language(principal))
    return await _picture(module.extras.video_picture_of(extras, index))


TMDB_ID = Annotated[str, Query(min_length=1, max_length=12, pattern=r"^[0-9]+$")]
SCREEN_KIND = Annotated[str, Query(pattern=r"^(movie|series)$")]


async def _discovered(principal: Reader, module: Module, kind: str, tmdb: str) -> TitleExtras:
    """Issue 503: a film's, a series' extras before asking for it (TMDB's id) — kept from a household
    profile as its page's title is on the shelves (032: one it may not open shows nothing more)."""
    kept = await module.gate.requestable(principal, [{"kind": kind, "tmdb_id": tmdb}])
    if not kept or kept[0].get("locked"):
        raise NotFound("No such title.", code="media.extra_not_found")
    return await module.extras.of_title(kind, {"tmdb": tmdb}, await module.member_language(principal))


@router.get("/media/discover-extras", response_model=MediaExtrasOut)
async def discover_extras(
    principal: Reader, module: Module, kind: SCREEN_KIND, tmdb: TMDB_ID
) -> MediaExtrasOut:
    """Issue 503: a film or a series the library lacks — its videos and pictures as on a library title's
    page, by its TMDB id."""
    extras = await _discovered(principal, module, kind, tmdb)
    return _out(
        extras,
        "/api/v1/media/discover-extras",
        f"kind={kind}&tmdb={tmdb}",
        None,
        await module.trailer_source(),
    )


@router.get("/media/discover-extras/images/{index}")
async def discover_extra_image(
    principal: Reader,
    index: INDEX,
    module: Module,
    kind: SCREEN_KIND,
    tmdb: TMDB_ID,
    preview: Annotated[bool, Query()] = False,
) -> Response:
    """Issue 503: one of its pictures, small (``preview``) or large."""
    extras = await _discovered(principal, module, kind, tmdb)
    return await _picture(module.extras.image_of(extras, index, preview=preview))


@router.get("/media/discover-extras/videos/{index}/picture")
async def discover_extra_video_picture(
    principal: Reader, index: INDEX, module: Module, kind: SCREEN_KIND, tmdb: TMDB_ID
) -> Response:
    """Issue 503: one of its videos' picture, fetched by the portal."""
    extras = await _discovered(principal, module, kind, tmdb)
    return await _picture(module.extras.video_picture_of(extras, index))


async def _picture(fetch: Awaitable[bytes]) -> Response:
    try:
        data = await fetch
    except ExtraNotFound as exc:
        raise NotFound("No such picture.", code="media.extra_not_found") from exc
    except Exception as exc:
        raise Unavailable("The picture cannot be fetched right now.", code="media.image_unavailable") from exc
    return Response(content=data, media_type="image/jpeg", headers=PICTURE_HEADERS)


def _out(
    extras: TitleExtras, base: str, query: str, object_id: UUID | None, source: str = "youtube"
) -> MediaExtrasOut:
    """The extras with their addresses through the portal (``query``: what each address carries)."""

    def at(path: str, *more: str) -> str:
        params = "&".join(p for p in (query, *more) if p)
        return f"{base}{path}?{params}" if params else f"{base}{path}"

    return MediaExtrasOut(
        videos=[
            ExtraVideoOut(
                index=i,
                site=v.video.site,
                youtube=v.video.key if v.video.site == "youtube" else None,
                play=f"/media/{object_id}/watch?item={v.video.key}"
                if v.video.site == "service" and object_id is not None
                else None,
                name=v.video.name,
                kind=v.video.kind,
                language=v.video.language,
                duration_s=v.video.duration_s,
                picture=at(f"/videos/{i}/picture") if v.video.site == "youtube" or v.video.picture else None,
            )
            for i, v in enumerate(extras.videos)
        ],
        images=[
            ExtraImageOut(
                index=i,
                kind=p.image.kind,
                preview=at(f"/images/{i}", "preview=true"),
                full=at(f"/images/{i}"),
            )
            for i, p in enumerate(extras.images)
        ],
        background=[
            BackgroundTrailerOut(youtube=v.video.key)
            if v.video.site == "youtube"
            else BackgroundTrailerOut(stream=f"{base}/videos/{i}/stream")
            for i, v in background(extras, source)
        ],
    )


@router.get("/media/{object_id}/extras/images/{index}")
async def title_extra_image(
    principal: Reader,
    object_id: UUID,
    index: INDEX,
    module: Module,
    preview: Annotated[bool, Query()] = False,
) -> Response:
    """Issue 465: one of a title's extra pictures, small (``preview``) or large."""
    await module.gate.check(principal, object_id)
    try:
        data = await module.extras.image(
            object_id, index, await module.member_language(principal), preview=preview
        )
    except ExtraNotFound as exc:
        raise NotFound("No such picture.", code="media.extra_not_found") from exc
    except Exception as exc:
        raise Unavailable("The picture cannot be fetched right now.", code="media.image_unavailable") from exc
    return Response(content=data, media_type="image/jpeg", headers=PICTURE_HEADERS)


@router.get("/media/{object_id}/extras/videos/{index}/picture")
async def title_extra_video_picture(
    principal: Reader, object_id: UUID, index: INDEX, module: Module
) -> Response:
    """Issue 465: a video's picture (a YouTube video's, fetched by the portal: the browser never calls it)."""
    await module.gate.check(principal, object_id)
    try:
        data = await module.extras.video_picture(object_id, index, await module.member_language(principal))
    except ExtraNotFound as exc:
        raise NotFound("No such picture.", code="media.extra_not_found") from exc
    except Exception as exc:
        raise Unavailable("The picture cannot be fetched right now.", code="media.image_unavailable") from exc
    return Response(content=data, media_type="image/jpeg", headers=PICTURE_HEADERS)


@router.get("/media/{object_id}/extras/videos/{index}/stream", include_in_schema=False)
async def title_trailer(
    principal: Player,
    object_id: UUID,
    index: INDEX,
    module: Module,
    asked: Annotated[str | None, Header(alias="Range", pattern=r"^bytes=\d{0,15}-\d{0,15}$")] = None,
) -> StreamingResponse:
    """Issue 667: a trailer the media server holds, relayed as it is to play behind the title's page — when
    the administrator chose that source, for members who may play."""
    await module.gate.check(principal, object_id)
    stack = AsyncExitStack()
    try:
        body = await module.extras.background_file(
            object_id,
            index,
            await module.member_language(principal),
            await module.trailer_source(),
            asked,
            stack,
        )
    except ExtraNotFound as exc:
        raise NotFound("No such trailer.", code="media.extra_not_found") from exc
    except Exception as exc:
        if not_found(exc):
            raise NotFound("No such trailer.", code="media.extra_not_found") from exc
        log.info("a trailer could not be relayed: %s (%s)", exc, type(exc.__cause__).__name__)
        raise Unavailable(
            "The trailer cannot be played right now.", code="media.trailer_unavailable"
        ) from exc

    async def relay() -> AsyncIterator[bytes]:
        try:
            async for chunk in body.chunks:
                yield chunk
        finally:
            await stack.aclose()

    headers = {
        "Cache-Control": "private, max-age=3600",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
        "Accept-Ranges": "bytes",
    }
    if body.length is not None:
        headers["Content-Length"] = str(body.length)
    if body.content_range:
        headers["Content-Range"] = body.content_range
    return StreamingResponse(relay(), status_code=body.status, media_type=body.content_type, headers=headers)
