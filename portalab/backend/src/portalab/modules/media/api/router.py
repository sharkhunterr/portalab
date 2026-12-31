"""Media API (contracts/media-contracts.md): catalog, detail sections, images, discovery, my playback,
history, continue, requests and account links; administration of identity (match candidates, merge, split,
overrides) and unlinked activity. Personal data is the caller's own; admin views carry metadata only."""

import asyncio
import re
from datetime import datetime, timedelta
from typing import Annotated, Any, Literal, cast
from urllib.parse import parse_qs, urlsplit
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Path, Query, Request, Response, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.confirmations import CAPABILITY as CONFIRMATIONS
from portalab.capabilities.household import age_of
from portalab.capabilities.i18n import DEFAULT_CONTEXT
from portalab.capabilities.identity_directory import CAPABILITY as IDENTITY_DIRECTORY
from portalab.capabilities.media import (
    ACTIVITY_HISTORY,
    GAME_DATABASE,
    LIBRARY,
    RADIO,
    REQUESTS,
    QuotaLimits,
    unwrap,
)
from portalab.capabilities.themes import COSMETICS
from portalab.core.audit_port import AuditRecord
from portalab.core.authorization import require
from portalab.core.authz_port import Principal, ResourceRef
from portalab.core.errors import Conflict, Forbidden, Unavailable, ValidationFailed
from portalab.core.jobs.queue import enqueue
from portalab.core.time import utc_now
from portalab.modules.media.backup import CATCH_UP_JOB
from portalab.modules.media.catalog import ObjectView, Refine
from portalab.modules.media.discovery.recent import works_of
from portalab.modules.media.discovery.shelves import SHELVES
from portalab.modules.media.fields.resolver import ADMIN, FIELDS
from portalab.modules.media.identity.resolver import MediaNotFound
from portalab.modules.media.images.service import CONTENT_TYPE
from portalab.modules.media.insights.aggregate import NIL
from portalab.modules.media.insights.continuing import in_progress, recently, resume_item
from portalab.modules.media.insights.deep import portraits
from portalab.modules.media.insights.enrich import KINDS as ENRICHED_KINDS
from portalab.modules.media.insights.enrich import TASK as ENRICH_TASK
from portalab.modules.media.insights.family import family_activity
from portalab.modules.media.insights.progress import history_task
from portalab.modules.media.links.household import link_holder, profiles_of
from portalab.modules.media.models import (
    Activity,
    ActivityCursor,
    FieldCandidate,
    MatchCandidate,
    MediaObject,
    MediaRequest,
    ObjectMetadata,
    PlaybackSession,
    Review,
)
from portalab.modules.media.module import MediaModule
from portalab.modules.media.overview import media_overview
from portalab.modules.media.permissions import (
    MEDIA_MANAGE,
    MEDIA_READ,
    MEDIA_RELEASE_SEARCH,
    MEDIA_REQUEST,
    SELF,
)
from portalab.modules.media.providers.insight_widgets import posters, with_posters
from portalab.modules.media.requests.insights import asked, kind_of, lookup_of, told
from portalab.modules.media.sections.service import SECTIONS

SHELF_FILL, SHELF_PAGES = 20, 5  # issue 478: a profile's request shelf, filled from up to five pages

router = APIRouter(prefix="/api/v1", tags=["media"])


class ConfirmationRequired(Conflict):
    default_code = "authz.confirmation_required"
    default_title = "Confirmation required"


def media_module(request: Request) -> MediaModule:
    module = getattr(request.app.state, "media_module", None)
    if not isinstance(module, MediaModule):
        raise Unavailable("Media is not available.", code="media.unavailable")
    return module


Module = Annotated[MediaModule, Depends(media_module)]
Reader = Annotated[Principal, require(MEDIA_READ)]
Requester = Annotated[Principal, require(MEDIA_REQUEST)]
User = Annotated[Principal, require(SELF)]
Manager = Annotated[Principal, require(MEDIA_MANAGE)]
Searcher = Annotated[Principal, require(MEDIA_RELEASE_SEARCH)]


def _me(principal: Principal) -> UUID:
    user = principal.acting_for or principal.user_id
    assert user is not None
    return user


# --- DTOs -------------------------------------------------------------------------------------------------
class MediaCard(BaseModel):
    id: UUID
    kind: str
    title: str
    year: int | None
    available: bool
    image_id: UUID | None = None
    at: str | None = None  # 027: when it was added or released (« new » / « released » shelves)
    episode: str | None = None  # 027: « S02E05 » when a new episode brought the series up
    requested: bool = False  # #92: not available yet, a request for it in progress (its poster says so)
    locked: bool = (
        False  # 032: above this household profile's age rating, shown locked by its master's choice
    )
    age: int | None = None  # issue 434: the strictest age its ratings stand for (its badge)
    kept: bool = False  # 432: kept from this household profile, shown with a padlock (its master's choice)
    rating: float | None = None  # issue 620: its provider's or library's rating, out of 10 (TMDB, Audible…)
    members: float | None = None  # issue 620: the members' reviews, their average out of 5


class MediaPage(BaseModel):
    items: list[MediaCard]
    next_cursor: str | None
    total: int | None = None  # #111: how many titles match the filters in all


class AgeRatingSource(BaseModel):
    source: str  # a country (« FR », « US »…), « TMDB » (one rating only), or « server » (Plex, Jellyfin)
    value: str


class AgeRatingRelease(BaseModel):
    """Issue 478: one release's rating — the country, the kind of release, the rating and its age."""

    country: str
    type: str  # premiere, cinema_limited, cinema, digital, physical, tv
    certification: str
    age: int | None = None
    note: str | None = None  # « Visa CNC 142250 », « Netflix »…
    descriptors: list[str] = []
    date: str | None = None


class CncDecision(BaseModel):
    """Issue 478: the CNC's visa for a film — its decision as it words it, and whether it warns."""

    visa: int
    decision: str
    warning: bool
    title: str
    year: int | None = None


class AgeRating(BaseModel):
    """032: a title's age ratings and the age they stand for (a household profile's limit) — issue 438: its
    rating in the portal's country (``country``, listed first), else the strictest of the others."""

    age: int | None = None
    country: str | None = None
    ratings: list[AgeRatingSource] = []
    # issue 478: in full — which release the age follows (« tv », « home », « cinema », « other »), every
    # release's rating (cinema, TV, platforms) and the CNC's decision
    basis: str | None = None
    basis_country: str | None = None  # « abroad »: the other country whose stricter rating sets the age
    warnings: list[str] = []  # issue 478: its warnings by family (cnc, violence, fear, language…)
    releases: list[AgeRatingRelease] = []
    cnc: CncDecision | None = None


class KeptOut(BaseModel):
    """432: why a title shown to a household profile is kept from it — what « Ask for access » needs."""

    rating: str | None = None
    reason: str
    can_ask: bool
    warnings: list[str] = []  # issue 478: the warnings its master keeps it from (reason « warning »)


class MediaDetail(MediaCard):
    age_rating: AgeRating = AgeRating()
    restricted: KeptOut | None = None
    status: str
    parent_id: UUID | None
    position: int | None
    overview: str | None
    genres: list[str]
    ids: dict[str, str]
    sections: list[str]
    platform: str | None = None  # 027: a game's console, shown up front


class MediaSectionOut(BaseModel):
    name: str
    state: str
    as_of: datetime
    data: dict[str, Any]


class MediaShelf(BaseModel):
    shelf: str
    items: list[MediaCard]
    next_action: str | None


class MediaNowPlayingOut(BaseModel):
    session: str
    object_id: UUID | None
    kind: str
    state: str
    position_s: float
    duration_s: float | None
    updated_at: datetime


class MediaHistoryOut(BaseModel):
    object_id: UUID
    kind: str
    title: str
    occurred_at: datetime
    completed: bool


class MediaContinueOut(BaseModel):
    object_id: UUID
    kind: str
    title: str
    percent: float
    resume_position_s: float
    last_occurred_at: datetime


class MediaRequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    object_id: UUID | None = None
    ids: dict[str, str] = Field(default_factory=dict)
    kind: str | None = Field(default=None, max_length=40)
    title: str | None = Field(default=None, max_length=500)
    service_id: UUID | None = None
    idempotency_key: str | None = Field(default=None, min_length=8, max_length=120)
    # #4: a series' seasons (all when left out) and 4K
    seasons: list[Annotated[int, Field(ge=1, le=200)]] | None = Field(default=None, max_length=200)
    is4k: bool = False
    # #378: what a member says of a book, a game… — its creators, year, edition, a note; the cover and
    # the sheet of the database that knows it (the portal's own addresses)
    creators: list[Annotated[str, Field(max_length=120)]] = Field(default_factory=list, max_length=10)
    year: int | None = Field(default=None, ge=0, le=3000)
    details: dict[Annotated[str, Field(max_length=32)], Annotated[str, Field(max_length=120)]] = Field(
        default_factory=dict, max_length=12
    )
    note: str | None = Field(default=None, max_length=1000)
    cover: str | None = Field(default=None, max_length=400, pattern=r"^/api/v1/media/")
    sheet: str | None = Field(default=None, max_length=400, pattern=r"^/media/")


class MediaRequestOut(BaseModel):
    id: UUID
    object_id: UUID | None
    title: str
    kind: str
    state: str
    service_id: UUID
    requested_at: datetime
    updated_at: datetime


class MyMediaRequests(BaseModel):
    items: list[MediaRequestOut]
    quota: dict[str, Any]


class MediaLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    service_id: UUID
    external_user_id: str = Field(min_length=1, max_length=200)


class MediaLinkVerifyIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    proof: str = Field(min_length=1, max_length=200)


class MediaLinkOut(BaseModel):
    id: UUID
    service_id: UUID
    external_user_id: str
    verified: bool
    created_at: datetime
    username: str | None = None  # the account's name on the service, when it tells it
    # issue 587: how the member confirms it themselves — proof, sign_in (issue 586) or admin
    confirmation: Literal["proof", "sign_in", "admin"] = "admin"


class MediaMatchCandidateOut(BaseModel):
    id: UUID
    object_a: MediaCard
    object_b: MediaCard
    score: float
    evidence: dict[str, Any]
    state: str


class MediaMergeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    survivor: UUID
    other: UUID
    confirmation: str | None = None


class MediaSplitIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    merge: UUID
    confirmation: str | None = None


class MediaOverridesIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    fields: dict[str, Any] = Field(default_factory=dict)  # value None removes the override


async def _asked(module: MediaModule, cards: list[MediaCard]) -> list[MediaCard]:
    """#92: the cards of titles not available yet that someone asked for — « Requested » on their poster,
    the same badge on every page. Issue 620: and each card's ratings, its provider's (out of 10, when its
    library had none) and the members' average (out of 5)."""
    if not cards:
        return cards
    ids = [card.id for card in cards]
    waiting = [card.id for card in cards if not card.available]
    async with module.database.session() as session:
        asked = (
            set(
                (
                    await session.execute(
                        select(MediaRequest.object_id).where(
                            MediaRequest.object_id.in_(waiting),
                            MediaRequest.state.in_(("pending", "approved", "processing")),
                        )
                    )
                ).scalars()
            )
            if waiting
            else set()
        )
        unrated = [card.id for card in cards if card.rating is None]
        votes: dict[UUID, float] = (
            {
                object_id: float(vote)
                for object_id, vote in (
                    await session.execute(
                        select(
                            ObjectMetadata.object_id, ObjectMetadata.data["vote_average"].as_float()
                        ).where(ObjectMetadata.object_id.in_(unrated), ObjectMetadata.status == "found")
                    )
                ).all()
                if vote
            }
            if unrated
            else {}
        )
        members: dict[UUID, float] = {
            object_id: round(float(average), 1)
            for object_id, average in (
                await session.execute(
                    select(Review.object_id, func.avg(Review.rating))
                    .where(Review.object_id.in_(ids))
                    .group_by(Review.object_id)
                )
            ).all()
        }
    return [
        card.model_copy(
            update={
                "requested": card.requested or card.id in asked,
                "rating": card.rating if card.rating is not None else votes.get(card.id),
                "members": members.get(card.id),
            }
        )
        for card in cards
    ]


def _score(value: object) -> float | None:
    """A library's rating out of 10, when it is one."""
    return round(float(value), 1) if isinstance(value, int | float) and 0 < value <= 10 else None


def _card(row: MediaObject, image: UUID | None = None) -> MediaCard:
    return MediaCard(
        id=row.id,
        kind=row.kind,
        title=row.title,
        year=row.year,
        available=row.available,
        image_id=image,
        rating=_score((row.effective or {}).get("rating")),
    )


def _detail(view: ObjectView) -> MediaDetail:
    return MediaDetail(
        id=view.id,
        kind=view.kind,
        title=view.title,
        year=view.year,
        available=view.available,
        image_id=view.image_id,
        status=view.status,
        parent_id=view.parent_id,
        position=view.position,
        overview=view.effective.get("overview"),
        genres=[str(g) for g in view.effective.get("genres") or []],
        ids=view.ids,
        sections=list(SECTIONS),
        platform=view.effective.get("platform") or None,
    )


def _request(row: MediaRequest) -> MediaRequestOut:
    return MediaRequestOut(
        id=row.id,
        object_id=row.object_id,
        title=str(row.external_ref.get("title", "")),
        kind=str(row.external_ref.get("kind", "")),
        state=row.state,
        service_id=row.service_id,
        requested_at=row.requested_at,
        updated_at=row.updated_at,
    )


# --- catalog ---------------------------------------------------------------------------------------------
@router.get("/media", response_model=MediaPage)
async def browse(
    principal: Reader,
    module: Module,
    kind: Annotated[str | None, Query(pattern=r"^[a-z_]{2,20}(,[a-z_]{2,20}){0,7}$")] = None,
    genre: Annotated[str | None, Query(max_length=120)] = None,
    year: Annotated[int | None, Query(ge=1800, le=2200)] = None,
    availability: Literal["available", "unavailable"] | None = None,
    q: Annotated[str | None, Query(max_length=200)] = None,
    cursor: Annotated[str | None, Query(max_length=64)] = None,
    year_from: Annotated[int | None, Query(ge=1800, le=2200)] = None,
    year_to: Annotated[int | None, Query(ge=1800, le=2200)] = None,
    author: Annotated[str | None, Query(max_length=200)] = None,
    narrator: Annotated[str | None, Query(max_length=200)] = None,
    director: Annotated[str | None, Query(max_length=200)] = None,
    platform: Annotated[str | None, Query(max_length=200)] = None,
    publisher: Annotated[str | None, Query(max_length=200)] = None,
    series: Annotated[str | None, Query(max_length=200)] = None,
    language: Annotated[str | None, Query(max_length=40)] = None,
    seen: Literal["unseen", "started", "finished"] | None = None,
    sort: Literal["title", "added", "year", "random"] = "title",
    seed: Annotated[int, Query(ge=0, le=2_147_483_647)] = 0,
    age: Literal["mine", "0", "6", "10", "12", "14", "16", "18"] | None = None,
    unrated: Literal["include", "exclude"] = "include",
) -> MediaPage:
    """The catalog (T014; #111): text, kind, genre, years, availability, and for each kind its own fields
    (author, narrator, director, platform, publisher, series, language), what I have already watched, read
    or played — issue 437: up to an age rating, or what I may open — and the order; with how many titles
    match in all. Issue 659: ``random`` shuffles them, the same ``seed`` keeping the same order."""
    named = {
        "author": author,
        "narrator": narrator,
        "director": director,
        "platform": platform,
        "publisher": publisher,
        "series": series,
        "language": language,
    }
    refine = Refine(
        year_from=year_from,
        year_to=year_to,
        fields={k: v for k, v in named.items() if v},
        seen=seen,
        sort=sort,
        seed=seed,
        age=age,
        unrated=unrated == "include",
    )
    rows, next_cursor, total = await module.catalog.search(
        principal,
        kind=kind,
        genre=genre,
        year=year,
        availability=availability,
        q=q,
        cursor=cursor,
        refine=refine,
    )
    return MediaPage(
        items=await module.gate.mark(
            principal, await _asked(module, [_card(row, image) for row, image in rows])
        ),
        next_cursor=next_cursor,
        total=total,
    )


class MediaFacets(BaseModel):
    years: dict[str, int | None]
    genres: list[str]
    directors: list[str] = []
    authors: list[str] = []
    narrators: list[str] = []
    series: list[str] = []
    languages: list[str] = []
    publishers: list[str] = []
    platforms: list[str] = []


@router.get("/media/facets", response_model=MediaFacets)
async def facets(
    principal: Reader, module: Module, kind: Annotated[str | None, Query(max_length=40)] = None
) -> MediaFacets:
    """#111: what the catalog's filters offer for a kind — genres, years, people, platforms…"""
    return MediaFacets.model_validate(await module.catalog.facets(principal, kind))


class MediaKinds(BaseModel):
    kinds: list[str]


@router.get("/media/kinds", response_model=MediaKinds)
async def kinds(principal: Reader, module: Module) -> MediaKinds:
    """The kinds of works the catalog holds — films, series, books, games… (the welcome's interests)."""
    return MediaKinds(kinds=await module.catalog.kinds())


@router.get("/media/discovery/{shelf}", response_model=MediaShelf)
async def discovery(
    principal: Reader,
    shelf: str,
    module: Module,
    kind: Annotated[str | None, Query(pattern=r"^[a-z]{2,12}(,[a-z]{2,12}){0,7}$")] = None,
) -> MediaShelf:
    """A discovery shelf — issue 435: « new » and « released » of one kind of media (``kind``) too; issue
    620: « continue » as well; issue 659: of several kinds at once (``movie,series``, the app's filters)."""
    # 032: not what a profile's age rating keeps from it — issue 474: left out by the query itself, so the
    # next titles fill the shelf instead of leaving it nearly empty
    hidden = await module.gate.hidden(principal)
    if shelf == "leaving":
        return await _leaving_shelf(module, principal, hidden)
    if shelf not in SHELVES:
        raise MediaNotFound("This shelf does not exist.")
    if shelf in ("new", "released"):  # 027: with when it was added or released
        size = max(1, min(module.config.discovery_shelf_size, 50))
        kinds = _kinds(kind)
        recents = await module.discovery.recent(shelf, limit=size, kinds=kinds, hidden=hidden)
        async with module.database.session() as session:
            images = await module.catalog._images(session, [r.id for r, _ in recents])
        items = [
            _card(r, images.get(r.id)).model_copy(update={"at": note.at, "episode": note.episode})
            for r, note in recents
        ]
        items = await module.gate.mark(principal, await _asked(module, items))
        return MediaShelf(shelf=shelf, items=items, next_action=None if items else "browse")
    # issue 620: « continue » of one kind too (the apps' rows per kind); the other shelves stay whole
    only = _kinds(kind) if shelf == "continue" else None
    rows, next_action = await module.discovery.shelf(shelf, principal, hidden, only)
    rows = await module.gate.keep(principal, rows)
    async with module.database.session() as session:
        # issue 659: an episode under way told as its series — its name, its poster, « S02E05 »
        works = await works_of(session, [r.id for r in rows]) if shelf == "continue" else {}
        images = await module.catalog._images(
            session, [r.id for r in rows] + [w.id for w, _ in works.values()]
        )
    cards = await module.gate.mark(
        principal, await _asked(module, [_resumed(r, works.get(r.id), images) for r in rows])
    )
    return MediaShelf(shelf=shelf, items=cards, next_action=next_action)


def _resumed(
    row: MediaObject, work: tuple[MediaObject, str | None] | None, images: dict[UUID, UUID]
) -> MediaCard:
    """A card — issue 659: a part of a work (an episode) as the work, the part named (« S02E05 »), its own id
    kept so that it is the part one resumes."""
    if work is None:
        return _card(row, images.get(row.id))
    series, episode = work
    return _card(row, images.get(series.id) or images.get(row.id)).model_copy(
        update={"title": series.title, "year": series.year, "episode": episode or row.title}
    )


def _kinds(kind: str | None) -> list[str] | None:
    """Issue 659: the kinds a shelf is asked for — one, or several separated by commas, each once."""
    return list(dict.fromkeys(kind.split(","))) if kind else None


async def _leaving_shelf(module: MediaModule, principal: Principal, hidden: frozenset[UUID]) -> MediaShelf:
    """#110: what the library's cleanup will delete, the first to go first — a shelf like the others, each
    title with the day it goes (``at``), none when no cleanup tool is set up. Issue 474: like the others, it
    leaves out what a profile's age rating hides, and each card carries its age badge (or its padlock)."""
    if not module.cleanup.configured():
        return MediaShelf(shelf="leaving", items=[], next_action=None)
    soonest = await module.cleanup.soonest(
        limit=max(1, min(module.config.discovery_shelf_size, 50)), hidden=hidden
    )
    ids = [UUID(entry["id"]) for entry in soonest]
    async with module.database.session() as session:
        rows = {
            r.id: r
            for r in (await session.execute(select(MediaObject).where(MediaObject.id.in_(ids)))).scalars()
        }
        images = await module.catalog._images(session, ids)
    items = [
        _card(rows[i], images.get(i)).model_copy(update={"at": entry["delete_at"]})
        for i, entry in zip(ids, soonest, strict=True)
        if i in rows
    ]
    items = await module.gate.mark(principal, await _asked(module, items))
    return MediaShelf(shelf="leaving", items=items, next_action=None)


@router.get("/media/images/{image_id}")
async def image(_: Reader, image_id: UUID, module: Module, request: Request) -> Response:
    tag, data = await module.images.content(image_id, request.headers.get("if-none-match"))
    # #272: kept an hour, then asked again by its tag — a poster changed at the source shows within the hour
    headers = {"Cache-Control": "private, max-age=3600", "ETag": tag, "X-Content-Type-Options": "nosniff"}
    if data is None:
        return Response(status_code=status.HTTP_304_NOT_MODIFIED, headers=headers)
    return Response(content=data, media_type=CONTENT_TYPE, headers=headers)


async def _quota(module: MediaModule, user: UUID) -> dict[str, Any]:
    """My requests' allowance: the portal's own (per period, with units bought in the shop) and — #3 — the
    request service's (Seerr) when my account there is linked: then it is the one that counts."""
    summary: dict[str, Any] = dict(await module.quota.summary(user))
    summary["service"] = await module.requests.service_quotas.summary(user)
    return summary


# --- #4: asking for a title without leaving the portal ---------------------------------------------------
@router.get("/media/discover/search")
async def discover_search(
    principal: Reader,
    module: Module,
    q: Annotated[str, Query(min_length=1, max_length=100)],
    page: Annotated[int, Query(ge=1, le=20)] = 1,
) -> dict[str, Any]:
    """#4: films and series one can ask for (the request service's search, over TMDB), each with its
    page in the catalog when it is there and the open request for it (mine, or a member's)."""
    items = await module.requestable.search(q, _me(principal), await module.member_language(principal), page)
    items = await module.gate.requestable(principal, items)  # 032: a household profile's restrictions
    return {"items": items, "configured": module.requestable.configured()}


@router.get("/media/discover/shelves/{name}")
async def discover_shelf(
    principal: Reader,
    module: Module,
    name: Annotated[str, Path(pattern=r"^[a-z_]{3,40}$")],
) -> dict[str, Any]:
    """#4: a shelf like the request service's own — ``trending``, ``popular_movies``,
    ``popular_series``, ``upcoming_movies``, ``upcoming_series``."""
    language = await module.member_language(principal)
    items = await module.requestable.shelf(name, _me(principal), language)
    if await module.gate.restrictions(principal) is not None:
        # 032: a household profile's restrictions — issue 478: the next pages fill the shelf past the titles
        # they keep away (it once showed one film of twenty)
        items = await module.gate.requestable(principal, items)
        seen = {(i.get("kind"), i.get("tmdb_id")) for i in items}
        for page in range(2, SHELF_PAGES + 1):
            if len(items) >= SHELF_FILL:
                break
            more = await module.requestable.shelf(name, _me(principal), language, page)
            if not more:
                break
            fresh = [i for i in more if (i.get("kind"), i.get("tmdb_id")) not in seen]
            seen.update((i.get("kind"), i.get("tmdb_id")) for i in fresh)
            items += await module.gate.requestable(principal, fresh)
    return {"items": items, "configured": module.requestable.configured()}


@router.get("/media/discover/{kind}/{tmdb_id}")
async def discover_title(
    principal: Reader,
    module: Module,
    kind: Annotated[str, Path(pattern=r"^(movie|series)$")],
    tmdb_id: Annotated[str, Path(pattern=r"^[0-9]{1,12}$")],
) -> dict[str, Any]:
    """#4: a title before asking for it — synopsis, cast, trailer, seasons (which are there or asked for),
    its page in the catalog and the open request for it."""
    return await module.requestable.details(
        kind, tmdb_id, _me(principal), await module.member_language(principal)
    )


@router.get("/media/discover/{kind}/{tmdb_id}/related")
async def discover_related(
    principal: Reader,
    module: Module,
    kind: Annotated[str, Path(pattern=r"^(movie|series)$")],
    tmdb_id: Annotated[str, Path(pattern=r"^[0-9]{1,12}$")],
) -> dict[str, Any]:
    """Titles like one not in the library yet (« You'll also like »), each as the portal knows it."""
    items = await module.requestable.related(
        kind, tmdb_id, _me(principal), await module.member_language(principal)
    )
    items = await module.gate.requestable(principal, items)  # 032: a household profile's restrictions
    return {"items": items}


@router.get("/media/requests/recent")
async def recent_requests(principal: Reader, module: Module) -> dict[str, Any]:
    """Issue 475: the media home's « Recently requested » — what the members asked for last through the
    portal's request tools (films and series through Seerr, books, games…), newest first, one card per title,
    nobody named. A household profile's age rating holds as on every shelf: a title in the library it hides
    is left out, and one outside it (no known rating) too when it opens rated titles only."""
    registered = module.widgets.get("media.recently_requested")
    if registered is None:
        return {"items": []}
    payload = await registered.provider.load(principal, {"scope": "all", "period": "90d"}, DEFAULT_CONTEXT)
    items = list((payload.data or {}).get("items") or [])
    restrictions = await module.gate.restrictions(principal)
    if restrictions is not None:
        # issue 478: a film or series outside the library rated on TMDB as the library's titles are;
        # another one (no known rating) only when the profile opens unrated titles
        outside = [item for item in items if not item.get("id") and item.get("tmdb_id")]
        allowed = {
            id(item) for item in await module.gate.requestable(principal, outside) if not item.get("locked")
        }
        items = [
            item
            for item in items
            if item.get("id")
            or id(item) in allowed
            or (not item.get("tmdb_id") and restrictions.allow_unrated)
        ]
    seen: set[tuple[str, str]] = set()
    out = []
    for item in items:
        key = (str(item.get("id") or item.get("title")), str(item.get("kind")))
        if key not in seen:
            seen.add(key)
            out.append(item)
    # issue 500: a game outside the library rated as its game database rates it (a library title's age is
    # read by its own page's address)
    ages = await _game_ages(module, [str(i["sheet"]) for i in out if not i.get("id") and i.get("sheet")])
    for item in out:
        label = ages.get(str(item.get("sheet") or ""))
        if not item.get("id") and item.get("sheet"):
            item["age_rating"], item["age"] = label, age_of(label)
    return {"items": out}


async def _game_ages(module: MediaModule, sheets: list[str]) -> dict[str, str | None]:
    """Issue 500: the age rating of each game sheet (``/media/game?service=…&ref=…``) as its game database
    tells it — cached by the database's connector; ``None``: unrated, or the database unreachable."""
    wanted: dict[str, tuple[str, str]] = {}
    for sheet in sheets:
        address = urlsplit(sheet)
        query = parse_qs(address.query)
        service, ref = (query.get("service") or [""])[0], (query.get("ref") or [""])[0]
        if address.path == "/media/game" and service and ref.isdigit():
            wanted[sheet] = (service, ref)
    if not wanted:
        return {}
    providers = {r.instance_ref: r.provider for r in module.capabilities.system_providers(GAME_DATABASE)}

    async def one(service: str, ref: str) -> str | None:
        provider = providers.get(service)
        if provider is None:
            return None
        try:
            game = unwrap(await asyncio.wait_for(provider.game(ref), timeout=10))
        except Exception:
            return None
        return getattr(game, "age_rating", None)

    labels = await asyncio.gather(*(one(*pair) for pair in wanted.values()))
    return dict(zip(wanted, labels, strict=True))


@router.get("/me/media/requests/quota")
async def my_request_quota(principal: Requester, module: Module) -> dict[str, Any]:
    """#3: how many requests I have left (films and series), when they come back, and my bought units."""
    return await _quota(module, _me(principal))


@router.post("/media/requests", response_model=MediaRequestOut, status_code=status.HTTP_201_CREATED)
async def create_request(principal: Requester, body: MediaRequestIn, module: Module) -> MediaRequestOut:
    ref = None if body.object_id else {"ids": body.ids, "kind": body.kind, "title": body.title}
    row = await module.requests.submit(
        _me(principal),
        object_id=body.object_id,
        ref=ref,
        service_id=body.service_id,
        idempotency_key=body.idempotency_key,
        seasons=body.seasons,
        is4k=body.is4k,
        told={
            "creators": body.creators,
            "year": body.year,
            "details": body.details,
            "note": body.note,
            "cover": body.cover,
            "sheet": body.sheet,
        },
    )
    return _request(row)


@router.post("/media/requests/{request_id}/cancel", response_model=MediaRequestOut)
async def cancel_request(principal: Requester, request_id: UUID, module: Module) -> MediaRequestOut:
    return _request(await module.requests.cancel(_me(principal), request_id))


# --- 027: statistics, upcoming releases, enriched details -------------------------------------------------
INSIGHT_PERIOD = r"^(7d|30d|90d|365d|ytd|all|\d{4})$"
INSIGHT_CATEGORY = r"^(all|movies|series|live|music|books|audiobooks|radio|games)$"
# the statistics' tab each kind the welcome asks about feeds
TAB_OF_KIND = {
    "movie": "movies",
    "series": "series",
    "book": "books",
    "audiobook": "audiobooks",
    "game": "games",
}
IMAGE_SIZE = r"^(w92|w154|w185|w300|w342|w500|w780|w1280|h632|original)$"


def _zone(tz: str) -> str:
    try:
        return ZoneInfo(tz).key
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValidationFailed("Unknown time zone.", code="media.invalid_time_zone") from exc


# 027: statistics a member unlocks in the shop (``statistic`` products, ``media.insights.<name>``) — the
# server leaves their data out for the others
LOCKABLE_INSIGHTS: dict[str, tuple[str, Any]] = {
    "when": ("heatmap", []),
    "genres": ("genres", []),
    "people": ("people", []),
    "decades": ("decades", []),
    "records": ("records", {}),
    "box_office": ("box_office", None),
    "platforms": ("platforms", []),
}


# 061: more of the statistics sold — the tabs in depth, the long history (the year to date, one year, all
# time), the whole server's view, and the deeper statistics of « My requests »; a minimum stays free
LOCKABLE_TABS = ("casting", "production", "playback", "profile")
LONG_PERIODS = re.compile(r"^(ytd|all|\d{4})$")
HISTORY = "media.insights.history"
SERVER = "media.insights.server"
LOCKABLE_REQUESTS: dict[str, tuple[str, Any]] = {
    "watched": ("watched", None),
    "ranking": ("ranking", None),
    "top_watched": ("top_watched", []),
    "genres": ("genres", None),
    "acquisition": ("acquisition", None),
    "audience_titles": ("audience_titles", None),  # issue 222: my requests by their audience, my rank
    "leaders": ("leaders", None),  # issue 222: the requesters' podiums
    "audience_depth": ("audience_depth", None),  # issue 222: reactivity, genres, kinds, against the server
}


class StatisticLocked(Forbidden):
    default_code = "media.statistic_locked"
    default_title = "This statistic is unlocked in the shop"


async def _locked_statistics(module: Any, principal: Principal) -> set[str]:
    """The statistics on sale this member does not own (``media.insights.*``, ``media.requests.*``) —
    the administrators' too (issue 115: they unlock them like every member)."""
    try:
        providers = module.capabilities.system_providers(COSMETICS)
    except Exception:
        return set()
    if not providers:
        return set()
    shop = providers[0].provider
    sold = {v for v in await shop.sold("statistic", "statistic") if v.startswith("media.")}
    if not sold:
        return set()
    return sold - set(await shop.owned(_me(principal), "statistic", "statistic"))


async def _locked_insights(module: Any, principal: Principal) -> list[str]:
    locked = await _locked_statistics(module, principal)
    return sorted(
        name
        for key in locked
        if (name := key.removeprefix("media.insights.")) in LOCKABLE_INSIGHTS
        and key.startswith("media.insights.")
    )


async def _guard_filters(module: Any, principal: Principal, period: str, scope: str) -> set[str]:
    locked = await _locked_statistics(module, principal)
    if HISTORY in locked and LONG_PERIODS.match(period):
        raise StatisticLocked("The long history is unlocked in the shop.")
    if SERVER in locked and scope == "all":
        raise StatisticLocked("The whole server's statistics are unlocked in the shop.")
    return locked


async def _scoped(module: Any, principal: Principal, scope: str) -> UUID | frozenset[UUID] | None:
    """Whose statistics: mine, the server's (``None``), or (032) my household's — its master and (issue 441)
    each of its profiles (what they watched with the portal's player is theirs). Issue 443: a master's own
    include its profiles' in a common pot (its account is the household's)."""
    if scope == "all":
        return None
    me = _me(principal)
    owner = await link_holder(module.capabilities, me)
    if scope == "household":
        return frozenset({owner, *await profiles_of(module.capabilities, owner)})
    if owner == me and await _pot(module, me):
        profiles = await profiles_of(module.capabilities, me)
        return frozenset({me, *profiles}) if profiles else me
    return me


TIMELINE_MEMBERS = 8  # issue 484: the most active ones, the rest together


async def _timeline_members(module: Any, principal: Principal, data: dict[str, Any], *, named: bool) -> None:
    """Issue 484: the activity chart by member — a household's members and a media manager's server by name,
    the server for a member as « you » and « the other members » (no one else told apart); the most active
    first, past eight the others together, the plays nobody is linked to apart."""
    points = data["timeline"]["points"]
    me = str(_me(principal))
    total: dict[str, float] = {}
    for point in points:
        for key, value in (point.get("members") or {}).items():
            total[key] = total.get(key, 0.0) + value["seconds"]

    def group(key: str) -> str:
        if key == NIL:
            return "unattributed"
        if not named:
            return "me" if key == me else "others"
        return key

    ranked = sorted((k for k in total if group(k) not in ("unattributed", "others")), key=lambda k: -total[k])
    kept = set(ranked[:TIMELINE_MEMBERS])
    for point in points:
        merged: dict[str, dict[str, float]] = {}
        for key, value in (point.pop("members", None) or {}).items():
            into = group(key)
            if into not in ("me", "unattributed", "others") and into not in kept:
                into = "others"
            slot = merged.setdefault(into, {"seconds": 0.0, "plays": 0})
            slot["seconds"] += value["seconds"]
            slot["plays"] += value["plays"]
        point["members"] = merged
    names: dict[str, str] = {}
    directory = module.capabilities.system_providers(IDENTITY_DIRECTORY) if named and kept else []
    for key in sorted(kept):
        try:
            summary = await directory[0].provider.get_user_summary(UUID(key)) if directory else None
        except Exception:
            summary = None
        if summary is not None and summary.display_name:
            names[key] = summary.display_name  # a household profile too (its name, never its login)
    present = {key for point in points for key in point["members"]}
    order = [k for k in ranked if k in kept] + ["me", "others", "unattributed"]
    data["timeline"]["members"] = [
        {"key": key, "name": names.get(key), "me": key in (me, "me")} for key in order if key in present
    ]


async def _pot(module: Any, owner: UUID) -> bool:
    """Issue 443: the master's household economy is a common pot (the default)."""
    household = module.gate._household()
    economy = getattr(household, "economy_of", None) if household is not None else None
    try:
        return economy is None or await economy(owner) == "pot"
    except Exception:
        return True


class SpanUseOut(BaseModel):
    start: str
    end: str
    used: int
    allowed: int | None = None  # none: as long as the span lasts


class SpanOut(BaseModel):
    start: str
    end: str
    minutes: int | None = None


class ScreenTimeOut(BaseModel):
    used: int  # minutes today in the portal's player and reader
    allowed: int | None = None  # minutes a day its master allows (none: no daily limit)
    # issue 432: whether it may watch now, the span it is in, today's spans and the next one
    open: bool = True
    slot: SpanUseOut | None = None
    slots: list[SpanOut] = []
    next: SpanOut | None = None
    scope: Literal["media", "portal"] = "media"  # issue 439: its media only, or all of its time on the portal


@router.post("/me/media/screen-time/beat", response_model=ScreenTimeOut | None)
async def screen_beat(principal: Reader, module: Module) -> ScreenTimeOut | None:
    """Issue 439: a profile whose master counts all of Portalab is on the portal (its tab in view) — one
    minute more (one a minute at most), and its screen time now."""
    me = _me(principal)
    await module.gate.beat(me)
    now = await module.gate.screen_now(me)
    return ScreenTimeOut.model_validate(now) if now is not None else None


@router.get("/me/media/screen-time", response_model=ScreenTimeOut | None)
async def screen_time(principal: Reader, module: Module, profile: UUID | None = None) -> ScreenTimeOut | None:
    """032: a household profile's screen time today — mine, or (its master) one of my profiles'."""
    me = _me(principal)
    whom = profile or me
    if whom != me and (
        principal.profile_of is not None or await link_holder(module.capabilities, whom) != me
    ):
        raise MediaNotFound("This profile does not exist.")
    now = await module.gate.screen_now(whom)
    return ScreenTimeOut.model_validate(now) if now is not None else None


class FamilyLastOut(BaseModel):
    title: str
    kind: str
    object_id: UUID | None = None
    at: datetime


class FamilyMemberOut(BaseModel):
    user_id: UUID
    minutes: int  # watched, read or played over the window
    plays: int
    finished: int
    kinds: dict[str, int]  # minutes by kind of media
    series: list[int]  # minutes day by day, the oldest first (today last)
    streak: int  # days in a row with something watched
    last: FamilyLastOut | None = None
    screen: ScreenTimeOut | None = None  # a restricted profile's screen time now


class FamilyActivityOut(BaseModel):
    days: int
    members: list[FamilyMemberOut]


@router.get("/me/media/household", response_model=FamilyActivityOut)
async def family(
    principal: Reader, module: Module, days: Annotated[int, Query(ge=1, le=30)] = 7
) -> FamilyActivityOut:
    """Issue 428: the household's dashboard — each member's watching lately (every member sees it)."""
    me = _me(principal)
    owner = await link_holder(module.capabilities, me)
    household = module.gate._household()
    profiles: list[UUID] = []
    if household is not None:
        try:
            profiles = sorted(await household.profiles_of(owner))
        except Exception:
            profiles = []
    members = [owner, *profiles]
    today = await module.gate._day_start()
    found = await family_activity(module.database, members, today, days)
    out = []
    for member in found:
        now = await module.gate.screen_now(member.user_id) if member.user_id != owner else None
        out.append(
            FamilyMemberOut(
                user_id=member.user_id,
                minutes=member.minutes,
                plays=member.plays,
                finished=member.finished,
                kinds=member.kinds,
                series=member.series,
                streak=member.streak,
                last=FamilyLastOut.model_validate(member.last) if member.last else None,
                screen=ScreenTimeOut.model_validate(now) if now is not None else None,
            )
        )
    return FamilyActivityOut(days=days, members=out)


@router.get("/me/media/insights/locked")
async def locked_statistics(principal: Reader, module: Module) -> dict[str, list[str]]:
    """061: what is still to unlock in the shop — sections, tabs, filters and request statistics."""
    return {"locked": sorted(await _locked_statistics(module, principal))}


@router.get("/media/insights/categories")
async def insight_categories(principal: Reader, module: Module) -> dict[str, list[str]]:
    """#283: the statistics' tabs a configured service feeds — a catalog or a history of that kind, the radio
    when a station is connected, the requests when a request service is."""

    def connected(capability: str) -> set[UUID]:
        try:
            registrations = module.capabilities.system_providers(capability)
        except Exception:
            return set()
        out = set()
        for registration in registrations:
            try:
                out.add(UUID(registration.instance_ref))
            except ValueError:
                continue
        return out

    stations = connected(RADIO)
    services = connected(LIBRARY) | connected(ACTIVITY_HISTORY) | stations
    categories = await module.insights.categories(sorted(services), radio=bool(stations))
    # what the member did not come for has no tab of its own
    left_out = await _ignored_tabs(module, principal)
    categories = [c for c in categories if c not in left_out]
    return {"categories": [*categories, *(["requests"] if connected(REQUESTS) else [])]}


async def _ignored_tabs(module: Any, principal: Principal) -> frozenset[str]:
    kinds = await module.gate.ignored_kinds(principal)
    return frozenset(tab for kind, tab in TAB_OF_KIND.items() if kind in kinds)


@router.get("/media/insights")
async def insights(
    principal: Reader,
    module: Module,
    period: Annotated[str, Query(pattern=INSIGHT_PERIOD)] = "30d",
    category: Annotated[str, Query(pattern=INSIGHT_CATEGORY)] = "all",
    scope: Literal["me", "household", "all"] = "me",
    tz: Annotated[str, Query(max_length=64)] = "UTC",
) -> dict[str, Any]:
    """What was watched, listened to and read — mine, or the server's (anonymous unless media manager)."""
    await _guard_filters(module, principal, period, scope)
    manager = await module.authorizer.is_allowed(principal, MEDIA_MANAGE)
    data = await module.insights.overview(
        period=period,
        category=category,
        user=await _scoped(module, principal, scope),
        manager=manager,
        tz=_zone(tz),
        by_member=scope in ("household", "all"),
    )
    if scope in ("household", "all"):
        await _timeline_members(module, principal, data, named=scope == "household" or manager)
    locked = await _locked_insights(module, principal)
    for name in locked:
        key, empty = LOCKABLE_INSIGHTS[name]
        data[key] = empty
    data["locked"] = locked
    if scope == "all" and manager and (data.get("members") or data.get("recent")):
        names = {str(m.id): m.display_name or m.login for m in await module.accounts.members()}
        for row in data.get("members") or []:
            row["name"] = names.get(row["user_id"]) if row["user_id"] else None
        for row in data.get("recent") or []:
            row["member"] = names.get(row["user_id"]) if row.get("user_id") else None
    if scope == "me":  # the titles of what the member did not come for stay out of their lists
        data = await module.gate.scrub(principal, data)
    works = [UUID(w["id"]) for w in data["top_works"] if w.get("id")]
    if data.get("box_office"):
        works += [UUID(f["id"]) for f in data["box_office"]["top"]]
    works += [UUID(r["work_id"]) for r in data.get("recent") or [] if r.get("work_id")]
    images = await posters(module.database, works)
    for work in [*data["top_works"], *((data.get("box_office") or {}).get("top") or [])]:
        work["image_id"] = images.get(UUID(work["id"])) if work.get("id") else None
    for row in data.get("recent") or []:
        row["image_id"] = images.get(UUID(row["work_id"])) if row.get("work_id") else None
    await _provider_posters(module, data)
    faces = await portraits(module.database, [p["name"] for p in data.get("people") or []])
    for person in data.get("people") or []:
        person["image"] = faces.get(person["name"])  # 027: their portrait, as on the Casting tab
    data["manager"] = manager
    return data


@router.get("/media/insights/library")
async def library_insights(
    principal: Reader,
    module: Module,
    period: Annotated[str, Query(pattern=INSIGHT_PERIOD)] = "30d",
    category: Annotated[str, Query(pattern=INSIGHT_CATEGORY)] = "all",
) -> dict[str, Any]:
    """Issue 652: the libraries themselves — their titles by kind and genre, what came in over the period, the
    years they came out, and how much of them the member, their household and the community played."""
    await _guard_filters(module, principal, period, "me")
    me = _me(principal)
    owner = await link_holder(module.capabilities, me)
    household = (
        await _scoped(module, principal, "household")
        if await profiles_of(module.capabilities, owner)
        else None
    )
    data = await module.library_insights.overview(
        period=period, category=category, me=await _scoped(module, principal, "me"), household=household
    )
    data = cast(
        dict[str, Any], await module.gate.scrub(principal, data)
    )  # a title kept from them: never shown
    images = await posters(module.database, [UUID(r["id"]) for r in data["recent"]])
    for row in data["recent"]:
        row["image_id"] = images.get(UUID(row["id"]))
    return data


@router.get("/media/insights/{section}")
async def insights_section(
    principal: Reader,
    module: Module,
    section: Annotated[str, Path(pattern=r"^(casting|production|playback|profile)$")],
    period: Annotated[str, Query(pattern=INSIGHT_PERIOD)] = "30d",
    category: Annotated[str, Query(pattern=INSIGHT_CATEGORY)] = "all",
    scope: Literal["me", "household", "all"] = "me",
    tz: Annotated[str, Query(max_length=64)] = "UTC",
) -> dict[str, Any]:
    """027: one tab of the statistics in depth (casting, production, playback, profile), compared with the
    previous period — mine, or the server's (devices only for « me » and media managers)."""
    locked = await _guard_filters(module, principal, period, scope)
    if f"media.insights.tab.{section}" in locked:
        raise StatisticLocked("This tab is unlocked in the shop.")
    manager = await module.authorizer.is_allowed(principal, MEDIA_MANAGE)
    data = await module.deep_insights.section(
        section,
        period=period,
        category=category,
        user=await _scoped(module, principal, scope),
        detailed=scope != "all" or manager,
        tz=_zone(tz),
    )
    films = [*(data.get("successes") or []), *(data.get("flops") or [])]
    films += [data[k] for k in ("most_expensive", "cheapest", "most_profitable") if data.get(k)]
    images = await posters(module.database, (UUID(f["id"]) for f in films))
    for film in films:
        film["image_id"] = images.get(UUID(film["id"]))
    return data


LOOKUP_KIND = {"movie": "movie", "series": "series", "episode": "series"}


async def _provider_posters(module: MediaModule, data: dict[str, Any]) -> None:
    """027: titles the library does not hold (live TV, a film seen elsewhere…) get the metadata provider's
    poster — looked up a few at a time, then remembered by the enricher."""
    gate = asyncio.Semaphore(6)

    async def fill(row: dict[str, Any], kinds: tuple[str, ...], title: str) -> None:
        async with gate:
            for kind in kinds:  # live TV: a show, else a film shown on a channel
                row["poster_ref"] = await module.enricher.poster(kind, {}, title, row.get("year"))
                if row["poster_ref"]:
                    break

    def kinds_of(row: dict[str, Any]) -> tuple[str, ...]:
        if row["kind"] == "live":
            return ("series", "movie")
        known = LOOKUP_KIND.get(row["kind"])
        return (known,) if known else ()

    pending = []
    for row in data["top_works"]:
        if row.get("image_id") is None and kinds_of(row) and row.get("title"):
            pending.append(fill(row, kinds_of(row), row["title"]))
    for row in data.get("recent") or []:
        if row.get("image_id") is None and kinds_of(row):
            pending.append(fill(row, kinds_of(row), row.get("parent_title") or row["title"]))
    await asyncio.gather(*pending[:30])


@router.get("/media/leaving")
async def leaving_marks(principal: Reader, module: Module) -> dict[str, Any]:
    """#57: every title the library's cleanup will delete (or some of its seasons), with the day it goes —
    the badge on the posters wherever they show; empty when no cleanup tool is set up."""
    if not module.cleanup.configured():
        return {"items": []}
    return {"items": await module.cleanup.marks(await module.gate.hidden(principal))}


@router.get("/media/upcoming")
async def upcoming(
    _: Reader, module: Module, days: Annotated[int, Query(ge=1, le=120)] = 30
) -> dict[str, Any]:
    return {"items": await module.upcoming.list(days)}


@router.get("/media/metadata-images")
async def metadata_image(
    _: Reader,
    module: Module,
    ref: Annotated[str, Query(pattern=r"^/[A-Za-z0-9_-]{1,64}\.(jpg|jpeg|png|svg)$")],
    size: Annotated[str, Query(pattern=IMAGE_SIZE)] = "w500",
) -> Response:
    """A metadata provider image (backdrop, portrait…), served by the portal: browsers never call TMDB."""
    try:
        data = await module.enricher.image(ref, size)
    except LookupError as exc:
        raise MediaNotFound("No metadata provider is connected.") from exc
    except Exception as exc:
        raise Unavailable("The image cannot be fetched right now.", code="media.image_unavailable") from exc
    media_type = (
        "image/png" if ref.endswith(".png") else "image/svg+xml" if ref.endswith(".svg") else "image/jpeg"
    )
    return Response(
        content=data,
        media_type=media_type,
        headers={
            "Cache-Control": "private, max-age=2592000, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        },
    )


@router.get("/media/artwork-images")
async def artwork_image(
    _: Reader,
    module: Module,
    ref: Annotated[str, Query(pattern=r"^/fanart/[A-Za-z0-9/_.-]{1,200}\.(jpg|jpeg|png)$")],
    preview: bool = False,
) -> Response:
    """Issue 229: an art site's image (fanart.tv: a work's background, clearart…), served by the portal."""
    try:
        data = await module.enricher.artwork_image(ref, preview)
    except LookupError as exc:
        raise MediaNotFound("No art site is connected.") from exc
    except Exception as exc:
        raise Unavailable("The image cannot be fetched right now.", code="media.image_unavailable") from exc
    return Response(
        content=data,
        media_type="image/png" if ref.endswith(".png") else "image/jpeg",
        headers={
            "Cache-Control": "private, max-age=2592000, immutable",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
        },
    )


@router.get("/media/{object_id}/metadata")
async def object_metadata(_: Reader, object_id: UUID, module: Module) -> dict[str, Any]:
    """Enriched details of a film or a series (backdrop, cast, saga, budget, revenue…), when known."""
    row = await module.enricher.details(object_id)
    if row is None:
        raise MediaNotFound("No enriched details for this title yet.")
    return {"provider": row.provider, "language": row.language, "fetched_at": row.fetched_at, **row.data}


class MediaAgesOut(BaseModel):
    ages: dict[str, int]  # issue 434: each title's age rating, -1 for an unrated one (unknown ids left out)


class RatingPolicyOut(BaseModel):
    """Issue 478: how the portal reads a title's age for the household's profiles (its administrator's)."""

    country: str | None  # the portal's country (its system language's)
    order: str  # « tv,home,cinema »…, or « strictest »
    also: list[str]  # other countries whose ratings count too (the strictest wins)


@router.get("/media/ratings/policy", response_model=RatingPolicyOut)
async def rating_policy(principal: Reader, module: Module) -> RatingPolicyOut:
    """Issue 478: the administrator's classification policy — what « as the portal » means for a profile."""
    return RatingPolicyOut(
        country=await module.gate.country(),
        order=await module.gate.rating_order(),
        also=list(await module.gate.also_countries()),
    )


class KeywordsOut(BaseModel):
    keywords: list[str]  # issue 478: the library's metadata keywords matching what was typed


@router.get("/media/keywords", response_model=KeywordsOut)
async def media_keywords(
    principal: Reader, module: Module, q: Annotated[str, Query(max_length=60)] = ""
) -> KeywordsOut:
    """Issue 478: the metadata keywords a master may keep a profile from (TMDB's, in the library) — none for
    a household profile (the keywords of titles kept from it are not its to read)."""
    if principal.profile_of is not None:
        return KeywordsOut(keywords=[])
    return KeywordsOut(keywords=await module.gate.keywords(q))


@router.get("/media/ages", response_model=MediaAgesOut)
async def media_ages(
    principal: Reader, module: Module, ids: Annotated[str, Query(max_length=4000)] = ""
) -> MediaAgesOut:
    """Issue 434: the age ratings of the titles a page shows (its thumbnails' badges), in one call."""
    wanted: list[UUID] = []
    for part in ids.split(",")[:100]:
        try:
            wanted.append(UUID(part.strip()))
        except ValueError:
            continue
    known = await module.gate.ages(wanted, unrated=-1, viewer=principal)  # issue 478: its own countries
    return MediaAgesOut(ages={str(k): v for k, v in known.items()})


@router.get("/media/{object_id}", response_model=MediaDetail)
async def detail(principal: Reader, object_id: UUID, module: Module) -> MediaDetail:
    view = _detail(await module.catalog.get(principal, object_id))
    rating = await module.gate.rating(object_id, principal)  # 032: shown on the title's page
    kept = await module.gate.kept(principal, object_id, view.title)  # 432: shown, not opened
    return view.model_copy(
        update={
            "age_rating": AgeRating.model_validate(rating),
            "restricted": KeptOut(
                rating=kept["rating"],
                reason=kept["reason"],
                can_ask=kept["can_ask"],
                warnings=kept.get("warnings") or [],
            )
            if kept is not None
            else None,
        }
    )


@router.get("/media/{object_id}/journey")
async def journey(principal: Reader, object_id: UUID, module: Module) -> dict[str, Any]:
    """027: where this title's request stands — asked, approved, released, searched, downloading,
    imported, available — with the download managers' and torrent clients' facts. The indexers' search is
    offered only to members who unlocked it."""
    body = await module.journey.journey(principal, object_id)
    if body.get("can_search") and not await module.authorizer.is_allowed(principal, MEDIA_RELEASE_SEARCH):
        body["can_search"], body["search"] = False, None
    return body


@router.post("/media/{object_id}/journey/search")
async def journey_search(principal: Searcher, object_id: UUID, module: Module) -> dict[str, Any]:
    """027: what the indexers offer for this title now (the download managers' interactive search; kept
    30 minutes — it is slow and loads the indexers)."""
    return await module.journey.search(principal, object_id)


@router.get("/media/{object_id}/leaving")
async def leaving(principal: Reader, object_id: UUID, module: Module) -> dict[str, Any]:
    """#57: whether the cleanup tool (Maintainerr) will delete this title (or some of its seasons), when,
    whether someone saved it — and how many rescues I have to save it."""
    await module.catalog.get(principal, object_id)  # a title I may see
    return await module.cleanup.status(object_id, _me(principal))


@router.get("/media/{object_id}/leaving/why")
async def leaving_why(principal: Reader, object_id: UUID, module: Module) -> dict[str, Any]:
    """Issue 677: why the title is on the deletion list — the conditions of its rule, without any member's
    name — and what takes it off: watching it when the rule looks at views, a watchlist, or only a rescue."""
    await module.catalog.get(principal, object_id)
    return {"reasons": await module.cleanup.why(object_id)}


@router.post("/media/{object_id}/leaving/keep")
async def leaving_keep(principal: Reader, object_id: UUID, module: Module) -> dict[str, Any]:
    """#57: spend one of my rescues: the cleanup tool excludes the title for good (for everyone)."""
    await module.catalog.get(principal, object_id)
    body = await module.cleanup.keep(object_id, _me(principal))
    await _audit(module, principal, "media.title_rescued", str(object_id), {"object_id": str(object_id)})
    return body


@router.get("/media/{object_id}/sections/{name}", response_model=MediaSectionOut)
async def section(principal: Reader, object_id: UUID, name: str, module: Module) -> MediaSectionOut:
    if name not in SECTIONS:
        raise MediaNotFound("This section does not exist.")
    loaded = await module.sections.load(name, object_id, principal)
    return MediaSectionOut(name=name, state=loaded.state, as_of=loaded.as_of, data=loaded.data)


# --- me ----------------------------------------------------------------------------------------------------
@router.get("/me/media/now-playing", response_model=list[MediaNowPlayingOut])
async def now_playing(principal: User, module: Module) -> list[MediaNowPlayingOut]:
    rows = await module.poller.now_playing(_me(principal))
    return [
        MediaNowPlayingOut(
            session=r.session_key.split(":", 1)[-1][:64],
            object_id=r.object_id,
            kind=r.kind,
            state=r.state,
            position_s=r.position_s,
            duration_s=r.duration_s,
            updated_at=r.updated_at,
        )
        for r in rows
    ]


@router.get("/me/media/history", response_model=list[MediaHistoryOut])
async def my_history(
    principal: User,
    module: Module,
    before: datetime | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> list[MediaHistoryOut]:
    rows = await module.history.history(_me(principal), limit=limit, before=before)
    return [
        MediaHistoryOut(
            object_id=o.id, kind=o.kind, title=o.title, occurred_at=h.occurred_at, completed=h.completed
        )
        for h, o in rows
    ]


@router.get("/me/media/continue", response_model=list[MediaContinueOut])
async def my_continue(principal: User, module: Module) -> list[MediaContinueOut]:
    rows = await module.history.continue_items(_me(principal))
    return [
        MediaContinueOut(
            object_id=o.id,
            kind=o.kind,
            title=o.title,
            percent=p.percent,
            resume_position_s=p.resume_position_s,
            last_occurred_at=p.last_occurred_at,
        )
        for p, o in rows
    ]


@router.get("/me/media/journal")
async def my_journal(principal: User, module: Module) -> dict[str, Any]:
    """027 — the media home's own shelves, from the services' history (Plex/Tautulli, Grimmory…): what I am
    in the middle of and what I opened lately, with posters (the library's, else the metadata provider's)."""
    now = utc_now(module.clock)
    user = _me(principal)
    live = await module.player.continuing(user, limit=12)  # 027 (#23): the servers' own « Continue »
    going = await in_progress(
        module.database,
        user,
        now,
        limit=12,
        live=[resume_item(point, object_id) for point, object_id in live.points],
        skip_families=live.families,
    )
    lately = await recently(module.database, user, now, limit=16)
    return {
        "continue": await with_posters(module.database, module.enricher, going, lookups=12),
        "recent": await with_posters(module.database, module.enricher, lately, lookups=16),
    }


@router.get("/me/media/requests", response_model=MyMediaRequests)
async def my_requests(principal: Requester, module: Module) -> MyMediaRequests:
    user = _me(principal)
    rows = await module.requests.mine(user)
    return MyMediaRequests(items=[_request(r) for r in rows], quota=await _quota(module, user))


@router.get("/me/media/requests/insights")
async def my_requests_insights(
    principal: Requester,
    module: Module,
    period: Annotated[str, Query(pattern=INSIGHT_PERIOD)] = "365d",
    scope: Literal["me", "household", "all"] = "me",
) -> dict[str, Any]:
    """027: my requests over a period — funnel, kinds, over time, watched ratio, rank, top, genres; (the
    app's statistics) my household's or the whole server's too, as the media statistics."""
    user = _me(principal)
    locked_all = await _guard_filters(module, principal, period, scope)
    whose = await _scoped(module, principal, scope) if scope != "me" else user
    data = await module.request_insights.overview(user, period, principal, scope=scope, whose=whose)
    locked = sorted(name for name in LOCKABLE_REQUESTS if f"media.requests.{name}" in locked_all)
    for name in locked:  # 061: the deeper statistics are sold; their data stays on the server
        key, empty = LOCKABLE_REQUESTS[name]
        data[key] = empty
    data["locked"] = locked
    data["top_watched"] = await with_posters(module.database, module.enricher, data["top_watched"])
    if data.get("audience_titles"):
        items = data["audience_titles"]["items"]
        data["audience_titles"]["items"] = await with_posters(
            module.database, module.enricher, items, lookups=8
        )
    data["quota"] = await _quota(module, user)
    return data


@router.get("/me/media/requests/list")
async def my_requests_list(principal: Requester, module: Module) -> dict[str, Any]:
    """027: every request of mine with its poster (catalog, else the metadata provider's)."""
    rows = await module.request_insights.mine(_me(principal))
    stages = await module.request_insights.stages(rows)  # 027: the journey's words, not « processing »
    items = [
        {
            "request_id": str(r.id),
            "id": str(r.object_id) if r.object_id else None,
            "title": str((r.external_ref or {}).get("title") or "?"),
            "kind": kind_of(r),
            "state": r.state,
            "requested_at": r.requested_at.isoformat(),
            "updated_at": r.updated_at.isoformat(),
            **stages.get(r.id, {}),
            "_lookup": lookup_of(r),
            **told(r),
            **asked(r),  # 498: the platform, edition… the member gave
        }
        for r in rows
    ]
    return {"items": await with_posters(module.database, module.enricher, items, lookups=60)}


@router.get("/me/media/requests/{request_id}/journey")
async def my_request_journey(principal: Requester, request_id: UUID, module: Module) -> dict[str, Any]:
    """498: where a request of mine stands — a book's, a game's the team gets (asked, approved, with the
    team, in the library) with what I asked (platform, edition, language, note) and the team's word; a
    film's or a series' title once it is in the catalog."""
    body = await module.journey.of_request(principal, request_id)
    if body.get("can_search") and not await module.authorizer.is_allowed(principal, MEDIA_RELEASE_SEARCH):
        body["can_search"], body["search"] = False, None
    return body


@router.get("/me/media/requests/soon")
async def my_requests_soon(principal: Requester, module: Module) -> dict[str, Any]:
    """027: my requests being downloaded or imported now, or with a release date coming."""
    items = await module.request_insights.soon(_me(principal), limit=30)
    return {"items": await with_posters(module.database, module.enricher, items)}


@router.get("/me/media/links", response_model=list[MediaLinkOut])
async def my_links(principal: User, module: Module) -> list[MediaLinkOut]:
    return [_link(module, v) for v in await module.links.mine(_me(principal))]


@router.post("/me/media/links", response_model=MediaLinkOut, status_code=status.HTTP_201_CREATED)
async def add_link(principal: User, body: MediaLinkIn, module: Module) -> MediaLinkOut:
    view = await module.links.claim(_me(principal), body.service_id, body.external_user_id)
    return _link(module, view)


@router.post("/me/media/links/{link_id}/verify", response_model=MediaLinkOut)
async def verify_link(
    principal: User, link_id: UUID, body: MediaLinkVerifyIn, module: Module
) -> MediaLinkOut:
    return _link(module, await module.links.verify(_me(principal), link_id, body.proof))


@router.delete("/me/media/links/{link_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_link(principal: User, link_id: UUID, module: Module) -> Response:
    await module.links.remove(_me(principal), link_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


def vars_of(view: Any) -> dict[str, Any]:
    return {
        name: getattr(view, name)
        for name in ("id", "service_id", "external_user_id", "verified", "created_at", "username")
    }


def _link(module: MediaModule, view: Any) -> MediaLinkOut:
    """A member's link, with how they confirm it themselves (issue 587)."""
    return MediaLinkOut(**vars_of(view), confirmation=module.links.confirmation(view.service_id))


# --- administration --------------------------------------------------------------------------------------
async def _audit(
    module: MediaModule, principal: Principal, action: str, resource: str, context: dict[str, Any]
) -> None:
    async with module.database.unit_of_work() as uow:
        await module.audit.record(
            uow.session,
            AuditRecord(
                action=action,
                actor=principal,
                resource=ResourceRef("media", resource),
                decision="allow",
                result="success",
                context=context,
                sensitive=True,
            ),
        )


async def _confirm(
    module: MediaModule, principal: Principal, resource: str, payload: dict[str, Any], token: str | None
) -> None:
    providers = module.capabilities.system_providers(CONFIRMATIONS)
    if not providers:
        raise Unavailable("Confirmations are not available.", code="authz.unavailable")
    confirmations = providers[0].provider
    ref = ResourceRef("media", resource)
    if token is None:
        issued = await confirmations.issue(principal, MEDIA_MANAGE, ref, payload)
        raise ConfirmationRequired(
            "Merging or splitting changes the identity of catalog objects. Confirm to continue.",
            extensions={"confirmation": issued},
        )
    if not await confirmations.consume(token, principal, MEDIA_MANAGE, ref, payload):
        raise Forbidden("The confirmation is invalid or expired.", code="authz.confirmation_invalid")


# --- #3: the request service's quotas, steered from the portal ------------------------------------------
class QuotaKindIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    limit: int | None = Field(default=None, ge=0, le=1000)  # None: the default; 0: no limit
    days: int | None = Field(default=None, ge=0, le=3650)


class QuotaLimitsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    movie: QuotaKindIn = Field(default_factory=QuotaKindIn)
    tv: QuotaKindIn = Field(default_factory=QuotaKindIn)

    def limits(self) -> QuotaLimits:
        return QuotaLimits(
            movie_limit=self.movie.limit,
            movie_days=self.movie.days,
            tv_limit=self.tv.limit,
            tv_days=self.tv.days,
        )


class QuotaBulkIn(QuotaLimitsIn):
    accounts: list[Annotated[str, Field(pattern=r"^[A-Za-z0-9_-]{1,64}$")]] = Field(
        min_length=1, max_length=500
    )


@router.get("/admin/media/quotas")
async def quotas_overview(_: Manager, module: Module) -> dict[str, Any]:
    """#3: every account of the request service (Seerr) — the member it is, its own limits (films,
    series: requests per number of days), what it used and has left — and the service's defaults."""
    return await module.requests.service_quotas.overview()


@router.put("/admin/media/quotas/defaults")
async def quotas_set_defaults(principal: Manager, body: QuotaLimitsIn, module: Module) -> dict[str, Any]:
    """#3: the limits of every account that has none of its own."""
    await module.requests.service_quotas.set_defaults(body.limits())
    await _audit(module, principal, "media.quota_defaults_changed", "quotas", body.model_dump())
    return await module.requests.service_quotas.overview()


@router.put("/admin/media/quotas/accounts")
async def quotas_set_many(principal: Manager, body: QuotaBulkIn, module: Module) -> dict[str, Any]:
    """#3: the same limits for several accounts at once (a group of members); empty limits: the
    defaults again."""
    limits = body.limits()
    for account in body.accounts:
        await module.requests.service_quotas.set_limits(account, limits)
    context = {**body.model_dump(exclude={"accounts"}), "accounts": body.accounts}
    await _audit(module, principal, "media.quota_changed", "quotas", context)
    return await module.requests.service_quotas.overview()


@router.put("/admin/media/quotas/accounts/{account}")
async def quotas_set_one(
    principal: Manager,
    account: Annotated[str, Path(pattern=r"^[A-Za-z0-9_-]{1,64}$")],
    body: QuotaLimitsIn,
    module: Module,
) -> dict[str, Any]:
    """#3: one account's own limits (empty: the defaults again)."""
    await module.requests.service_quotas.set_limits(account, body.limits())
    await _audit(module, principal, "media.quota_changed", f"quotas:{account}", body.model_dump())
    return await module.requests.service_quotas.overview()


# --- #4: approving and declining members' requests ------------------------------------------------------
class RequestDecisionIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    reason: str | None = Field(default=None, max_length=500)


@router.get("/admin/media/requests")
async def requests_queue(
    _: Manager,
    module: Module,
    state: Annotated[str, Query(pattern=r"^(pending|open|all)$")] = "pending",
    user_id: UUID | None = None,
) -> dict[str, Any]:
    """#4: members' requests — the pending ones first — with who asked, the seasons and 4K, the poster,
    and the decision taken (by whom, why); or one member's only (their admin card)."""
    items = await module.moderation.queue(state, user=user_id)
    return {"items": await with_posters(module.database, module.enricher, items, lookups=60)}


@router.post("/admin/media/requests/{request_id}/approve")
async def request_approve(
    principal: Manager, request_id: UUID, body: RequestDecisionIn, module: Module
) -> dict[str, Any]:
    """#4: approve a request — the request service sends it to the download manager."""
    state = await module.moderation.decide(request_id, True, body.reason, principal.user_id)
    await _audit(
        module, principal, "media.request_approved", f"request:{request_id}", {"reason": body.reason}
    )
    return {"state": state}


@router.post("/admin/media/requests/{request_id}/decline")
async def request_decline(
    principal: Manager, request_id: UUID, body: RequestDecisionIn, module: Module
) -> dict[str, Any]:
    """#4: decline a request, with a reason the member reads; a bought unit comes back."""
    state = await module.moderation.decide(request_id, False, body.reason, principal.user_id)
    await _audit(
        module, principal, "media.request_declined", f"request:{request_id}", {"reason": body.reason}
    )
    return {"state": state}


@router.get("/admin/media/match-candidates", response_model=list[MediaMatchCandidateOut])
async def match_candidates(_: Manager, module: Module) -> list[MediaMatchCandidateOut]:
    async with module.database.session() as session:
        rows = (
            (
                await session.execute(
                    select(MatchCandidate)
                    .where(MatchCandidate.state == "proposed")
                    .order_by(MatchCandidate.score.desc())
                    .limit(200)
                )
            )
            .scalars()
            .all()
        )
        objects = {
            o.id: o
            for o in (
                await session.execute(
                    select(MediaObject).where(
                        MediaObject.id.in_([r.object_a for r in rows] + [r.object_b for r in rows])
                    )
                )
            ).scalars()
        }
    return [
        MediaMatchCandidateOut(
            id=r.id,
            object_a=_card(objects[r.object_a]),
            object_b=_card(objects[r.object_b]),
            score=r.score,
            evidence=r.evidence,
            state=r.state,
        )
        for r in rows
        if r.object_a in objects and r.object_b in objects
    ]


@router.post("/admin/media/match-candidates/{candidate_id}/reject", status_code=status.HTTP_204_NO_CONTENT)
async def reject_candidate(principal: Manager, candidate_id: UUID, module: Module) -> Response:
    async with module.database.unit_of_work() as uow:
        row = await uow.session.get(MatchCandidate, candidate_id, with_for_update=True)
        if row is None or row.state != "proposed":
            raise MediaNotFound("This candidate does not exist.")
        row.state, row.decided_at = "rejected", utc_now(module.clock)
    await _audit(module, principal, "media.match_rejected", str(candidate_id), {})
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/admin/media/merge")
async def merge(principal: Manager, body: MediaMergeIn, module: Module) -> dict[str, Any]:
    payload = {"survivor": str(body.survivor), "other": str(body.other)}
    await _confirm(module, principal, str(body.survivor), payload, body.confirmation)
    now = utc_now(module.clock)
    async with module.database.unit_of_work() as uow:
        entry = await module.identity.merge(uow.session, body.survivor, body.other, now)
        users = {
            r[0]
            for r in await uow.session.execute(
                select(PlaybackSession.user_id).where(PlaybackSession.object_id == body.survivor)
            )
            if r[0] is not None
        }
        await module.history.recompute(uow.session, users | await _history_users(uow.session, body.survivor))
        await module.writer.refresh(uow.session, body.survivor)
        await module.writer.publish(
            uow.session,
            "media.merged",
            {"object": str(body.survivor), "other": str(body.other)},
            f"media.merged:{entry.id}",
        )
        merge_id = entry.id
    await _audit(
        module,
        principal,
        "media.merged",
        str(body.survivor),
        {"other": str(body.other), "merge": str(merge_id)},
    )
    return {"merge": str(merge_id), "object": str(body.survivor)}


async def _history_users(session: Any, object_id: UUID) -> set[UUID]:
    from portalab.modules.media.models import HistoryEntry

    return {
        r[0]
        for r in await session.execute(
            select(HistoryEntry.user_id).where(HistoryEntry.object_id == object_id).distinct()
        )
    }


@router.post("/admin/media/split")
async def split(principal: Manager, body: MediaSplitIn, module: Module) -> dict[str, Any]:
    payload = {"merge": str(body.merge)}
    await _confirm(module, principal, str(body.merge), payload, body.confirmation)
    now = utc_now(module.clock)
    async with module.database.unit_of_work() as uow:
        entry = await module.identity.split(uow.session, body.merge, now)
        users = await _history_users(uow.session, entry.object_id) | await _history_users(
            uow.session, entry.other_id
        )
        await module.history.recompute(uow.session, users)
        for object_id in (entry.object_id, entry.other_id):
            await module.writer.refresh(uow.session, object_id)
        await module.writer.publish(
            uow.session,
            "media.split",
            {"object": str(entry.object_id), "other": str(entry.other_id)},
            f"media.split:{entry.id}",
        )
        restored = entry.other_id
    await _audit(module, principal, "media.split", str(body.merge), {"restored": str(restored)})
    return {"object": str(restored)}


@router.put("/admin/media/objects/{object_id}/overrides", response_model=MediaDetail)
async def overrides(
    principal: Manager, object_id: UUID, body: MediaOverridesIn, module: Module
) -> MediaDetail:
    unknown = set(body.fields) - set(FIELDS)
    if unknown:
        raise ValidationFailed("Unknown field.", code="media.invalid", extensions={"fields": sorted(unknown)})
    now = utc_now(module.clock)
    async with module.database.unit_of_work() as uow:
        if await uow.session.get(MediaObject, object_id) is None:
            raise MediaNotFound("This object does not exist.")
        for name, value in body.fields.items():
            if value is None:
                await uow.session.execute(
                    delete(FieldCandidate).where(
                        FieldCandidate.object_id == object_id,
                        FieldCandidate.field == name,
                        FieldCandidate.source_system == ADMIN,
                    )
                )
                continue
            values = {"value": value, "observed_at": now, "source_item_id": None}
            await uow.session.execute(
                insert(FieldCandidate)
                .values(object_id=object_id, field=name, source_system=ADMIN, **values)
                .on_conflict_do_update(index_elements=["object_id", "field", "source_system"], set_=values)
            )
        await module.writer.refresh(uow.session, object_id)
    await _audit(module, principal, "media.override_changed", str(object_id), {"fields": sorted(body.fields)})
    return _detail(await module.catalog.get(principal, object_id))


@router.get("/admin/media/unlinked-activity")
async def unlinked(_: Manager, module: Module) -> list[dict[str, Any]]:
    async with module.database.session() as session:
        rows = await session.execute(
            select(PlaybackSession.service_id, func.count(), func.max(PlaybackSession.updated_at))
            .where(PlaybackSession.user_id.is_(None))
            .group_by(PlaybackSession.service_id)
        )
        return [  # counts per service only: no account names, titles or devices
            {
                "service_id": str(service),
                "sessions": int(count),
                "last_at": last.isoformat() if last else None,
            }
            for service, count, last in rows
        ]


class AccountLinkIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    external_user_id: str = Field(min_length=1, max_length=200)
    user_id: UUID | None = None


class ApplySuggestionsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    service_id: UUID | None = None


def _suggestion(value: tuple[UUID, str] | None) -> dict[str, str] | None:
    return {"user_id": str(value[0]), "reason": value[1]} if value else None


@router.get("/admin/media/accounts")
async def service_accounts(_: Manager, module: Module) -> dict[str, Any]:
    """027: every account of the connected services, its member (or a suggestion) — for the mapping screen."""
    blocks, members = await module.accounts.overview()
    return {
        "services": [
            {
                "service_id": b.service_id,
                "name": b.name,
                "connector": b.connector,
                "available": b.available,
                "accounts": [
                    {
                        "external_id": a.external_id,
                        "username": a.username,
                        "display_name": a.display_name,
                        "email": a.email,
                        "linked_user_id": str(a.linked_user_id) if a.linked_user_id else None,
                        "verified": a.verified,
                        "suggestion": (
                            {"user_id": str(a.suggestion[0]), "reason": a.suggestion[1]}
                            if a.suggestion
                            else None
                        ),
                        "unlinked_sessions": a.unlinked_sessions,
                        "active": a.active,
                    }
                    for a in b.accounts
                ],
            }
            for b in blocks
        ],
        "members": [
            {"id": str(m.id), "login": m.login, "display_name": m.display_name, "email": m.email}
            for m in members
        ],
    }


@router.put("/admin/media/accounts/{service_id}")
async def link_service_account(
    principal: Manager, service_id: UUID, body: AccountLinkIn, module: Module
) -> dict[str, Any]:
    attributed = await module.accounts.link(service_id, body.external_user_id, body.user_id)
    await _audit(
        module,
        principal,
        "media.account_linked" if body.user_id else "media.account_unlinked",
        str(service_id),
        {"attributed_sessions": attributed},
    )
    return {"linked": body.user_id is not None, "attributed_sessions": attributed}


@router.post("/admin/media/accounts/apply-suggestions")
async def apply_account_suggestions(
    principal: Manager, body: ApplySuggestionsIn, module: Module
) -> dict[str, int]:
    made = await module.accounts.apply_suggestions(body.service_id)
    await _audit(module, principal, "media.account_suggestions_applied", "accounts", {"linked": made})
    return {"linked": made}


@router.post("/admin/media/links/{link_id}/verify", response_model=MediaLinkOut)
async def admin_verify_link(principal: Manager, link_id: UUID, module: Module) -> MediaLinkOut:
    view = await module.links.verify(None, link_id, None)
    await _audit(module, principal, "media.link_verified", str(link_id), {})
    return MediaLinkOut(**vars_of(view))


@router.get("/admin/media/status")
async def admin_status(_: Manager, module: Module) -> dict[str, Any]:
    return await module.status()


@router.get("/admin/media/overview")
async def admin_overview(_: Manager, module: Module) -> dict[str, Any]:
    """Issue 579: the media at a glance — titles per kind, ids coverage, services, enrichment, covers."""
    names = await module.accounts.service_names()
    async with module.database.session() as session:
        return await media_overview(session, names, module.clock)


@router.post("/admin/media/images/catch-up", status_code=status.HTTP_202_ACCEPTED)
async def admin_images_catch_up(principal: Manager, module: Module) -> dict[str, bool]:
    """Issue 576: check every stored cover (a file gone is forgotten) and fetch again every missing one,
    what the portal shows first — after a restore without the images, or whenever covers are missing."""
    now = utc_now(module.clock)
    async with module.database.unit_of_work() as uow:
        result = await enqueue(
            uow.session,
            kind=CATCH_UP_JOB,
            dedup_key=f"{CATCH_UP_JOB}:admin:{now.strftime('%Y%m%d%H')}{now.minute // 10}",
            max_attempts=3,
        )
        await module.audit.record(
            uow.session,
            AuditRecord(
                action="media.images_catch_up",
                actor=principal,
                resource=ResourceRef("media", "images"),
                decision="allow",
                result="success",
                context={},
            ),
        )
    return {"queued": result.created}


@router.get("/admin/media/insights/sources")
async def insight_sources(_: Manager, module: Module) -> dict[str, Any]:
    """Where the history ingestion of each service stands (backfill, incremental, last error), and the
    metadata enrichment progress."""
    names = await module.accounts.service_names()
    async with module.database.session() as session:
        cursors = list((await session.execute(select(ActivityCursor))).scalars())
        per_service = await session.execute(
            select(Activity.service_id, func.count()).group_by(Activity.service_id)
        )
        counts: dict[UUID, int] = {service: int(n) for service, n in per_service.all()}
        per_status = await session.execute(
            select(ObjectMetadata.status, func.count()).group_by(ObjectMetadata.status)
        )
        metadata: dict[str, int] = {state: int(n) for state, n in per_status.all()}
        unattributed = await session.scalar(select(func.count()).where(Activity.user_id.is_(None)))
        eligible = await session.scalar(
            select(func.count()).where(MediaObject.kind.in_(ENRICHED_KINDS), MediaObject.status == "active")
        )
    tasks = await module.ingestor.progress.all()
    behind = await module.ingestor.behind()  # 027 (#24): a richest source no longer receiving plays
    now = utc_now(module.clock)

    def live(task: str) -> dict[str, Any]:
        row = tasks.get(task)
        # a task silent for 10 minutes is not running any more (worker restarted mid-run)
        running = bool(row and row.running_since and now - row.updated_at < timedelta(minutes=10))
        return {
            "running": running,
            "since": row.running_since if row and running else None,
            "done": int(row.done) if row else None,
            "total": int(row.total) if row and row.total is not None else None,
        }

    return {
        "sources": [
            {
                "service_id": str(c.service_id),
                "name": names.get(str(c.service_id), str(c.service_id)),
                "source": c.source,
                "mode": c.mode,
                "items": int(counts.get(c.service_id, 0)),
                "watermark": c.watermark,
                "backfilled_at": c.backfilled_at,
                "last_run_at": c.last_run_at,
                "last_error": c.last_error,
                "behind_since": behind.get(c.service_id),
                "progress": live(history_task(c.service_id)),
            }
            for c in sorted(cursors, key=lambda c: names.get(str(c.service_id), ""))
        ],
        "metadata": {
            "provider": module.enricher.provider() is not None,
            "found": int(metadata.get("found", 0)),
            "missing": int(metadata.get("missing", 0)),
            "error": int(metadata.get("error", 0)),
            "eligible": int(eligible or 0),
            "progress": live(ENRICH_TASK),
        },
        "unattributed": int(unattributed or 0),
    }


@router.post("/admin/media/insights/sources/{service_id}/resync", status_code=status.HTTP_202_ACCEPTED)
async def resync_source(principal: Manager, service_id: UUID, module: Module) -> dict[str, str]:
    await module.ingestor.reset(service_id)
    await _audit(module, principal, "media.activity_resync", str(service_id), {})
    return {"state": "scheduled"}


class InsightsRunIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    what: Literal["history", "metadata"]


@router.post("/admin/media/insights/run", status_code=status.HTTP_202_ACCEPTED)
async def run_insights(principal: Manager, body: InsightsRunIn, module: Module) -> dict[str, str]:
    """Update now: read the services' histories, or enrich more titles, without waiting for the schedule."""
    await module.run_now(body.what)
    await _audit(module, principal, "media.insights_run", body.what, {})
    return {"state": "scheduled"}


@router.post("/admin/media/objects/{object_id}/metadata/refresh")
async def refresh_metadata(principal: Manager, object_id: UUID, module: Module) -> dict[str, Any]:
    result = await module.enricher.refresh(object_id)
    if result is None:
        raise MediaNotFound("No metadata provider, or this title cannot be enriched.")
    await _audit(module, principal, "media.metadata_refreshed", str(object_id), {"status": result})
    return {"status": result}
