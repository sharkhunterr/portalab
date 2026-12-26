"""Gamification tuning (027): what the administration pages need besides raw rules — the actions that can
be rewarded (event types and their rewardable attributes), play streaks, level rewards and how members
progress over time (daily gains, the members who progress most, where the gains come from)."""

import math
import types
from collections.abc import Collection
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal, Union, get_args, get_origin
from uuid import UUID

from fastapi import APIRouter, Query
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Date, cast, distinct, func, literal, select, tuple_
from sqlalchemy.orm import aliased

from portalab.capabilities.administration import CONFIG_WRITER_CAPABILITY
from portalab.capabilities.identity_directory import CAPABILITY as DIRECTORY
from portalab.capabilities.marketplace import LIFECYCLE
from portalab.capabilities.media_core import CATALOG as MEDIA_CATALOG
from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import Unavailable
from portalab.core.time import utc_now
from portalab.modules.gamification.api.household_scope import chart_scope
from portalab.modules.gamification.api.me import Me, Module, _me
from portalab.modules.gamification.events import GOAL_TYPES, OWN_TYPES
from portalab.modules.gamification.models import (
    Achievement,
    GainContext,
    LedgerTransaction,
    PlayKind,
    Quest,
    RewardRule,
    not_erased,
)
from portalab.modules.gamification.permissions import MANAGE
from portalab.modules.gamification.progression.plays import plays as plays_by_kind
from portalab.modules.gamification.progression.sources import (
    PLAY_SOURCES,
    QUESTS,
    action_of,
    boosts,
    factors,
    is_wheel,
    play_source,
    quest_key,
    quest_source,
    since_days,
    split,
)
from portalab.modules.gamification.progression.sources import sources as gain_sources
from portalab.modules.gamification.progression.timeline import timeline as gain_timeline
from portalab.modules.gamification.settings import SETTINGS
from portalab.modules.gamification.streaks.level_rewards import LevelReward, parse_rewards
from portalab.modules.gamification.streaks.service import PaceConfig, StreakConfig, parse_pace, parse_streak

router = APIRouter(prefix="/api/v1", tags=["gamification-admin"])
Manager = Annotated[Principal, require(MANAGE)]
NUMERIC = (int, float)


def _numeric(annotation: Any) -> bool:
    if annotation in NUMERIC:
        return True
    if get_origin(annotation) in (Union, types.UnionType):
        args = [a for a in get_args(annotation) if a is not type(None)]
        return bool(args) and all(a in NUMERIC for a in args)
    return False


class EventFieldOut(BaseModel):
    name: str
    numeric: bool


class EventTypeOut(BaseModel):
    name: str
    owner: str
    fields: list[EventFieldOut]


@router.get("/admin/gamification/event-types", response_model=list[EventTypeOut])
async def event_types(_: Manager, module: Module, goals: bool = False) -> list[EventTypeOut]:
    """Every action a rule may reward, with the attributes a rule may test or count; with ``goals`` (#309),
    also what achievements and quests may count of the progression itself — never a rule's, which would
    feed on its own grants."""
    out: list[EventTypeOut] = []
    for event_type in module.event_types.all():
        if event_type.name in OWN_TYPES and not (goals and event_type.name in GOAL_TYPES):
            continue
        schema_fields = event_type.schema.model_fields if event_type.schema else {}
        fields = [
            EventFieldOut(
                name=name,
                numeric=_numeric(schema_fields[name].annotation) if name in schema_fields else False,
            )
            for name in sorted(event_type.rewardable)
        ]
        out.append(EventTypeOut(name=event_type.name, owner=event_type.owner, fields=fields))
    return sorted(out, key=lambda t: t.name)


async def _write(module: Any, principal: Principal, attribute: str, value: Any, reason: str) -> None:
    providers = module.capabilities.system_providers(CONFIG_WRITER_CAPABILITY)
    if not providers:
        raise Unavailable("Configuration is not available.", code="admin.unavailable")
    await providers[0].provider.set_global(principal, SETTINGS[attribute], value, reason=reason)
    await module.refresh_config()


@router.get("/admin/gamification/streak", response_model=StreakConfig)
async def get_streak(_: Manager, module: Module) -> StreakConfig:
    return parse_streak(module.config.streak)


@router.put("/admin/gamification/streak", response_model=StreakConfig)
async def put_streak(principal: Manager, body: StreakConfig, module: Module) -> StreakConfig:
    tiers = sorted({t.days: t for t in body.tiers}.values(), key=lambda t: t.days)
    clean = body.model_copy(update={"tiers": tiers})
    await _write(module, principal, "streak", clean.model_dump(mode="json"), "play streak")
    return parse_streak(module.config.streak)


class HouseholdGrouping(BaseModel):
    """Issue 441: household profiles grouped on their master (XP, contribution, statistics), or dispatched."""

    grouped: bool


@router.get("/admin/gamification/household", response_model=HouseholdGrouping)
async def get_household(_: Manager, module: Module) -> HouseholdGrouping:
    return HouseholdGrouping(grouped=module.config.household_grouped)


@router.put("/admin/gamification/household", response_model=HouseholdGrouping)
async def put_household(principal: Manager, body: HouseholdGrouping, module: Module) -> HouseholdGrouping:
    await _write(module, principal, "household_grouped", body.grouped, "household profiles")
    return HouseholdGrouping(grouped=module.config.household_grouped)


@router.get("/admin/gamification/pace", response_model=PaceConfig)
async def get_pace(_: Manager, module: Module) -> PaceConfig:
    return parse_pace(module.config.pace)


@router.put("/admin/gamification/pace", response_model=PaceConfig)
async def put_pace(principal: Manager, body: PaceConfig, module: Module) -> PaceConfig:
    clean = body.model_copy(update={"factor": round(body.factor, 3), "values": sorted(set(body.values))})
    await _write(module, principal, "pace", clean.model_dump(mode="json"), "overall pace")
    return parse_pace(module.config.pace)


class LevelRewardsIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    rewards: list[LevelReward] = Field(max_length=100)


class LevelStepOut(BaseModel):
    level: int
    xp: int


class LevelRewardsOut(BaseModel):
    rewards: list[LevelReward]
    levels: list[LevelStepOut]


async def _rewards_out(module: Any) -> LevelRewardsOut:
    rewards = parse_rewards(module.config.level_rewards)
    curve = await module.levels.curve()
    top = max([30, *(r.level for r in rewards)])
    return LevelRewardsOut(
        rewards=rewards, levels=[LevelStepOut(level=n, xp=curve.threshold(n)) for n in range(1, top + 1)]
    )


@router.get("/admin/gamification/level-rewards", response_model=LevelRewardsOut)
async def get_level_rewards(_: Manager, module: Module) -> LevelRewardsOut:
    return await _rewards_out(module)


@router.put("/admin/gamification/level-rewards", response_model=LevelRewardsOut)
async def put_level_rewards(principal: Manager, body: LevelRewardsIn, module: Module) -> LevelRewardsOut:
    rewards = sorted({r.level: r for r in body.rewards}.values(), key=lambda r: r.level)
    value = [r.model_dump(mode="json") for r in rewards]
    await _write(module, principal, "level_rewards", value, "level rewards")
    return await _rewards_out(module)


class DayOut(BaseModel):
    day: str
    amount: int
    members: int


class MemberPointOut(BaseModel):
    day: str
    total: int


class MemberSeriesOut(BaseModel):
    user_id: UUID
    name: str | None
    gained: int
    points: list[MemberPointOut]


class SourceOut(BaseModel):
    source: str
    amount: int


class ProgressOut(BaseModel):
    value: str
    days: list[DayOut]
    members: list[MemberSeriesOut]
    sources: list[SourceOut]


@router.get("/admin/gamification/progress", response_model=ProgressOut)
async def progress(
    _: Manager,
    module: Module,
    value: Literal["xp", "coins", "contribution", "booster"] = "xp",
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    top: Annotated[int, Query(ge=1, le=10)] = 5,
) -> ProgressOut:
    """Daily gains over the period (positive movements only), the members who gained most — with their
    running total day by day — and the share of each source (rules by key, achievements, manual…)."""
    zone = module.config.timezone or "UTC"
    since = utc_now(module.clock) - timedelta(days=days)
    day = cast(func.timezone(zone, LedgerTransaction.occurred_at), Date)
    scope = await chart_scope(module)  # issue 443: a household's rows, never one gain twice
    gained = (
        scope.keep,
        LedgerTransaction.value == value,
        LedgerTransaction.delta > 0,
        LedgerTransaction.kind.in_(("grant", "manual", "refund", "correction")),
    )
    active = func.count(distinct(scope.who))
    async with module.database.session() as session:
        daily = (
            await session.execute(
                select(day, func.sum(LedgerTransaction.delta), active)
                .where(*gained, LedgerTransaction.occurred_at >= since)
                .group_by(day)
                .order_by(day)
            )
        ).all()
        leaders = (
            await session.execute(
                select(scope.who, func.sum(LedgerTransaction.delta).label("gained"))
                .where(*gained, LedgerTransaction.occurred_at >= since)
                .group_by(scope.who)
                .order_by(func.sum(LedgerTransaction.delta).desc())
                .limit(top)
            )
        ).all()
        ids = [row[0] for row in leaders]
        before: dict[UUID, int] = {
            user: int(amount or 0)
            for user, amount in (
                await session.execute(
                    select(scope.who, func.sum(LedgerTransaction.delta))
                    .where(
                        scope.keep,
                        scope.who.in_(ids),
                        LedgerTransaction.value == value,
                        LedgerTransaction.occurred_at < since,
                    )
                    .group_by(scope.who)
                )
            ).all()
        }
        moves = (
            await session.execute(
                select(scope.who, day, func.sum(LedgerTransaction.delta))
                .where(
                    scope.keep,
                    scope.who.in_(ids),
                    LedgerTransaction.value == value,
                    LedgerTransaction.occurred_at >= since,
                )
                .group_by(scope.who, day)
                .order_by(day)
            )
        ).all()
        source = func.coalesce(LedgerTransaction.rule_key, LedgerTransaction.source_kind)
        sources = (
            await session.execute(
                select(source, func.sum(LedgerTransaction.delta))
                .where(*gained, LedgerTransaction.occurred_at >= since)
                .group_by(source)
                .order_by(func.sum(LedgerTransaction.delta).desc())
                .limit(12)
            )
        ).all()
    members: list[MemberSeriesOut] = []
    for user_id, total in leaders:
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        running = int(before.get(user_id) or 0)
        points: list[MemberPointOut] = []
        for owner, when, delta in moves:
            if owner != user_id:
                continue
            running += int(delta or 0)
            points.append(MemberPointOut(day=when.isoformat(), total=running))
        members.append(MemberSeriesOut(user_id=user_id, name=name, gained=int(total), points=points))
    return ProgressOut(
        value=value,
        days=[DayOut(day=d.isoformat(), amount=int(a or 0), members=int(m)) for d, a, m in daily],
        members=members,
        sources=[SourceOut(source=str(s), amount=int(a or 0)) for s, a in sources],
    )


class StreakNextOut(BaseModel):
    days: int
    multiplier: float


class StreakDayOut(BaseModel):
    day: date
    state: Literal["done", "frozen", "missed", "pending"]  # pending: today, not counted yet


class StreakOut(BaseModel):
    enabled: bool
    days: int
    multiplier: float
    next: StreakNextOut | None
    tiers: list[StreakNextOut] = []  # every tier, the first first: the road the streak travels
    today: bool = False  # today already counts — else the streak waits for today's play
    best: int = 0  # the longest streak of the last year
    last_day: date | None = None
    recent: list[StreakDayOut] = []  # the last 14 days, today last


class MyStreakOut(StreakOut):
    freezes: int = 0  # #54: freezes owned, each covering one missed day
    last_frozen: date | None = None


@router.get("/me/streak", response_model=MyStreakOut)
async def my_streak(principal: Me, module: Module) -> MyStreakOut:
    """The member's play streak today (or yesterday's, still alive), the tiers and the last days."""
    state = await module.streaks.current(_me(principal), utc_now(module.clock))
    perks = await module.perks.state(_me(principal))
    return MyStreakOut.model_validate(
        {**state, "freezes": perks["freezes"], "last_frozen": perks["last_frozen"]}
    )


class StreakPeriodDayOut(BaseModel):
    day: date
    state: Literal["done", "frozen", "missed", "pending"]
    length: int  # the streak's length that day (0: none)


class StreakPeriodFigures(BaseModel):
    enabled: bool
    start: date
    end: date
    counted: int = 0  # days counted (a freeze's included)
    frozen: int = 0
    missed: int = 0
    longest: int = 0  # the longest streak reached over the period
    runs: int = 0  # streaks begun in the period
    breaks: int = 0  # streaks that ended in the period
    average: float = 0.0  # the average length of the period's streaks
    bonus_days: int = 0  # days a tier's multiplier applied
    best_multiplier: float = 1.0
    current: int = 0  # the streak at the period's end


class MyStreakPeriodOut(StreakPeriodFigures):
    days: list[StreakPeriodDayOut] = []
    weekdays: list[int] = []  # counted days by weekday, Monday first


class MemberStreakPeriodOut(StreakPeriodFigures):
    user_id: UUID
    name: str | None


class ServerStreakDayOut(BaseModel):
    day: date
    members: int  # members whose day counted


class ServerStreakPeriodOut(BaseModel):
    enabled: bool
    start: date
    end: date
    members: list[MemberStreakPeriodOut]
    days: list[ServerStreakDayOut]


@router.get("/me/streak/period", response_model=MyStreakPeriodOut)
async def my_streak_period(
    principal: Me, module: Module, end: date, start: date | None = None
) -> MyStreakPeriodOut:
    """Issue 620: the member's streak over a period (the statistics' period), day by day, with its figures —
    with no start (« all time »), from its first day counted."""
    if start is not None and end < start:
        start, end = end, start
    state = await module.streaks.period(_me(principal), start, end, utc_now(module.clock))
    return MyStreakPeriodOut.model_validate(state)


@router.get("/admin/gamification/streaks/period", response_model=ServerStreakPeriodOut)
async def member_streaks_period(
    _: Manager,
    module: Module,
    end: date,
    start: date | None = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 10,
) -> ServerStreakPeriodOut:
    """Issue 620: every member's streak over a period — the longest first — and how many kept theirs each
    day."""
    if start is not None and end < start:
        start, end = end, start
    board = await module.streaks.period_board(start, end, utc_now(module.clock))
    members: list[MemberStreakPeriodOut] = []
    for user_id, figures in board["members"]:
        if len(members) >= limit:
            break
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # a deleted account leaves the charts
        members.append(MemberStreakPeriodOut.model_validate({**figures, "user_id": user_id, "name": name}))
    return ServerStreakPeriodOut.model_validate({**board, "members": members})


class MemberStreakOut(StreakOut):
    user_id: UUID
    name: str | None
    freezes: int = 0
    profile_of: str | None = None  # issue 450: a household profile — its master's name


@router.get("/admin/gamification/streaks", response_model=list[MemberStreakOut])
async def member_streaks(
    _: Manager, module: Module, limit: Annotated[int, Query(ge=1, le=500)] = 100
) -> list[MemberStreakOut]:
    """#389: every member's play streak — the longest now first —, its record and its last days, with
    the freezes they hold."""
    now = utc_now(module.clock)
    board = (await module.streaks.board(now))[:limit]
    # issue 450: the household profiles too, with no streak yet (each its own, its master's named)
    household = module._household()
    profiles: dict[UUID, UUID] = {}
    if household is not None:
        try:
            for profile in await household.profiles():
                owner = await household.owner_of(profile)
                if owner is not None:
                    profiles[profile] = owner
        except Exception:
            profiles = {}
    listed = {user for user, _ in board}
    empty = module.streaks.summary({}, module.streaks._day(now))
    board += [(profile, empty) for profile in sorted(profiles) if profile not in listed]
    out: list[MemberStreakOut] = []
    for user_id, state in board[:limit]:
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        owner = profiles.get(user_id)
        master = await _name_of(module, owner) if owner is not None else None
        freezes = await module.perks.freezes_available(user_id)
        out.append(
            MemberStreakOut.model_validate(
                {
                    **state,
                    "user_id": user_id,
                    "name": name,
                    "freezes": freezes,
                    "profile_of": master if isinstance(master, str) else None,
                }
            )
        )
    return out


class MemberPositionOut(BaseModel):
    user_id: UUID
    name: str | None
    days: int  # since the member's first XP
    xp: int
    level: int


class PopulationOut(BaseModel):
    members: list[MemberPositionOut]
    rate_median: float  # XP per day of the members active over the last 30 days
    rate_high: float  # the 80th percentile — the most active members
    active: int


def _quantile(values: list[float], q: float) -> float:
    if not values:
        return 0.0
    ordered = sorted(values)
    position = (len(ordered) - 1) * q
    low = int(position)
    high = min(low + 1, len(ordered) - 1)
    return ordered[low] + (ordered[high] - ordered[low]) * (position - low)


@router.get("/admin/gamification/population", response_model=PopulationOut)
async def population(
    _: Manager, module: Module, limit: Annotated[int, Query(ge=10, le=1000)] = 300
) -> PopulationOut:
    """027: where members stand (days since their first XP, XP, level) and the pace of active members
    (XP per day over the last 30 days) — what the progression chart draws and projects."""
    now = utc_now(module.clock)
    window = now - timedelta(days=30)
    scope = await chart_scope(module)  # issue 443
    async with module.database.session() as session:
        rows = (
            await session.execute(
                select(
                    scope.who,
                    func.min(LedgerTransaction.occurred_at),
                    func.sum(LedgerTransaction.delta),
                    # the pace counts what members earn by themselves, not manual grants
                    func.sum(LedgerTransaction.delta).filter(
                        LedgerTransaction.occurred_at >= window,
                        LedgerTransaction.kind != "manual",
                        LedgerTransaction.delta > 0,
                    ),
                )
                .where(LedgerTransaction.value == "xp", scope.keep)
                .group_by(scope.who)
                .having(func.sum(LedgerTransaction.delta) > 0)
                .order_by(func.sum(LedgerTransaction.delta).desc())
                .limit(limit)
            )
        ).all()
        curve = await module.levels.curve(session)
    members: list[MemberPositionOut] = []
    rates: list[float] = []
    for user_id, first, total, recent in rows:
        days = max(0, (now - first).days)
        if recent and int(recent) > 0:
            rates.append(int(recent) / min(30, max(1, days)))
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        members.append(
            MemberPositionOut(
                user_id=user_id, name=name, days=days, xp=int(total), level=curve.level_for(int(total))
            )
        )
    return PopulationOut(
        members=members,
        rate_median=round(_quantile(rates, 0.5), 2),
        rate_high=round(_quantile(rates, 0.8), 2),
        active=len(rates),
    )


class ClimbPointOut(BaseModel):
    day: int  # since the member's first XP (0: that day)
    xp: int


class MemberClimbOut(BaseModel):
    user_id: UUID
    name: str | None
    since: str  # the day of their first XP
    days: int
    xp: int
    level: int
    points: list[ClimbPointOut]  # their XP in all, the days it changed


class ClimbOut(BaseModel):
    members: list[MemberClimbOut]
    base: float  # the level curve: ``base · (level - 1)^exponent``
    exponent: float
    rate_median: float  # XP a day of a typical active member (the computed progression)
    rate_high: float


@router.get("/admin/gamification/climb", response_model=ClimbOut)
async def climb(principal: Manager, module: Module) -> ClimbOut:
    """Issue 671: every member's climb since their first XP, on the same scale (days since they began), with
    what the computed progression needs to be drawn beside it (« Gains » draws the same)."""
    standing = await population(principal, module, limit=MEMBERS_SHOWN)
    zone = module.config.timezone or "UTC"
    day = cast(func.timezone(zone, LedgerTransaction.occurred_at), Date)
    scope = await chart_scope(module)
    async with module.database.session() as session:
        rows = (
            await session.execute(
                select(scope.who, day, func.sum(LedgerTransaction.delta))
                .where(
                    LedgerTransaction.value == "xp",
                    scope.keep,
                    scope.who.in_([m.user_id for m in standing.members]),
                )
                .group_by(scope.who, day)
                .order_by(day)
            )
        ).all()
        curve = await module.levels.curve(session)
    moves: dict[UUID, list[tuple[Any, int]]] = {}
    for user, when, delta in rows:
        moves.setdefault(user, []).append((when, int(delta or 0)))
    members = []
    for member in standing.members:
        mine = moves.get(member.user_id, [])
        if not mine:
            continue
        first, running, points = mine[0][0], 0, []
        for when, delta in mine:
            running += delta
            points.append(ClimbPointOut(day=(when - first).days, xp=running))
        members.append(
            MemberClimbOut(
                user_id=member.user_id,
                name=member.name,
                since=first.isoformat(),
                days=max(member.days, points[-1].day),
                xp=member.xp,
                level=member.level,
                points=points,
            )
        )
    return ClimbOut(
        members=members,
        base=curve.base,
        exponent=curve.exponent,
        rate_median=standing.rate_median,
        rate_high=standing.rate_high,
    )


class SourceDayOut(BaseModel):
    day: str
    amounts: dict[str, int]


class MySourcesOut(BaseModel):
    value: str
    total: int
    sources: list[SourceOut]
    days: list[SourceDayOut]


@router.get("/me/progression/sources", response_model=MySourcesOut)
async def my_sources(
    principal: Me,
    module: Module,
    value: Literal["xp", "coins", "contribution", "booster"] = "xp",
    days: Annotated[int, Query(ge=7, le=365)] = 30,
) -> MySourcesOut:
    """027: where my gains came from — actions by kind, quests, achievements, levels and the bonuses
    (streaks, campaigns, pace) on top — per day and in all."""
    result = await gain_sources(
        module.database,
        _me(principal),
        value,
        since_days(utc_now(module.clock), days),
        module.config.timezone or "UTC",
        campaign_quests=await _campaign_quests(module),
    )
    return MySourcesOut.model_validate(result)


class PlayKindOut(BaseModel):
    play: str  # episode, movie, live, book, audiobook, music, game — or media (an unknown kind)
    sittings: int  # plays finished or interrupted
    finished: int  # works watched (listened to, read) to the end
    watched_s: int  # time watched, listened to or read
    xp: int  # XP earned by these plays, bonuses included
    coins: int
    members: int  # how many members played this kind


class PlaysDayOut(BaseModel):
    day: str
    sittings: dict[str, int]


class PlaysOut(BaseModel):
    kinds: list[PlayKindOut]
    days: list[PlaysDayOut]


@router.get("/me/progression/plays", response_model=PlaysOut)
async def my_plays(principal: Me, module: Module, days: Annotated[int, Query(ge=7, le=365)] = 30) -> PlaysOut:
    """Issue 160: my plays by kind over the period — sittings, works finished, time, XP and Coins."""
    since = since_days(utc_now(module.clock), days)
    result = await plays_by_kind(module.database, _me(principal), since, module.config.timezone or "UTC")
    return PlaysOut.model_validate(result)


@router.get("/admin/gamification/plays", response_model=PlaysOut)
async def all_plays(
    _: Manager,
    module: Module,
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    member: UUID | None = None,
) -> PlaysOut:
    """Issue 160: every member's plays by kind (or one member's) — sittings, works finished, time, the XP and
    Coins they earned and how many members played each kind."""
    since = since_days(utc_now(module.clock), days)
    result = await plays_by_kind(module.database, member, since, module.config.timezone or "UTC")
    return PlaysOut.model_validate(result)


class MemberProgressOut(BaseModel):
    user_id: UUID
    name: str | None
    balance: int  # what the member holds now
    gained: int  # gained over the period
    sources: list[SourceOut]  # the period's gains by kind (plays, quests, achievements, bonuses…)
    days: list[SourceDayOut]  # and day by day
    points: list[MemberPointOut]  # the running balance, day by day


class MembersProgressOut(BaseModel):
    value: str
    members: list[MemberProgressOut]


MEMBERS_SHOWN = 50


@router.get("/admin/gamification/members", response_model=MembersProgressOut)
async def members_progress(
    _: Manager,
    module: Module,
    value: Literal["xp", "coins", "contribution", "booster"] = "xp",
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    member: UUID | None = None,
) -> MembersProgressOut:
    """#104: every member's progression over the period (or one member's) — their gains by kind, day by day,
    and their running balance — to compare them, or follow one; the most advanced first."""
    zone = module.config.timezone or "UTC"
    since = since_days(utc_now(module.clock), days)
    day = cast(func.timezone(zone, LedgerTransaction.occurred_at), Date)
    scope = await chart_scope(module)  # issue 443: a household's rows, never one gain twice
    of_value = (LedgerTransaction.value == value) & scope.keep
    async with module.database.session() as session:
        query = select(scope.who, func.sum(LedgerTransaction.delta)).where(of_value)
        if member is not None:
            query = query.where(scope.who == member)
        balances = (
            await session.execute(
                query.group_by(scope.who)
                .order_by(func.sum(LedgerTransaction.delta).desc())
                .limit(MEMBERS_SHOWN)
            )
        ).all()
        ids = [user for user, _ in balances]
        theirs = (of_value, scope.who.in_(ids))
        before: dict[UUID, int] = {
            user: int(amount or 0)
            for user, amount in (
                await session.execute(
                    select(scope.who, func.sum(LedgerTransaction.delta))
                    .where(*theirs, LedgerTransaction.occurred_at < since)
                    .group_by(scope.who)
                )
            ).all()
        }
        moves = (
            await session.execute(
                select(scope.who, day, func.sum(LedgerTransaction.delta))
                .where(*theirs, LedgerTransaction.occurred_at >= since)
                .group_by(scope.who, day)
                .order_by(day)
            )
        ).all()
    members: list[MemberProgressOut] = []
    campaigns = await _campaign_quests(module)
    for user_id, balance in balances:
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        gains = await gain_sources(
            module.database,
            user_id,
            value,
            since,
            zone,
            whose=scope.whose(user_id),
            campaign_quests=campaigns,
        )
        running = int(before.get(user_id) or 0)
        points = [MemberPointOut(day=since.astimezone(UTC).date().isoformat(), total=running)]
        for owner, when, delta in moves:
            if owner == user_id:
                running += int(delta or 0)
                points.append(MemberPointOut(day=when.isoformat(), total=running))
        members.append(
            MemberProgressOut(
                user_id=user_id,
                name=name,
                balance=int(balance or 0),
                gained=int(gains["total"]),
                sources=[SourceOut.model_validate(x) for x in gains["sources"]],
                days=[SourceDayOut.model_validate(x) for x in gains["days"]],
                points=points,
            )
        )
    return MembersProgressOut(value=value, members=members)


class TimelineDayOut(BaseModel):
    day: str
    xp: int
    coins: int
    contribution: int


class LevelUpOut(BaseModel):
    level: int
    at: str
    day: str


class MyTimelineOut(BaseModel):
    days: list[TimelineDayOut]
    start_level: int
    level_ups: list[LevelUpOut]


@router.get("/me/progression/timeline", response_model=MyTimelineOut)
async def my_timeline(
    principal: Me,
    module: Module,
    days: Annotated[int, Query(ge=7, le=365)] = 30,
) -> MyTimelineOut:
    """#62: my XP, Coins and Contribution gained day by day, and the moments I reached a level."""
    result = await gain_timeline(
        module.database,
        _me(principal),
        since_days(utc_now(module.clock), days),
        module.config.timezone or "UTC",
        await module.levels.curve(),
    )
    return MyTimelineOut.model_validate(result)


class ValueDetailOut(BaseModel):
    balance: int  # held now
    gained: int  # over the period
    spent: int  # spent over the period (the shop), as a positive number — a withdrawal corrects the gains


class DetailDayOut(BaseModel):
    day: str
    xp: int
    coins: int
    contribution: int
    spent_coins: int
    levels: list[int]  # the levels reached that day


class MemberDetailOut(BaseModel):
    user_id: UUID
    name: str | None
    level: int
    start_level: int  # at the start of the period
    xp: ValueDetailOut
    coins: ValueDetailOut
    contribution: ValueDetailOut
    level_ups: list[LevelUpOut]
    days: list[DetailDayOut]


class MembersDetailOut(BaseModel):
    members: list[MemberDetailOut]


@router.get("/admin/gamification/members/details", response_model=MembersDetailOut)
async def members_details(
    _: Manager,
    module: Module,
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    member: UUID | None = None,
) -> MembersDetailOut:
    """#106: each member's detail over the period — XP, Coins and Contribution held, gained and spent, the
    levels reached and when — in all and day by day; the most advanced first (or one member)."""
    zone = module.config.timezone or "UTC"
    since = since_days(utc_now(module.clock), days)
    day = cast(func.timezone(zone, LedgerTransaction.occurred_at), Date)
    curve = await module.levels.curve()
    scope = await chart_scope(module)  # issue 443: a household's rows, never one gain twice
    async with module.database.session() as session:
        query = select(scope.who, LedgerTransaction.value, func.sum(LedgerTransaction.delta)).where(
            scope.keep
        )
        if member is not None:
            query = query.where(scope.who == member)
        totals = (await session.execute(query.group_by(scope.who, LedgerTransaction.value))).all()
        balances: dict[UUID, dict[str, int]] = {}
        for user, value, amount in totals:
            balances.setdefault(user, {})[value] = int(amount or 0)
        ids = sorted(balances, key=lambda u: -balances[u].get("xp", 0))[:MEMBERS_SHOWN]
        taken = (
            await session.execute(
                select(scope.who, LedgerTransaction.value, day, func.sum(LedgerTransaction.delta))
                .where(
                    scope.keep,
                    scope.who.in_(ids),
                    LedgerTransaction.delta < 0,
                    LedgerTransaction.kind != "correction",  # a correction lowers the gain itself
                    LedgerTransaction.occurred_at >= since,
                )
                .group_by(scope.who, LedgerTransaction.value, day)
            )
        ).all()
    spent: dict[UUID, dict[str, dict[str, int]]] = {}
    for user, value, when, amount in taken:
        spent.setdefault(user, {}).setdefault(value, {})[when.isoformat()] = -int(amount or 0)
    out: list[MemberDetailOut] = []
    for user_id in ids:
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        line = await gain_timeline(module.database, user_id, since, zone, curve, whose=scope.whose(user_id))
        mine = spent.get(user_id, {})
        reached: dict[str, list[int]] = {}
        for up in line["level_ups"]:
            reached.setdefault(up["day"], []).append(up["level"])
        gained = {v: sum(d[v] for d in line["days"]) for v in ("xp", "coins", "contribution")}
        dates = sorted(
            {d["day"] for d in line["days"]} | {d for v in mine.values() for d in v} | set(reached)
        )
        by_day = {d["day"]: d for d in line["days"]}
        held = balances.get(user_id, {})

        values = {
            v: ValueDetailOut(balance=held.get(v, 0), gained=gained[v], spent=sum(mine.get(v, {}).values()))
            for v in ("xp", "coins", "contribution")
        }

        out.append(
            MemberDetailOut(
                user_id=user_id,
                name=name,
                level=curve.level_for(max(0, held.get("xp", 0))),
                start_level=int(line["start_level"]),
                xp=values["xp"],
                coins=values["coins"],
                contribution=values["contribution"],
                level_ups=[LevelUpOut.model_validate(up) for up in line["level_ups"]],
                days=[
                    DetailDayOut(
                        day=d,
                        xp=by_day.get(d, {}).get("xp", 0),
                        coins=by_day.get(d, {}).get("coins", 0),
                        contribution=by_day.get(d, {}).get("contribution", 0),
                        spent_coins=mine.get("coins", {}).get(d, 0),
                        levels=reached.get(d, []),
                    )
                    for d in dates
                ],
            )
        )
    return MembersDetailOut(members=out)


class BonusOut(BaseModel):
    source: str  # streak, campaigns, pace, boost
    amount: float  # its share of the operation's amount
    factor: float | None = None  # issue 258: its multiplier (1.5 for a streak of two days)


class ReckoningOut(BaseModel):
    """Issue 261: how the rule in force at the time reckoned a gain's own amount, before its bonuses."""

    fixed: int | None = None  # the rule's fixed amount
    field: str | None = None  # what it counted per unit (watched_s, minutes…)
    quantity: float | None = None  # how much of it, as the event said (unknown for a gain older than #261)
    factor: float | None = None  # the amount per unit counted
    max: int | None = None  # the most the per-unit part gives
    base: int  # the action's own amount
    multiplier: float  # its bonuses' multiplier, all together
    capped: bool  # a limit (the day's cap…) kept some of it back


class WorkOut(BaseModel):
    """Issue 261: the work played, as the catalog tells it — an episode with its series and season."""

    kind: str
    title: str
    year: int | None = None
    series: str | None = None
    season: int | None = None
    number: int | None = None


class OperationCampaignOut(BaseModel):
    key: str
    names: dict[str, str] = Field(default_factory=dict)


class OperationBoostOut(BaseModel):
    """Each bonus of a gain on its own (a boost bought, a campaign, the streak, the pace) and its
    multiplier, the campaign's names for a campaign's — « x 2 (Noël) x 1,5 (Bonus de série) »."""

    source: str  # streak, campaigns, pace, boost
    factor: float
    campaign: OperationCampaignOut | None = None


class OperationOut(BaseModel):
    id: UUID
    occurred_at: datetime
    user_id: UUID
    name: str | None
    value: str
    delta: int
    kind: str  # grant, spend, correction, manual…
    source_kind: str  # reward_rule, quest, achievement, marketplace, manual…
    source: str  # what made it, as on the progression charts: media, quests, achievements, shop, levels…
    label: str | None  # the rule's, achievement's or quest's name
    campaign: OperationCampaignOut | None = None  # issue 523: the campaign a campaign's objective belongs to
    reason: str | None  # an administrator's justification
    balance: int  # the member's balance of this value right after
    level: int | None  # for XP: the level right after
    level_up: bool  # for XP: a new level was reached
    play: str | None = None  # issue 160: for a play, what was played (episode, movie, book, audiobook…)
    title: str | None = None  # and its title, when the catalog still knows it
    work: WorkOut | None = None  # issue 261: and the work itself, an episode with its series and season
    reckoning: ReckoningOut | None = None  # issue 261: how its rule counted it
    # the other member involved (e.g. who watched a title this member asked for) — the administration's only
    other: str | None = None
    # the bonuses on top of the action's own amount (streak, campaign, pace, boost), as on the charts
    bonuses: list[BonusOut] = Field(default_factory=list)
    boosts: list[OperationBoostOut] = Field(default_factory=list)  # each bonus's multiplier on its own


class OperationsOut(BaseModel):
    items: list[OperationOut]
    next_cursor: str | None
    total: int  # operations matching the filters over the period


OPERATIONS_PAGE = 100


def _source(
    kind: str,
    source_kind: str,
    delta: int,
    event_type: str | None,
    played: str | None = None,
    source_ref: str | None = None,
    campaign_quests: Collection[str] = (),
) -> str:
    if is_wheel(source_kind, source_ref):
        return "wheel"  # issue 225: the daily wheel, won or lost
    if source_kind == "advent":
        return "advent"  # issue 524: a door of the Advent calendar
    if source_kind == "reward_rule":
        return action_of(event_type, played)
    if source_kind in QUESTS:
        return quest_source(source_ref, campaign_quests)
    if source_kind == "achievement":
        return "achievements"
    if source_kind == "level_reward":
        return "levels"
    if source_kind == "community_funding":
        return "projects"  # #314: Coins reserved for a community project, used or given back
    if source_kind == "marketplace" or (delta < 0 and kind in ("spend", "reserve_consume")):
        return "shop"
    if source_kind == "manual":
        return "admin"  # given, taken back or corrected by an administrator
    return "other"


async def _labels(session: Any) -> dict[tuple[str, str], str]:
    """The latest name of every rule, achievement and quest."""
    out: dict[tuple[str, str], str] = {}
    for kind, model in (("rule", RewardRule), ("achievement", Achievement), ("quest", Quest)):
        rows = (await session.execute(select(model.key, model.definition).order_by(model.version))).all()
        for key, definition in rows:
            label = (definition or {}).get("label")
            if label:
                out[(kind, key)] = str(label)
    return out


async def _campaign_quests(module: Any) -> dict[str, dict[str, Any]]:
    """Issue 523: every campaign's objectives (label, campaign), ended campaigns' included."""
    try:
        found: dict[str, dict[str, Any]] = await module.quests.campaign_quests()
        return found
    except Exception:
        return {}


def _campaign_of(campaigns: dict[str, dict[str, Any]], source_ref: str | None) -> OperationCampaignOut | None:
    found = campaigns.get(quest_key(source_ref))
    return OperationCampaignOut.model_validate(found["campaign"]) if found else None


def _label_of(labels: dict[tuple[str, str], str], source_ref: str | None, rule_key: str | None) -> str | None:
    if rule_key:
        return labels.get(("rule", rule_key), rule_key)
    head, _, rest = (source_ref or "").partition(":")
    if head in ("achievement", "quest"):
        key = rest.split(":", 1)[0]
        return labels.get((head, key), key)
    if head == "level":
        return rest or None
    return None


@router.get("/admin/gamification/operations", response_model=OperationsOut)
async def operations(
    principal: Manager,
    module: Module,
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    member: UUID | None = None,
    value: Literal["xp", "coins", "contribution", "booster"] | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=5, le=OPERATIONS_PAGE)] = OPERATIONS_PAGE,
    play: Annotated[str | None, Query(max_length=24)] = None,
) -> OperationsOut:
    """#107: every operation of every member (or one member) over the period, the latest first (by the time
    it happened: a play rewarded late from a history sits on its day) — what was gained or spent, what made
    it, the balance after it in that order and, for XP, the level reached."""
    return await _operations(module, principal, days, member, value, cursor, limit, play, team=True)


@router.get("/me/progression/operations", response_model=OperationsOut)
async def my_operations(
    principal: Me,
    module: Module,
    days: Annotated[int, Query(ge=7, le=365)] = 30,
    value: Literal["xp", "coins", "contribution", "booster"] | None = None,
    cursor: str | None = None,
    limit: Annotated[int, Query(ge=5, le=OPERATIONS_PAGE)] = OPERATIONS_PAGE,
    play: Annotated[str | None, Query(max_length=24)] = None,
) -> OperationsOut:
    """#114: my own journal — the same table as the administration's, mine only."""
    return await _operations(module, principal, days, _me(principal), value, cursor, limit, play)


async def _operations(
    module: Any,
    viewer: Principal,
    days: int,
    member: UUID | None,
    value: str | None,
    cursor: str | None,
    limit: int,
    play: str | None = None,
    *,
    team: bool = False,  # the administration's journal: the other member involved is named
) -> OperationsOut:
    since = since_days(utc_now(module.clock), days)
    curve = await module.levels.curve()
    running = (
        func.sum(LedgerTransaction.delta)
        .over(
            partition_by=(LedgerTransaction.user_id, LedgerTransaction.value),
            order_by=(LedgerTransaction.occurred_at, LedgerTransaction.seq),
        )
        .label("running")
    )
    inner = select(LedgerTransaction, running)
    if member is not None:
        inner = inner.where(LedgerTransaction.user_id == member)
    if value is not None:
        inner = inner.where(LedgerTransaction.value == value)
    ledger = inner.subquery()
    row = aliased(LedgerTransaction, ledger)
    # issue 450: an erased account's rows stay (append-only) but leave the journal
    query = select(row, ledger.c.running).where(row.occurred_at >= since, not_erased(row.user_id))
    counted = (
        select(func.count())
        .select_from(ledger)
        .where(ledger.c.occurred_at >= since, not_erased(ledger.c.user_id))
    )
    if play:  # issue 160: only the gains of one kind of play (episodes, films, books…) — balances unchanged
        raw = [kind for kind, source in PLAY_SOURCES.items() if source == play] or [play]
        of_play = select(PlayKind.event_id).where(PlayKind.kind.in_(raw))
        query = query.where(row.trigger_event_id.in_(of_play))
        counted = counted.where(ledger.c.trigger_event_id.in_(of_play))
    after = _cursor(cursor)
    if after is not None:
        query = query.where(tuple_(row.occurred_at, row.seq) < tuple_(literal(after[0]), literal(after[1])))
    async with module.database.session() as session:
        rows = (
            await session.execute(query.order_by(row.occurred_at.desc(), row.seq.desc()).limit(limit + 1))
        ).all()
        total = int((await session.execute(counted)).scalar_one())
        labels = await _labels(session)
        campaigns = await _campaign_quests(module)
        labels |= {("quest", key): str(found["label"]) for key, found in campaigns.items()}
        # a campaign's names, for its bonuses (« x 2 (Noël) »)
        named = {
            found["campaign"]["key"]: found["campaign"]
            for found in campaigns.values()
            if found.get("campaign")
        }
        events = {
            key: event_type
            for key, event_type in (
                await session.execute(select(RewardRule.key, RewardRule.event_type))
            ).all()
        }
        more = len(rows) > limit
        rows = rows[:limit]
        versions = {(t.rule_key, t.rule_version) for t, _ in rows if t.rule_key and t.rule_version}
        definitions: dict[tuple[str, int], dict[str, Any]] = (
            {
                (key, version): definition
                for key, version, definition in (
                    await session.execute(
                        select(RewardRule.key, RewardRule.version, RewardRule.definition).where(
                            tuple_(RewardRule.key, RewardRule.version).in_(versions)
                        )
                    )
                ).all()
            }
            if versions
            else {}
        )
        triggers = {t.trigger_event_id for t, _ in rows if t.trigger_event_id is not None}
        plays: dict[UUID, tuple[str, str | None]] = {}
        watched: dict[UUID, int] = {}  # issue 261: a play's time, for a gain older than its measure kept
        for event, kind, played, seconds in (
            await session.execute(
                select(PlayKind.event_id, PlayKind.kind, PlayKind.object, PlayKind.watched_s).where(
                    PlayKind.event_id.in_(triggers)
                )
            )
        ).all():
            plays[event] = (kind, played)
            watched[event] = int(seconds or 0)
        contexts: dict[UUID, tuple[str | None, UUID | None]] = {
            event: (about, other)
            for event, about, other in (
                await session.execute(
                    select(GainContext.event_id, GainContext.object, GainContext.other_user).where(
                        GainContext.event_id.in_(triggers)
                    )
                )
            ).all()
        }
    works = await _works(
        module, viewer, {o for _, o in plays.values() if o} | {o for o, _ in contexts.values() if o}
    )
    others = {other for _, other in contexts.values() if other} if team else set()
    names = await _names(module, {t.user_id for t, _ in rows} | others)
    projects = await _projects(
        module, {t.source_ref for t, _ in rows if t.source_kind == "community_funding" and t.source_ref}
    )
    items: list[OperationOut] = []
    for t, running_after in rows:
        after_it = int(running_after or 0)
        action = _source(
            t.kind,
            t.source_kind,
            int(t.delta),
            events.get(t.rule_key or ""),
            played[0] if (played := plays.get(t.trigger_event_id)) else None,
            t.source_ref,
            campaigns,
        )
        shares = split(t.source_kind, int(t.delta), int(t.base_amount or 0), t.modifiers or {}, action)
        multipliers = factors(t.modifiers or {})
        boosted = boosts(t.modifiers or {})
        level = curve.level_for(max(0, after_it)) if t.value == "xp" else None
        before = curve.level_for(max(0, after_it - int(t.delta))) if t.value == "xp" else None
        items.append(
            OperationOut(
                id=t.id,
                occurred_at=t.occurred_at,
                user_id=t.user_id,
                name=names.get(t.user_id),
                value=t.value,
                delta=int(t.delta),
                kind=t.kind,
                source_kind=t.source_kind,
                source=action,
                # issue 261: a rule's gain under the name of its version in force
                label=str(
                    definitions.get((t.rule_key or "", t.rule_version or 0), {}).get("label")
                    or _label_of(labels, t.source_ref, t.rule_key)
                    or projects.get(t.source_ref or "")
                    or ""
                )
                or None,
                campaign=_campaign_of(campaigns, t.source_ref),
                reason=None
                if action in ("wheel", "advent")
                else t.reason,  # the interface says what the wheel gave
                balance=after_it,
                level=level,
                level_up=level is not None and before is not None and level > before,
                play=play_source(played[0]) if played else None,
                title=work.title
                if (work := _work_of(works, played, contexts.get(t.trigger_event_id)))
                else None,
                work=work,
                reckoning=_reckoning(
                    t,
                    definitions.get((t.rule_key or "", t.rule_version or 0)),
                    watched.get(t.trigger_event_id),
                ),
                other=(
                    names.get(about[1])
                    if team and (about := contexts.get(t.trigger_event_id)) and about[1]
                    else None
                ),
                bonuses=[
                    BonusOut(
                        source=source,
                        amount=round(amount, 1),
                        factor=round(multipliers[source], 2) if source in multipliers else None,
                    )
                    for source, amount in shares.items()
                    if source != action and amount > 0
                ],
                boosts=[
                    OperationBoostOut(
                        source=source,
                        factor=round(factor, 2),
                        campaign=OperationCampaignOut.model_validate(named[campaign])
                        if campaign and campaign in named
                        else (OperationCampaignOut(key=campaign) if campaign else None),
                    )
                    for source, factor, campaign in boosted
                ],
            )
        )
    last = rows[-1][0] if more and rows else None
    return OperationsOut(
        items=items,
        next_cursor=f"{last.occurred_at.isoformat()}|{last.seq}" if last else None,
        total=total,
    )


def _cursor(cursor: str | None) -> tuple[datetime, int] | None:
    """A page ends at an operation: its time and its sequence (two at the same time keep their order)."""
    when, _, seq = (cursor or "").rpartition("|")
    try:
        return datetime.fromisoformat(when), int(seq)
    except ValueError:
        return None


def _work_of(
    works: dict[str, WorkOut],
    played: tuple[str, str | None] | None,
    about: tuple[str | None, UUID | None] | None,
) -> WorkOut | None:
    if played:
        return works.get(played[1] or "")
    return works.get(about[0] or "") if about else None


def _reckoning(
    row: LedgerTransaction, definition: dict[str, Any] | None, watched_s: int | None
) -> ReckoningOut | None:
    """Issue 261: a gain told as it was reckoned — a rule's fixed part, what it counted per unit and how much
    of it (kept with the gain since #261, a play's time before); a quest's, an achievement's, a level's, the
    wheel's or an administrator's amount; then the bonuses' multiplier, and a cap. A spend or a correction
    is no sum: none."""
    base = int(row.base_amount or 0)
    multiplier = float(row.multiplier or 1)
    if row.kind not in ("grant", "manual") or int(row.delta) <= 0:
        return None
    grant = (
        next((g for g in definition.get("grants") or [] if g.get("value") == row.value), None)
        if row.source_kind == "reward_rule" and definition is not None
        else None
    )
    if grant is None:
        if base <= 0:  # an older gain without its base: its amount as it came
            return ReckoningOut(fixed=int(row.delta), base=int(row.delta), multiplier=1.0, capped=False)
        return ReckoningOut(
            fixed=base,
            base=base,
            multiplier=round(multiplier, 4),
            capped=int(row.delta) < math.floor(base * multiplier),
        )
    unit = grant.get("per_unit") or {}
    field = unit.get("field")
    counted = (row.modifiers or {}).get("measured") or {}
    quantity = counted.get(field) if field else None
    if quantity is None and field == "watched_s" and watched_s:
        quantity = watched_s
    return ReckoningOut(
        fixed=grant.get("amount"),
        field=field,
        quantity=float(quantity) if quantity is not None else None,
        factor=unit.get("factor"),
        max=unit.get("max"),
        base=base,
        multiplier=round(multiplier, 4),
        capped=int(row.delta) < math.floor(base * multiplier),
    )


async def _projects(module: Any, refs: set[str]) -> dict[str, str]:
    """#314: the community projects funded, by their titles (« project:<id> » in the ledger)."""
    try:
        lifecycle = module.capabilities.system_providers(LIFECYCLE)
    except Exception:
        lifecycle = []  # no marketplace on this portal
    out: dict[str, str] = {}
    if not lifecycle:
        return out
    for ref in refs:
        try:
            summary = await lifecycle[0].provider.funding_summary(ref.removeprefix("project:"))
        except Exception:
            summary = None  # the project is gone: the source alone shows
        if summary is not None and summary.title:
            out[ref] = summary.title
    return out


async def _works(module: Any, viewer: Principal, objects: set[str]) -> dict[str, WorkOut]:
    """Issue 160: the works played, as the viewer may see them (the catalog decides) — issue 261: an episode
    with its series and season."""
    catalog = module.capabilities.system_providers(MEDIA_CATALOG)
    out: dict[str, WorkOut] = {}
    if not catalog:
        return out
    for raw in objects:
        try:
            summary = await catalog[0].provider.get(UUID(raw), viewer)
        except Exception:
            summary = None  # gone from the catalog, or hidden from this viewer: the kind alone shows
        if summary is not None:
            out[raw] = WorkOut(
                kind=summary.kind,
                title=summary.title,
                year=summary.year,
                series=summary.series,
                season=summary.season,
                number=summary.number,
            )
    return out


GONE: Any = object()  # issue 450: an account deleted (or unknown) — out of the charts


async def _name_of(module: Any, user_id: UUID) -> Any:
    """A member's name for a chart (``None`` when it has none), ``GONE`` for a deleted account."""
    directory = module.capabilities.system_providers(DIRECTORY)
    if not directory:
        return None
    try:
        summary = await directory[0].provider.get_user_summary(user_id)
    except Exception:
        return None
    if summary is None or summary.anonymized or not summary.is_active:
        return GONE
    return summary.display_name


async def _names(module: Any, ids: set[UUID]) -> dict[UUID, str | None]:
    out: dict[UUID, str | None] = {}
    for user_id in ids:
        name = await _name_of(module, user_id)
        if name is GONE:
            continue  # issue 450: a deleted account leaves the administration's charts
        out[user_id] = name
    return out
