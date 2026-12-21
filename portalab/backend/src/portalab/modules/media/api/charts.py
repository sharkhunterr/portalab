"""Issue 549: « Discover »'s lists — trending, popular, timeless and the season's — of every kind of works,
the library's titles first (as its cards: watch, read or play now), the others with their poster and their
sheet, to ask for them. A household profile with restrictions is told the library's titles only.

Issue 629: a rail is drawn from the whole list and shuffled a little (what the member saw last), what is
popular on two streaming platforms of the moment, and the rails made for the member (what they follow, the
sagas they started, what is played here, what to see again)."""

import asyncio
import random
from typing import Annotated
from urllib.parse import urlencode
from uuid import UUID

from fastapi import APIRouter, Path, Query
from pydantic import BaseModel
from sqlalchemy import select

from portalab.capabilities.media import STREAMING_PLATFORMS
from portalab.core.time import utc_now
from portalab.modules.media.api.router import MediaCard, Module, Reader, _asked, _card, _me
from portalab.modules.media.api.taste import TasteCard, _cards
from portalab.modules.media.discovery.charts import FULL, KINDS, SIZE, Placed, season, vary
from portalab.modules.media.discovery.rails import SLOT_HOURS
from portalab.modules.media.models import MediaObject
from portalab.modules.media.region import country_of

# issue 659: one kind, or several separated by commas (the app's filters: films and series together)
_KIND = r"(movie|series|book|audiobook|game)"
SEVERAL = rf"^(all|{_KIND}(,{_KIND}){{0,4}})$"


def _several(kind: str) -> tuple[str, ...]:
    """The kinds asked for: every kind for ``all``, else each one listed, once, in its order."""
    return KINDS if kind == "all" else tuple(dict.fromkeys(kind.split(",")))


router = APIRouter(prefix="/api/v1", tags=["media"])
SEASON = r"^(christmas|halloween|valentine|summer)$"
THEME = r"^(christmas|halloween|valentine|summer|[a-z]{2,12}:[A-Z]{2})$"  # a season, or a platform's
PLATFORMS = 2  # streaming platforms told at once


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
    # issue 629: the streaming platforms told now (« netflix »), their lists' theme « netflix:FR »
    platforms: list[str] = []
    country: str | None = None


class RailOut(BaseModel):
    """Issue 629: a rail made for the member — ``type``: person, title (a followed title's saga), genre (a
    followed one), saga (started), platform (a console), hot (the genre of the moment here, ``name`` one of
    « Discover »'s genres), server (popular here), rewatch; ``slot``: top, middle or bottom of the page."""

    key: str
    type: str
    name: str | None = None
    slot: str
    items: list[TasteCard]


class RailsOut(BaseModel):
    items: list[RailOut]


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


def _slot(principal: Reader, *parts: str) -> str:
    """Issue 629: what makes « Discover » the same within a visit, another a few hours later."""
    now = utc_now()
    return ":".join((str(_me(principal)), f"{now:%Y-%m-%d}", str(now.hour // SLOT_HOURS), *parts))


@router.get("/media/charts", response_model=ChartsOut)
async def charts(principal: Reader, module: Module) -> ChartsOut:
    """Issue 549: the season's theme today and the kinds of works « Discover » can rank — issue 629: and the
    streaming platforms told now, a few of them in turn (where TMDB ranks films and series)."""
    kinds = module.charts.configured()
    country = country_of(await module.language())
    platforms: list[str] = []
    if country and ("movie" in kinds or "series" in kinds):
        rng = random.Random(_slot(principal, "platforms"))  # noqa: S311 — an order, not a secret
        platforms = rng.sample(sorted(STREAMING_PLATFORMS), PLATFORMS)
    return ChartsOut(season=season(utc_now().date()), kinds=kinds, platforms=platforms, country=country)


@router.get("/media/charts/{name}", response_model=ChartOut)
async def chart(
    principal: Reader,
    module: Module,
    name: Annotated[str, Path(pattern=r"^(trending|popular|timeless|theme|provider)$")],
    kind: Annotated[str, Query(pattern=SEVERAL)] = "all",
    theme: Annotated[str | None, Query(pattern=THEME, max_length=16)] = None,
    limit: Annotated[int, Query(ge=1, le=FULL)] = SIZE,
) -> ChartOut:
    """Issue 549: one list — of one kind, or of every kind in turn (``all``); ``theme`` (``theme`` only): a
    season's, else today's. Issue 620: ``limit`` up to the whole list (« See all »). Issue 629: ``provider``
    a streaming platform's in a country (``theme`` « netflix:FR »); a rail (not the whole list, not a
    ranking) drawn from the whole list, a little shuffled, what I saw last."""
    if name == "theme":
        theme = theme or season(utc_now().date())
        if theme is None or ":" in theme:
            return ChartOut(name=name, kind=kind, theme=None, items=[])
    elif name == "provider":
        if theme is None or ":" not in theme:
            return ChartOut(name=name, kind=kind, theme=None, items=[])
    else:
        theme = None
    varied = name != "trending" and limit <= SIZE
    language = await module.member_language(principal)
    hidden = await module.gate.hidden(principal)
    library_only = await module.gate.restrictions(principal) is not None
    kinds = _several(kind)
    lists = await asyncio.gather(
        *(
            module.charts.chart(name, k, language, theme, hidden, library_only, FULL if varied else limit)
            for k in kinds
        )
    )
    if varied:
        seen = await module.taste.known(_me(principal))
        lists = [
            vary(placed, _slot(principal, name, k, theme or ""), seen, limit)
            for k, placed in zip(kinds, lists, strict=True)
        ]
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


@router.get("/me/media/discover/rails", response_model=RailsOut)
async def my_rails(
    principal: Reader,
    module: Module,
    kind: Annotated[str, Query(pattern=SEVERAL)] = "all",
) -> RailsOut:
    """Issue 629: « Discover »'s rails made for me — what I follow (a person, a title's saga, a genre), the
    sagas I started, a console's best games, the genre of the moment and what is popular here, and what to
    see again — each only with enough titles I have not seen yet; others a few hours later."""
    me = _me(principal)
    kinds = _several(kind)
    rails = await module.rails.rails(
        me,
        await module.feed.follows(me),
        kind=kinds[0] if len(kinds) == 1 else None,  # issue 659: several, each rail kept to them below
        hidden=await module.gate.hidden(principal),
    )
    told = {card.id: card for card in await _cards(module, [p for r in rails for p in r.picks], principal)}
    out = []
    for rail in rails:
        items = [told[p.work.id] for p in rail.picks if p.work.id in told and told[p.work.id].kind in kinds]
        if items:
            out.append(RailOut(key=rail.key, type=rail.type, name=rail.name, slot=rail.slot, items=items))
    return RailsOut(items=out)
