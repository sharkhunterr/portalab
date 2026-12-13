"""Play streaks (027): consecutive days on which a member did one of the counted things (by default:
finished a film or an episode). The longer the streak, the more the rewards of those very events are
multiplied — e.g. x1.5 from 2 days, x2 from 5 days. Provided as a reward modifier (``economy.modifiers``,
instance ``streak``), so it combines with campaigns under the global boost cap; the day of each counted
event is recorded at reward time (a missed day breaks the streak). Days follow the economy time zone."""

from collections.abc import Awaitable, Callable, Sequence
from datetime import date, datetime, timedelta
from typing import Any
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.economy import Modifier, Value
from portalab.capabilities.events import Envelope
from portalab.core.db import Database
from portalab.modules.gamification.models import StreakDay

MAX_DAYS = 366
RECENT = 14  # the days a streak's page draws, today last
PERIOD_MAX = 1830  # issue 620: the longest period a streak's history covers (five years)
_EARLIEST = date(2000, 1, 1)  # no streak day predates it; the floor keeps date arithmetic in range


class Tier(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    days: int = Field(ge=2, le=MAX_DAYS)
    multiplier: float = Field(gt=1, le=10)


class StreakConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    enabled: bool = False
    event_types: list[str] = Field(default_factory=list, max_length=20)
    values: list[str] = Field(default_factory=lambda: ["xp"], max_length=3)
    tiers: list[Tier] = Field(default_factory=list, max_length=10)
    # #94: a sitting counts for the streak from this many seconds watched, listened to or read (when the
    # event tells them: ``watched_s``, the radio's ``minutes``) — a play opened and closed at once does not
    # keep a streak alive; issue 416: a finished film, episode or book counts whatever its length
    min_watched_s: int = Field(default=300, ge=0, le=86_400)


def parse_streak(raw: Any) -> StreakConfig:
    try:
        return StreakConfig.model_validate(raw or {})
    except ValidationError:
        return StreakConfig()


FINISHED = "media.playback_finished"
PARTIAL = "media.playback_abandoned"
RADIO = "media.radio_listened"
SITTINGS = frozenset({"live", "track", "album", "artist", "music"})  # no end worth the name: only their time


def counts(config: StreakConfig, event: Envelope) -> bool:
    """One of the counted things — or (issue 415) a live TV sitting where finished plays count: live TV has no
    end, its sitting long enough is its finished play — and long enough (issue 416): every sitting that tells
    its length reaches ``min_watched_s``, except a play that reached its end (a film, an episode, a book)."""
    kind = event.payload.get("kind")
    live = event.type == PARTIAL and kind == "live" and FINISHED in config.event_types
    if event.type not in config.event_types and not live:
        return False
    if event.type == FINISHED and kind not in SITTINGS:
        return True
    seconds = seconds_of(event)
    return seconds is None or seconds >= config.min_watched_s


def seconds_of(event: Envelope) -> float | None:
    """The time a sitting lasted, when its event tells it."""
    watched = event.payload.get("watched_s")
    if isinstance(watched, int | float) and not isinstance(watched, bool):
        return float(watched)
    minutes = event.payload.get("minutes")
    if event.type == RADIO and isinstance(minutes, int | float) and not isinstance(minutes, bool):
        return float(minutes) * 60
    return None


def multiplier_for(config: StreakConfig, days: int) -> float:
    """The multiplier of the highest tier reached (1 below the first tier)."""
    reached = [t.multiplier for t in config.tiers if days >= t.days]
    return max(reached) if reached else 1.0


class PaceConfig(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    factor: float = Field(default=1.0, ge=0.1, le=10)
    values: list[str] = Field(default_factory=lambda: ["xp"], max_length=3)


def parse_pace(raw: Any) -> PaceConfig:
    try:
        return PaceConfig.model_validate(raw or {})
    except ValidationError:
        return PaceConfig()


class Pace:
    """The overall pace (027): one factor on the gains of every rule, chosen by moving the progression
    curve (« members reach level N after a year ») rather than by editing each action. Provided as a
    reward modifier (instance ``pace``) so campaigns and streaks still combine with it under the cap."""

    def __init__(self, config: Callable[[], Any]) -> None:
        self.config = config

    async def modifiers_for(
        self, user: UUID, event: Envelope, value: Value, at: datetime
    ) -> Sequence[Modifier]:
        pace = parse_pace(self.config().pace)
        if value not in pace.values or abs(pace.factor - 1.0) < 1e-9:
            return []
        return [Modifier("pace", pace.factor)]


class Streaks:
    def __init__(self, database: Database, config: Callable[[], Any]) -> None:
        self.database = database
        self.config = config
        # issue 444: a common pot's master of a profile (its day keeps the pot's streak too), else None
        self.pot: Callable[[UUID], Awaitable[UUID | None]] | None = None

    def settings(self) -> StreakConfig:
        return parse_streak(self.config().streak)

    def _day(self, at: datetime) -> date:
        try:
            zone = ZoneInfo(self.config().timezone or "UTC")
        except (ZoneInfoNotFoundError, ValueError):
            zone = ZoneInfo("UTC")
        return at.astimezone(zone).date()

    async def length(self, user: UUID, day: date) -> int:
        """Consecutive counted days ending on ``day`` (0 when ``day`` itself is not counted)."""
        async with self.database.session() as session:
            days = set(
                (
                    await session.execute(
                        select(StreakDay.day).where(
                            StreakDay.user_id == user, StreakDay.day > day - timedelta(days=MAX_DAYS)
                        )
                    )
                ).scalars()
            )
        length = 0
        while day - timedelta(days=length) in days:
            length += 1
        return length

    async def _days(self, at: datetime, users: Sequence[UUID] | None = None) -> dict[UUID, dict[date, bool]]:
        """The counted days of the last year (each: whether a freeze covered it), member by member."""
        query = select(StreakDay.user_id, StreakDay.day, StreakDay.frozen).where(
            StreakDay.day > self._day(at) - timedelta(days=MAX_DAYS)
        )
        if users is not None:
            query = query.where(StreakDay.user_id.in_(users))
        out: dict[UUID, dict[date, bool]] = {}
        async with self.database.session() as session:
            for user, day, frozen in (await session.execute(query)).all():
                out.setdefault(user, {})[day] = bool(frozen)
        return out

    def summary(self, days: dict[date, bool], today: date) -> dict[str, Any]:
        """#388: a member's streak as their page (and the administrators') draws it: today's streak (or
        yesterday's, still alive) and its multiplier, the next tier and all of them, whether today already
        counts, the longest streak of the year, its last day and the last days one by one (done, covered by
        a freeze, missed — today, still to come)."""
        config = self.settings()

        def run(end: date) -> int:
            length = 0
            while end - timedelta(days=length) in days:
                length += 1
            return length

        counted = today in days
        current = run(today) or run(today - timedelta(days=1))
        best, length, previous = 0, 0, None
        for day in sorted(days):
            length = length + 1 if previous is not None and day - previous == timedelta(days=1) else 1
            best, previous = max(best, length), day
        upcoming = [t for t in config.tiers if t.days > current]
        nxt = min(upcoming, key=lambda t: t.days) if upcoming else None
        recent = []
        for back in range(RECENT - 1, -1, -1):
            day = today - timedelta(days=back)
            state = "frozen" if days.get(day) else "done" if day in days else "missed"
            recent.append({"day": day, "state": "pending" if day == today and not counted else state})
        return {
            "enabled": config.enabled,
            "days": current,
            "multiplier": multiplier_for(config, current),
            "next": {"days": nxt.days, "multiplier": nxt.multiplier} if nxt else None,
            "tiers": [
                {"days": t.days, "multiplier": t.multiplier}
                for t in sorted(config.tiers, key=lambda t: t.days)
            ],
            "today": counted,
            "best": best,
            "last_day": max(days) if days else None,
            "recent": recent,
        }

    def span(self, start: date | None, end: date, at: datetime) -> tuple[date, date]:
        """Issue 620: a period as a streak's history reads it — never past today, at most five years (with
        no start: the five years before its end, narrowed to the first day counted by the caller)."""
        end = max(min(end, self._day(at)), _EARLIEST)  # a year-1 date would overflow the look-back
        if start is None:
            start = end - timedelta(days=PERIOD_MAX - 1)
        start = min(max(start, end - timedelta(days=PERIOD_MAX - 1)), end)
        return start, end

    async def _period_days(
        self, start: date, end: date, users: Sequence[UUID] | None = None
    ) -> dict[UUID, dict[date, bool]]:
        """The counted days up to ``end``, from far enough before ``start`` to know its streak then."""
        query = select(StreakDay.user_id, StreakDay.day, StreakDay.frozen).where(
            StreakDay.day <= end, StreakDay.day > start - timedelta(days=PERIOD_MAX)
        )
        if users is not None:
            query = query.where(StreakDay.user_id.in_(users))
        out: dict[UUID, dict[date, bool]] = {}
        async with self.database.session() as session:
            for user, day, frozen in (await session.execute(query)).all():
                out.setdefault(user, {})[day] = bool(frozen)
        return out

    def history(self, days: dict[date, bool], start: date, end: date, today: date) -> dict[str, Any]:
        """Issue 620: a streak over a period, day by day — counted (a freeze's or not), missed or today still
        to come, and the streak's length that day — with what the period tells: the days counted and frozen,
        the longest streak reached, the streaks begun and broken, their average length, the days a bonus
        applied and the best multiplier reached, the counted days by weekday (Monday first)."""
        config = self.settings()
        first_tier = min((t.days for t in config.tiers), default=None)
        length = 0
        while start - timedelta(days=length + 1) in days:
            length += 1
        alive = length > 0
        out: list[dict[str, Any]] = []
        counted = frozen = missed = longest = runs = breaks = bonus = 0
        ended: list[int] = []
        weekdays = [0] * 7
        day = start
        while day <= end:
            if day in days:
                if not alive:
                    runs, length = runs + 1, 0
                length, alive = length + 1, True
                counted += 1
                frozen += int(days[day])
                if not days[day]:
                    weekdays[day.isoweekday() - 1] += 1
                longest = max(longest, length)
                bonus += int(first_tier is not None and length >= first_tier)
                out.append({"day": day, "state": "frozen" if days[day] else "done", "length": length})
            elif day == today:
                out.append({"day": day, "state": "pending", "length": 0})  # the streak may still go on
            else:
                missed += 1
                if alive:
                    breaks += 1
                    ended.append(length)
                length, alive = 0, False
                out.append({"day": day, "state": "missed", "length": 0})
            day += timedelta(days=1)
        lengths = ended + ([length] if alive else [])
        return {
            "enabled": config.enabled,
            "start": start,
            "end": end,
            "days": out,
            "counted": counted,
            "frozen": frozen,
            "missed": missed,
            "longest": longest,
            "runs": runs,
            "breaks": breaks,
            "average": round(sum(lengths) / len(lengths), 1) if lengths else 0.0,
            "bonus_days": bonus,
            "best_multiplier": multiplier_for(config, longest),
            "weekdays": weekdays,
            "current": length if alive else 0,
        }

    async def period(self, user: UUID, start: date | None, end: date, at: datetime) -> dict[str, Any]:
        """Issue 620: the member's streak over a period (its history) — with no start, from its first day."""
        since, end = self.span(start, end, at)
        days = (await self._period_days(since, end, [user])).get(user, {})
        if start is None:
            since = max(since, min((d for d in days if d >= since), default=end))
        return self.history(days, since, end, self._day(at))

    async def period_board(self, start: date | None, end: date, at: datetime) -> dict[str, Any]:
        """Issue 620: for the administrators, every member's streak over a period (the longest first) and,
        day by day, how many members kept theirs — with no start, from the first day anyone's counted."""
        since, end = self.span(start, end, at)
        today = self._day(at)
        everyone = await self._period_days(since, end)
        if start is None:
            counted = (d for days in everyone.values() for d in days if d >= since)
            since = max(since, min(counted, default=end))
        start = since
        members: list[tuple[UUID, dict[str, Any]]] = []
        daily: dict[date, int] = {}
        for user, days in everyone.items():
            history = self.history(days, start, end, today)
            if not history["counted"]:
                continue
            for entry in history["days"]:
                if entry["state"] in ("done", "frozen"):
                    daily[entry["day"]] = daily.get(entry["day"], 0) + 1
            members.append((user, {k: v for k, v in history.items() if k not in ("days", "weekdays")}))
        members.sort(key=lambda m: (-m[1]["longest"], -m[1]["counted"]))
        span = [start + timedelta(days=n) for n in range((end - start).days + 1)]
        return {
            "enabled": self.settings().enabled,
            "start": start,
            "end": end,
            "members": members,
            "days": [{"day": day, "members": daily.get(day, 0)} for day in span],
        }

    async def current(self, user: UUID, at: datetime) -> dict[str, Any]:
        """For the member's page: today's streak (or yesterday's, still alive), its multiplier, its days."""
        return self.summary((await self._days(at, [user])).get(user, {}), self._day(at))

    async def board(self, at: datetime) -> list[tuple[UUID, dict[str, Any]]]:
        """#389: for the administrators, every member who kept a streak this year, the longest streaks
        now first."""
        today = self._day(at)
        rows = [(user, self.summary(days, today)) for user, days in (await self._days(at)).items()]
        return sorted(
            rows, key=lambda r: (-r[1]["days"], -r[1]["best"], -(r[1]["last_day"] or date.min).toordinal())
        )

    async def bonus(self, user: UUID, value: Value, at: datetime) -> list[Modifier]:
        """Issue 226: the streak's multiplier for a reward (a quest, an achievement…) — read, never counted:
        today's streak, or yesterday's still alive."""
        config = self.settings()
        if not config.enabled or value not in config.values:
            return []
        today = self._day(at)
        days = await self.length(user, today) or await self.length(user, today - timedelta(days=1))
        factor = multiplier_for(config, days)
        return [Modifier(f"streak:{days}d", factor)] if factor > 1 else []

    async def note(self, user: UUID, event: Envelope) -> None:
        """Issue 416: a counted play's day — whether or not a rule rewards it."""
        config = self.settings()
        if not config.enabled or not counts(config, event):
            return
        master = await self.pot(user) if self.pot is not None else None
        day = self._day(event.occurred_at)
        async with self.database.unit_of_work() as uow:
            # issue 444: a profile's own streak — and, in a common pot, its master's (the household's) too
            for member in (user, *([master] if master is not None else [])):
                await uow.session.execute(
                    insert(StreakDay).values(user_id=member, day=day).on_conflict_do_nothing()
                )

    async def modifiers_for(
        self, user: UUID, event: Envelope, value: Value, at: datetime
    ) -> Sequence[Modifier]:
        config = self.settings()
        if not config.enabled or not counts(config, event) or value not in config.values:
            return []  # not counted, too short to count, or a value the streak leaves alone
        # the event counts, so its day does (recorded by ``note``; read only here — a dry run writes nothing)
        days = 1 + await self.length(user, self._day(at) - timedelta(days=1))
        factor = multiplier_for(config, days)
        return [Modifier(f"streak:{days}d", factor)] if factor > 1 else []
