"""Issue 549: « Discover »'s lists — trending, popular, timeless and the season's — of every kind of works,
the library's titles first (as its cards: watch, read or play now), the others with their poster and their
sheet, to ask for them. A household profile with restrictions is told the library's titles only."""

import asyncio
from typing import Annotated
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Path, Query
from pydantic import BaseModel
from sqlalchemy import select

from portalab.core.time import utc_now
from portalab.modules.media.api.router import MediaCard, Module, Reader, _asked, _card
from portalab.modules.media.discovery.charts import FULL, KINDS, SIZE, Placed, season
from portalab.modules.media.models import MediaObject

router = APIRouter(prefix="/api/v1", tags=["media"])
SEASON = r"^(christmas|halloween|valentine|summer)$"


class ChartItemOut(BaseModel):
    kind: str
    title: str
    year: int | None = None
    creators: list[str] = []
    poster: str | None = None  # outside the library: its poster, through the portal
    card: MediaCard | None = None  # the library's title: watch, read or play it now
    route: str | None = None  # outside the library: its sheet, to ask for it


class ChartOut(BaseModel):
    name: str
    kind: str
    theme: str | None = None
    items: list[ChartItemOut]


class GenreShownOut(BaseModel):
    id: UUID
    kind: str
    title: str
    image_id: UUID


class GenreOut(BaseModel):
    key: str  # one of « Discover »'s genres (« comedy »), the library's filter too
    count: int
    kinds: dict[str, int]  # its titles of each kind, the most first
    shown: list[GenreShownOut]  # a few of its best known posters, a kind after the other


class GenresOut(BaseModel):
    items: list[GenreOut]


class ChartsOut(BaseModel):
    season: str | None  # the season's theme today (Christmas…)
    kinds: list[str]  # the kinds of works a database ranks


def _outside(placed: Placed) -> tuple[str | None, str | None]:
    """A work the library lacks: its poster and its sheet, as its database tells them."""
    entry, ids, service = placed.entry, placed.entry.ids, placed.source
    if entry.kind in ("movie", "series"):
        poster = (
            f"/api/v1/media/metadata-images?{urlencode({'ref': entry.image, 'size': 'w342'})}"
            if entry.image
            else None
        )
        return poster, (f"/media/discover/{entry.kind}/{ids['tmdb']}" if ids.get("tmdb") else None)
    if entry.kind == "book":
        image, book = entry.image, ids.get("hardcover")
        cover = image and "/api/v1/media/book-covers?" + urlencode({"service": service, "ref": image})
        return cover or None, (book and "/media/book?" + urlencode({"service": service, "ref": book})) or None
    if entry.kind == "game":
        query = {"service": service, "ref": entry.image or "", "size": "cover"}
        cover = entry.image and f"/api/v1/media/game-images?{urlencode(query)}"
        sheet = ids.get("igdb") and f"/media/game?{urlencode({'service': service, 'ref': ids['igdb']})}"
        return cover or None, sheet or None
    return None, None


def _blend(lists: list[list[ChartItemOut]], size: int = SIZE) -> list[ChartItemOut]:
    """Every kind's list as one, a title of each in turn — the library's titles first."""
    out: list[ChartItemOut] = []
    for held in (True, False):
        queues = [[i for i in items if (i.card is not None) is held] for items in lists]
        while any(queues) and len(out) < size:
            for queue in queues:
                if queue and len(out) < size:
                    out.append(queue.pop(0))
    return out


@router.get("/media/charts", response_model=ChartsOut)
async def charts(_: Reader, module: Module) -> ChartsOut:
    """Issue 549: the season's theme today and the kinds of works « Discover » can rank."""
    return ChartsOut(season=season(utc_now().date()), kinds=module.charts.configured())


@router.get("/media/charts/{name}", response_model=ChartOut)
async def chart(
    principal: Reader,
    module: Module,
    name: Annotated[str, Path(pattern=r"^(trending|popular|timeless|theme)$")],
    kind: Annotated[str, Query(pattern=r"^(all|movie|series|book|audiobook|game)$")] = "all",
    theme: Annotated[str | None, Query(pattern=SEASON)] = None,
    limit: Annotated[int, Query(ge=1, le=FULL)] = SIZE,
) -> ChartOut:
    """Issue 549: one list — of one kind, or of every kind in turn (``all``); ``theme`` (``theme`` only): a
    season's, else today's. Issue 620: ``limit`` up to the whole list (« See all »)."""
    if name == "theme":
        theme = theme or season(utc_now().date())
        if theme is None:
            return ChartOut(name=name, kind=kind, theme=None, items=[])
    else:
        theme = None
    language = await module.member_language(principal)
    hidden = await module.gate.hidden(principal)
    library_only = await module.gate.restrictions(principal) is not None
    kinds = KINDS if kind == "all" else (kind,)
    lists = await asyncio.gather(
        *(module.charts.chart(name, k, language, theme, hidden, library_only, limit) for k in kinds)
    )
    held: list[UUID] = [p.object_id for placed in lists for p in placed if p.object_id is not None]
    cards: dict[UUID, MediaCard] = {}
    if held:
        async with module.database.session() as session:
            rows = list(
                (await session.execute(select(MediaObject).where(MediaObject.id.in_(held)))).scalars()
            )
            images = await module.catalog._images(session, [r.id for r in rows])
        rows = await module.gate.keep(principal, rows)
        told_cards = await _asked(module, [_card(r, images.get(r.id)) for r in rows])
        marked = await module.gate.mark(principal, told_cards)
        cards = {card.id: card for card in marked}
    told: list[list[ChartItemOut]] = []
    for placed in lists:
        items = []
        for p in placed:
            item = ChartItemOut(
                kind=p.entry.kind, title=p.entry.title, year=p.entry.year, creators=list(p.entry.creators)
            )
            if p.object_id is not None:
                if p.object_id in cards:  # the library's own card (its title, its poster, its badges)
                    items.append(item.model_copy(update={"card": cards[p.object_id]}))
                continue
            poster, route = _outside(p)
            items.append(item.model_copy(update={"poster": poster, "route": route}))
        told.append(items)
    return ChartOut(
        name=name, kind=kind, theme=theme, items=_blend(told, limit) if kind == "all" else told[0]
    )


@router.get("/media/genres", response_model=GenresOut)
async def genres(
    principal: Reader,
    module: Module,
    kind: Annotated[str | None, Query(pattern=r"^(movie|series|book|audiobook|game)$")] = None,
) -> GenresOut:
    """Issue 620: « Discover »'s genres — one vocabulary over every kind (« Comédie », « Comedy » and
    « Humour » one genre; a game's platform none), the most telling first, with a few posters of each."""
    hidden = await module.gate.hidden(principal)
    tiles = await module.catalog.genres.tiles(hidden, kind)
    return GenresOut(
        items=[
            GenreOut(
                key=tile.key,
                count=tile.count,
                kinds=tile.kinds,
                shown=[
                    GenreShownOut(id=s.id, kind=s.kind, title=s.title, image_id=s.image_id)
                    for s in tile.shown
                ],
            )
            for tile in tiles
        ]
    )
