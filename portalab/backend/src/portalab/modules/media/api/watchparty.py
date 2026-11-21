"""HTTP API of watch parties (spec 033, contracts/watch-parties-api.md): choosing together, by swiping, a
film or a series of the libraries. Every route acts as the acting user; a party is told to its participants
only."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Query, status
from pydantic import BaseModel, ConfigDict, Field

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.modules.media.api.router import Module
from portalab.modules.media.permissions import MEDIA_WATCHPARTY
from portalab.modules.media.watchparty import rules

router = APIRouter(prefix="/api/v1/me/watch-parties", tags=["media"])
Party = Annotated[Principal, require(MEDIA_WATCHPARTY)]
Kind = Literal["movie", "series"]
Ids = Annotated[list[UUID], Field(max_length=rules.MAX_PARTICIPANTS)]


class WatchPartyFilters(BaseModel):
    model_config = ConfigDict(extra="forbid")

    genres: Annotated[list[Annotated[str, Field(max_length=60)]], Field(max_length=30)] = []
    without_genres: Annotated[list[Annotated[str, Field(max_length=60)]], Field(max_length=30)] = []
    countries: Annotated[list[Annotated[str, Field(max_length=2)]], Field(max_length=30)] = []
    languages: Annotated[list[Annotated[str, Field(max_length=60)]], Field(max_length=30)] = []
    year_from: int | None = None
    year_to: int | None = None
    min_rating: float | None = None
    runtime_min: int | None = None
    runtime_max: int | None = None
    seasons_max: int | None = None
    max_age: int | None = None
    include_seen: bool = False


class WatchPartyOption(BaseModel):
    key: str  # what the filters take
    label: str  # how the libraries write it


class WatchPartyFacets(BaseModel):
    total: int
    genres: list[WatchPartyOption]
    countries: list[str]
    languages: list[WatchPartyOption]
    year_min: int | None = None
    year_max: int | None = None


class WatchPartyPreviewIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: Kind
    filters: WatchPartyFilters = WatchPartyFilters()
    members: Ids = []
    profiles: Ids = []


class WatchPartyCount(BaseModel):
    count: int


class WatchPartyPerson(BaseModel):
    id: UUID
    display_name: str


class WatchPartyInvitable(BaseModel):
    members: list[WatchPartyPerson]
    profiles: list[WatchPartyPerson]


class WatchPartyCreateIn(WatchPartyPreviewIn):
    deck_size: Annotated[int, Field(ge=rules.DECK_MIN, le=rules.DECK_MAX)] = rules.DECK_DEFAULT
    rule_min: Annotated[int | None, Field(ge=2, le=rules.MAX_PARTICIPANTS)] = None
    screening_at: datetime


class WatchPartyCreated(BaseModel):
    id: UUID


class WatchPartyCastMember(BaseModel):
    name: str
    image: str | None = None  # a metadata image's reference (``/media/metadata-images?ref=``)


class WatchPartyCard(BaseModel):
    id: UUID
    kind: str
    title: str
    year: int | None = None
    image_id: UUID | None = None
    genres: list[str] = []
    overview: str | None = None
    rating: float | None = None
    runtime: int | None = None
    seasons: int | None = None
    age: int | None = None
    poster: str | None = None  # metadata image references, finer than the library's poster
    backdrop: str | None = None
    cast: list[WatchPartyCastMember] = []


class WatchPartyMe(BaseModel):
    id: UUID
    state: str
    answered: int
    total: int
    finished: bool


class WatchPartySummary(BaseModel):
    id: UUID
    kind: str
    state: str
    screening_at: datetime
    creator: WatchPartyPerson
    me: WatchPartyMe
    participants: int
    invited: int
    matches: int
    chosen: WatchPartyCard | None = None


class WatchPartyList(BaseModel):
    items: list[WatchPartySummary]


class WatchPartyParticipant(BaseModel):
    id: UUID
    display_name: str
    state: str
    finished: bool
    profile: bool


class WatchPartyMatch(BaseModel):
    card: WatchPartyCard
    likes: int
    matched_at: datetime | None = None


class WatchPartyTally(BaseModel):
    card: WatchPartyCard
    likes: int


class WatchPartyResult(BaseModel):
    nobody: bool
    matches: list[WatchPartyTally]
    closest: list[WatchPartyTally]


class WatchPartyView(WatchPartySummary):
    rule_min: int | None = None
    deck_size: int
    filters: dict[str, Any]
    can_manage: bool
    household: list[UUID]
    participants_list: list[WatchPartyParticipant]
    match_list: list[WatchPartyMatch]
    result: WatchPartyResult | None = None


class WatchPartyDeck(BaseModel):
    total: int
    answered: int
    cards: list[WatchPartyCard]


class WatchPartyVoteIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    object_id: UUID
    liked: bool


class WatchPartyVoteOut(BaseModel):
    answered: int
    total: int
    finished: bool
    match: WatchPartyMatch | None = None


class WatchPartyUndone(BaseModel):
    object_id: UUID


class WatchPartyAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accept: bool
    profiles: Ids = []


class WatchPartyParticipantsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    members: Ids = []
    profiles: Ids = []


class WatchPartyChangeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    screening_at: datetime | None = None
    chosen_id: UUID | None = None


class WatchPartyCloseIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    chosen_id: UUID


@router.get("/facets", response_model=WatchPartyFacets)
async def facets(
    principal: Party, module: Module, kind: Annotated[Kind, Query()] = "movie"
) -> WatchPartyFacets:
    """The values the filters offer for films or series: what the libraries hold."""
    return WatchPartyFacets.model_validate(await module.watch_parties.facets(kind))


@router.post("/preview", response_model=WatchPartyCount)
async def preview(body: WatchPartyPreviewIn, principal: Party, module: Module) -> WatchPartyCount:
    """How many library titles the filters and every listed participant's restrictions keep."""
    count = await module.watch_parties.preview(
        principal, body.kind, body.filters.model_dump(), body.members, body.profiles
    )
    return WatchPartyCount(count=count)


@router.get("/invitable", response_model=WatchPartyInvitable)
async def invitable(
    principal: Party, module: Module, q: Annotated[str | None, Query(max_length=80)] = None
) -> WatchPartyInvitable:
    """The members I can see in the community, and my household's profiles."""
    found = await module.watch_parties.invitable(principal, q)
    return WatchPartyInvitable.model_validate({"members": found.members, "profiles": found.profiles})


@router.post("", response_model=WatchPartyCreated, status_code=status.HTTP_201_CREATED)
async def create(body: WatchPartyCreateIn, principal: Party, module: Module) -> WatchPartyCreated:
    party = await module.watch_parties.create(
        principal,
        kind=body.kind,
        raw_filters=body.filters.model_dump(),
        deck_size=body.deck_size,
        rule_min=body.rule_min,
        screening_at=body.screening_at,
        members=body.members,
        profiles=body.profiles,
    )
    return WatchPartyCreated(id=party)


@router.get("", response_model=WatchPartyList)
async def mine(principal: Party, module: Module) -> WatchPartyList:
    """My parties: the open ones by screening time, then the last closed or cancelled."""
    return WatchPartyList.model_validate({"items": await module.watch_parties.mine(principal)})


@router.get("/{party_id}", response_model=WatchPartyView)
async def view(party_id: UUID, principal: Party, module: Module) -> WatchPartyView:
    return WatchPartyView.model_validate(await module.watch_parties.view(principal, party_id))


@router.get("/{party_id}/deck", response_model=WatchPartyDeck)
async def deck(party_id: UUID, principal: Party, module: Module) -> WatchPartyDeck:
    """The titles I have not answered yet, in my own order."""
    return WatchPartyDeck.model_validate(await module.watch_parties.deck(principal, party_id))


@router.post("/{party_id}/votes", response_model=WatchPartyVoteOut)
async def vote(party_id: UUID, body: WatchPartyVoteIn, principal: Party, module: Module) -> WatchPartyVoteOut:
    return WatchPartyVoteOut.model_validate(
        await module.watch_parties.vote(principal, party_id, body.object_id, body.liked)
    )


@router.delete("/{party_id}/votes/last", response_model=WatchPartyUndone)
async def undo(party_id: UUID, principal: Party, module: Module) -> WatchPartyUndone:
    return WatchPartyUndone(object_id=await module.watch_parties.undo(principal, party_id))


@router.post("/{party_id}/answer", status_code=status.HTTP_204_NO_CONTENT)
async def answer(party_id: UUID, body: WatchPartyAnswerIn, principal: Party, module: Module) -> None:
    await module.watch_parties.answer(principal, party_id, body.accept, body.profiles)


@router.post("/{party_id}/leave", status_code=status.HTTP_204_NO_CONTENT)
async def leave(party_id: UUID, principal: Party, module: Module) -> None:
    await module.watch_parties.leave(principal, party_id)


@router.post("/{party_id}/participants", status_code=status.HTTP_204_NO_CONTENT)
async def participants(
    party_id: UUID, body: WatchPartyParticipantsIn, principal: Party, module: Module
) -> None:
    await module.watch_parties.add(principal, party_id, body.members, body.profiles)


@router.patch("/{party_id}", status_code=status.HTTP_204_NO_CONTENT)
async def change(party_id: UUID, body: WatchPartyChangeIn, principal: Party, module: Module) -> None:
    await module.watch_parties.change(
        principal, party_id, screening_at=body.screening_at, chosen_id=body.chosen_id
    )


@router.post("/{party_id}/close", status_code=status.HTTP_204_NO_CONTENT)
async def close(party_id: UUID, body: WatchPartyCloseIn, principal: Party, module: Module) -> None:
    """« We have our title »: the party closes now, with this match as « the one »."""
    await module.watch_parties.close_with(principal, party_id, body.chosen_id)


@router.post("/{party_id}/cancel", status_code=status.HTTP_204_NO_CONTENT)
async def cancel(party_id: UUID, principal: Party, module: Module) -> None:
    await module.watch_parties.cancel(principal, party_id)
