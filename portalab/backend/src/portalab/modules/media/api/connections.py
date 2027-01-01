"""HTTP API of issue 682: a member's devices and places, what the library takes on the disk, a member next to
the others; for media managers, « À surveiller », the map of every connection and one member's. An address is
never told: the cities are, to their member and to managers."""

from datetime import datetime
from typing import Annotated, Any, Literal, cast
from uuid import UUID

from fastapi import APIRouter, Path, Query
from pydantic import BaseModel, ConfigDict, Field

from portalab.core.errors import NotFound
from portalab.modules.media.api.board import _named, _names
from portalab.modules.media.api.router import (
    INSIGHT_CATEGORY,
    INSIGHT_PERIOD,
    Manager,
    Module,
    Reader,
    StatisticLocked,
    User,
    _audit,
    _guard_filters,
    _me,
    _scoped,
)
from portalab.modules.media.connections.service import members_of
from portalab.modules.media.providers.insight_widgets import posters

router = APIRouter(prefix="/api/v1", tags=["media"])

Period = Annotated[str, Query(pattern=INSIGHT_PERIOD)]


class PlaceMemberOut(BaseModel):
    user_id: UUID | None  # none: an account nobody is linked to
    member: str | None = None
    plays: int


class PlayPlaceOut(BaseModel):
    city: str | None
    region: str | None
    country: str | None
    code: str | None
    latitude: float | None
    longitude: float | None
    plays: int
    seconds: float
    last_at: datetime
    members: list[PlaceMemberOut] | None = None  # the administrators' map


class PlayMapOut(BaseModel):
    places: list[PlayPlaceOut]
    home: int  # plays on the server's own network
    unknown: int  # plays from a place nobody knows
    portal: int  # plays in the portal's own player, whose address is the portal's
    countries: int


class DeviceOut(BaseModel):
    key: str
    name: str
    platform: str | None
    plays: int
    first_at: datetime
    last_at: datetime
    home: bool
    city: str | None
    country: str | None
    title: str | None  # what it played last (an episode: its series)
    converted: float | None  # the share of its plays the server had to convert
    verdict: Literal["mine", "not_mine"] | None
    watched: bool  # Tracearr is connected: the member can say whose it is
    ask: bool  # new on this account: worth asking whose it is


class DeviceAnswerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    verdict: Literal["mine", "not_mine"]


class WatchFactOut(BaseModel):
    field: str
    actual: str | None
    threshold: str | None


class WatchItemOut(BaseModel):
    key: str
    kind: Literal["rule", "device"]
    severity: Literal["low", "warning", "high"]
    at: datetime
    user_id: UUID | None
    member: str | None = None
    account: str | None = None  # the service's account, when no member is linked to it
    rule: str | None = None
    title: str | None = None
    server: str | None = None
    device: str | None = None
    places: list[str] = []
    plays: int | None = None
    count: int | None = None
    facts: list[WatchFactOut] = []


class WatchToolOut(BaseModel):
    name: str
    answers: bool


class WatchOut(BaseModel):
    items: list[WatchItemOut]
    tools: list[WatchToolOut]  # the monitoring tools connected; none: nothing is watched


class SettleIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    key: str = Field(min_length=3, max_length=160, pattern=r"^(group|device):[A-Za-z0-9:_-]+$")


class TrustOut(BaseModel):
    score: int
    alerts: int


class MemberConnectionsOut(BaseModel):
    trust: TrustOut | None
    devices: list[DeviceOut]
    map: PlayMapOut
    alerts: list[WatchItemOut]


# --- a member's own ---------------------------------------------------------------------------------------
@router.get("/me/media/devices", response_model=list[DeviceOut])
async def my_devices(principal: User, module: Module) -> list[dict[str, Any]]:
    """The devices that played with my accounts within a year; ``ask``: a new one, mine or not?"""
    return await module.connections.devices(await _scoped(module, principal, "me"))


@router.put("/me/media/devices/{device}", status_code=204)
async def my_device(
    principal: User,
    device: Annotated[str, Path(pattern=r"^[0-9a-f]{24}$")],
    body: DeviceAnswerIn,
    module: Module,
) -> None:
    """« It was me » or not: the latter is shown to the administrators."""
    known = await module.connections.devices(await _scoped(module, principal, "me"))
    if all(row["key"] != device or not row["watched"] for row in known):
        raise NotFound("This device never played with your accounts.", code="media.device_not_found")
    await module.connections.answer(_me(principal), device, body.verdict)


@router.get("/media/insights/map", response_model=PlayMapOut)
async def play_map(
    principal: Reader,
    module: Module,
    period: Period = "30d",
    scope: Literal["me", "household"] = "me",  # the others' cities are no statistic
) -> dict[str, Any]:
    """Where I (or my household) watch from: the cities, to about ten kilometres."""
    locked = await _guard_filters(module, principal, period, scope)
    if "media.insights.tab.playback" in locked:
        raise StatisticLocked("This tab is unlocked in the shop.")
    return await module.connections.places(period=period, whose=await _scoped(module, principal, scope))


# --- statistics -------------------------------------------------------------------------------------------
class UsageOut(BaseModel):
    used: float
    total: float


class KindSizeOut(BaseModel):
    kind: str
    titles: int
    bytes: int


class LibrarySizeOut(BaseModel):
    bytes: int
    titles: int
    by_kind: list[KindSizeOut]


class SizedTitleOut(BaseModel):
    id: UUID
    title: str
    kind: str
    bytes: int
    watched: bool
    image_id: UUID | None = None


class GrowthOut(BaseModel):
    date: str
    bytes: int  # what the requests made so far take today
    added: int


class RequestSizeOut(BaseModel):
    titles: int
    on_disk: int
    bytes: int
    unwatched: int  # bytes of those nobody asked (or, for everybody's, nobody) opened since
    by_kind: list[KindSizeOut]
    biggest: list[SizedTitleOut]
    growth: list[GrowthOut]


class StandingOut(BaseModel):
    """A member among those who have any: nobody else is named."""

    mine: float
    median: float
    best: float
    rank: int | None
    members: int


class StorageOut(BaseModel):
    period: dict[str, str | None]
    disk: UsageOut | None  # the server's, when a host connector tells it
    library: LibrarySizeOut
    requests: RequestSizeOut
    standing: StandingOut | None


class FigureOut(StandingOut):
    key: Literal["seconds", "plays", "titles", "days", "requests", "bytes"]


class VersusOut(BaseModel):
    period: dict[str, str | None]
    figures: list[FigureOut]


RANKING = "media.requests.ranking"  # the rank among the requesters, sold apart


@router.get("/media/insights/storage", response_model=StorageOut)
async def storage(
    principal: Reader,
    module: Module,
    period: Period = "365d",
    scope: Literal["me", "household", "all"] = "me",
) -> dict[str, Any]:
    """What the library takes on the server's disks, and the requests of the period in it."""
    locked = await _guard_filters(module, principal, period, scope)
    data = await module.storage_insights.overview(
        period=period, whose=await _scoped(module, principal, scope), ranked=RANKING not in locked
    )
    data = cast(dict[str, Any], await module.gate.scrub(principal, data))
    biggest = data["requests"]["biggest"]
    images = await posters(module.database, [UUID(row["id"]) for row in biggest])
    for row in biggest:
        row["image_id"] = images.get(UUID(row["id"]))
    return data


@router.get("/media/insights/versus", response_model=VersusOut)
async def versus(
    principal: Reader,
    module: Module,
    period: Period = "30d",
    category: Annotated[str, Query(pattern=INSIGHT_CATEGORY)] = "all",
) -> dict[str, Any]:
    """Me and the other members: my figures, the middle one, the first one and my rank — no one is named."""
    locked = await _guard_filters(module, principal, period, "me")
    return await module.versus_insights.overview(
        period=period,
        category=category,
        me=await _scoped(module, principal, "me"),
        requests=RANKING not in locked,
    )


# --- the administrators' ----------------------------------------------------------------------------------
@router.get("/admin/media/map", response_model=PlayMapOut)
async def connections_map(_: Manager, module: Module, period: Period = "30d") -> dict[str, Any]:
    """Where everyone watches from, with who."""
    found = await module.connections.places(period=period, by_member=True)
    names = await _names(module, members_of(found["places"]))
    for place in found["places"]:
        for row in place["members"]:
            row["member"] = names.get(UUID(row["user_id"])) if row["user_id"] else None
    return found


@router.get("/admin/media/watch", response_model=WatchOut)
async def watch(_: Manager, module: Module) -> dict[str, Any]:
    """What deserves a look: Tracearr's alerts, and the devices members said are not theirs. Nothing without
    Tracearr."""
    found = await module.connections.watch(await module.accounts.service_names())
    await _named(module, found["items"])
    return found


class WatchedMemberOut(BaseModel):
    user_id: UUID
    member: str | None = None
    score: int
    alerts: int  # since the tool watches
    recent: int  # the last 30 days, not acknowledged there


class CaughtOut(BaseModel):
    at: datetime
    title: str | None
    facts: list[WatchFactOut]


@router.get("/admin/media/watch/members", response_model=list[WatchedMemberOut])
async def watched_members(_: Manager, module: Module) -> list[dict[str, Any]]:
    """The members Tracearr knows and how much it trusts them, the least trusted first."""
    return await _named(module, await module.connections.members())


@router.get("/admin/media/watch/{key}/alerts", response_model=list[CaughtOut])
async def watch_alerts(
    _: Manager, module: Module, key: Annotated[str, Path(pattern=r"^group:[0-9a-f]{24}$")]
) -> list[dict[str, Any]]:
    """Each alert behind a line of « À surveiller », the latest first."""
    return await module.connections.alerts_of(key)


@router.post("/admin/media/watch/settle", status_code=204)
async def settle(principal: Manager, body: SettleIn, module: Module) -> None:
    """« Nothing unusual »: not shown again — a rule of Tracearr's, for a week (it keeps its own alerts).
    Audited."""
    await module.connections.settle(body.key, _me(principal))
    await _audit(module, principal, "media.watch_settled", f"alert:{body.key}"[:200], {})


@router.get("/admin/media/members/{user_id}/connections", response_model=MemberConnectionsOut)
async def member_connections(
    _: Manager, user_id: UUID, module: Module, period: Period = "90d"
) -> dict[str, Any]:
    """One member's trust (Tracearr's), devices, places and alerts."""
    alerts = await module.connections.watch(await module.accounts.service_names(), user_id)
    await _named(module, alerts["items"])
    return {
        "trust": await module.connections.trust(user_id),
        "devices": await module.connections.devices(user_id),
        "map": await module.connections.places(period=period, whose=user_id),
        "alerts": alerts["items"],
    }
