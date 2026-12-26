"""The Advent calendar (issue 524): from the 1st of December, a door a day — a day of the economy's time
zone — up to the 24th (or the 25th). Each door gives what it holds — Coins, XP, a shop product offered (a
booster, into the member's reserve) or Mediacards boosters — and, when the administrator keeps them on, a
little Christmas word they wrote. Opening is the member's gesture; the server alone knows what a door holds
until it is opened. A member who chose « just the media » (no game at all) does not see it; one who does not
collect the cards gets Coins instead of a Mediacards booster.

The calendar is the same for every member in a year and drawn again each year: each day's gift is drawn
from the administrator's pool (weighted), with the days the administrator fixed by hand (the 24th's big
gift by default), from a seed made of the year and the administrator's ``seed`` (changed to draw another
calendar). A missed door can still be opened later in the season when ``catch_up`` allows it.

A product is offered through ``marketplace.gifts``, Mediacards boosters through ``media.content_boosters``,
once the door is recorded; when they cannot be given (unknown, switched off, a member who does not collect)
the gift's ``fallback`` Coins are given instead, so a door never holds nothing by mistake.
"""

import random
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import date, datetime, time, timedelta
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.marketplace import GIFTS
from portalab.capabilities.media_core import CONTENT_BOOSTERS
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.errors import Conflict, Unavailable, ValidationFailed
from portalab.core.time import Clock, utc_now
from portalab.modules.gamification.ledger.writer import Entry, LedgerWriter, lock_user
from portalab.modules.gamification.models import AdventDoor
from portalab.modules.gamification.observability import log
from portalab.modules.gamification.settings import (
    DEFAULT_ADVENT_FIXED,
    DEFAULT_ADVENT_MESSAGES,
    DEFAULT_ADVENT_POOL,
    with_its_key,
)

SOURCE = "advent"  # its own source in the histories (issue 524)
MAX_GIFTS = 24
MAX_MESSAGES = 60
DAYS = (24, 25)
DECEMBER = 12
TEASE_DAYS = 14  # the calendar shows, closed, this many days before the 1st of December

Season = Literal["off", "before", "open", "after"]
PLAY = "shell.onboarding.play"  # issue 347: how far a member plays
WITHOUT_ANY_GAME = "none"  # « just the media »: no calendar
WITHOUT_CARDS = ("progression", "none")  # issue 243: no Mediacards — Coins instead
MAX_CARD_BOOSTERS = 3


class AlreadyOpened(Conflict):
    default_code = "gamification.advent_already_opened"
    default_title = "This door is already open"


class NotYet(Conflict):
    default_code = "gamification.advent_not_yet"
    default_title = "This door does not open yet"


class NotPlaying(Conflict):
    default_code = "gamification.advent_not_playing"
    default_title = "You chose not to play"


class Missed(Conflict):
    default_code = "gamification.advent_missed"
    default_title = "This door can no longer be opened"


class Gift(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)
    key: str = Field(default="gift", pattern=r"^[a-z0-9][a-z0-9_-]{0,47}$")
    kind: Literal["coins", "xp", "product", "cards"]
    # a door never takes anything; for Mediacards, how many boosters (1 to 3)
    amount: int = Field(default=0, ge=0, le=10_000)
    product: str | None = Field(default=None, max_length=96)
    labels: dict[str, str] = Field(default_factory=dict)
    weight: int = Field(default=1, ge=1, le=1000)
    fallback: int = Field(default=50, ge=0, le=10_000)  # Coins when the product cannot be offered
    genre: str | None = Field(default=None, max_length=32)  # Mediacards: a genre's works, else any

    @model_validator(mode="after")
    def _coherent(self) -> "Gift":
        if self.kind in ("coins", "xp") and self.amount <= 0:
            raise ValueError("a Coins or XP gift gives some")
        if self.kind == "product" and not self.product:
            raise ValueError("a product gift names its product")
        if self.kind == "cards" and not 1 <= self.amount <= MAX_CARD_BOOSTERS:
            raise ValueError("a Mediacards gift gives 1 to 3 boosters")
        return self

    def label(self, language: str) -> str | None:
        return self.labels.get(language.split("-")[0]) or self.labels.get("en") or None


DEFAULT_MESSAGES = DEFAULT_ADVENT_MESSAGES


def parse_gifts(raw: Any, fallback: list[dict[str, Any]]) -> list[Gift]:
    """The administrator's gifts (those that do not make sense are left out); the defaults when none
    remains."""
    out: list[Gift] = []
    for index, item in enumerate((raw if isinstance(raw, list) else [])[:MAX_GIFTS]):
        try:
            out.append(Gift.model_validate(with_its_key(item, index)))
        except ValidationError:
            continue
    return out or [Gift.model_validate(item) for item in fallback]


def parse_fixed(raw: Any) -> dict[int, Gift]:
    """The days fixed by hand: ``{"24": gift}``."""
    out: dict[int, Gift] = {}
    for day, item in raw.items() if isinstance(raw, Mapping) else []:
        try:
            number = int(day)
            gift = Gift.model_validate(with_its_key(item, number))
        except (TypeError, ValueError, ValidationError):
            continue
        if 1 <= number <= max(DAYS):
            out[number] = gift
    return out


def parse_messages(raw: Any) -> list[dict[str, str]]:
    """The administrator's words, as they wrote them (none left: no word); Portalab's own when never set."""
    if raw is None:
        return [dict(m) for m in DEFAULT_MESSAGES]
    out = [
        {str(k): str(v)[:400] for k, v in item.items() if isinstance(v, str) and v.strip()}
        for item in (raw if isinstance(raw, list) else [])[:MAX_MESSAGES]
        if isinstance(item, Mapping)
    ]
    return [m for m in out if m]


@dataclass(frozen=True, slots=True)
class Door:
    day: int
    gift: Gift
    message: dict[str, str] | None
    fixed: bool = False


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (KeyError, ValueError):
        return ZoneInfo("UTC")


def _text(message: Mapping[str, str] | None, language: str) -> str | None:
    if not message:
        return None
    return message.get(language.split("-")[0]) or message.get("en") or next(iter(message.values()), "")


class Advent:
    def __init__(
        self,
        database: Database,
        writer: LedgerWriter,
        capabilities: CapabilityRegistry,
        config: Callable[[], Any],
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.writer = writer
        self.capabilities = capabilities
        self.config = config
        self.clock = clock

    # --- how it is set -----------------------------------------------------------------------------------
    def settings(self) -> Mapping[str, Any]:
        raw = getattr(self.config(), "advent", None)
        return raw if isinstance(raw, Mapping) else {}

    def enabled(self) -> bool:
        return bool(self.settings().get("enabled", True))

    def days(self) -> int:
        days = self.settings().get("days", 24)
        return days if days in DAYS else 24

    def catch_up(self) -> bool:
        return bool(self.settings().get("catch_up", True))

    def campaign(self) -> str | None:
        key = self.settings().get("campaign")
        return str(key) if isinstance(key, str) and key.strip() else None

    def calendar(self, year: int) -> list[Door]:
        """This year's doors — the same for everyone — drawn from the pool, the fixed days kept."""
        settings = self.settings()
        pool = parse_gifts(settings.get("pool"), DEFAULT_ADVENT_POOL)
        fixed = parse_fixed(settings.get("fixed", DEFAULT_ADVENT_FIXED))
        messages = parse_messages(settings.get("messages"))
        if not settings.get("messages_enabled", True):
            messages = []
        seed = str(settings.get("seed", 0))[:40]
        rng = random.Random(f"advent:{year}:{seed}")  # noqa: S311 — a festive draw, not a secret
        words = list(messages)
        rng.shuffle(words)
        doors: list[Door] = []
        for day in range(1, self.days() + 1):
            message = words[(day - 1) % len(words)] if words else None
            drawn = rng.choices(pool, weights=[g.weight for g in pool], k=1)[0]
            if day in fixed:
                doors.append(Door(day, fixed[day], message, fixed=True))
            else:
                doors.append(Door(day, drawn, message))
        return doors

    def order(self, year: int) -> list[int]:
        """Where each door sits on the calendar's face — scattered like a real one, the same all year."""
        seed = str(self.settings().get("seed", 0))[:40]
        days = list(range(1, self.days() + 1))
        random.Random(f"advent-order:{year}:{seed}").shuffle(days)  # noqa: S311 — a layout
        return days

    async def _play(self, user: UUID) -> str | None:
        """How far the member plays (the welcome's gauge, issue 347); unknown: as one who plays."""
        try:
            providers = self.capabilities.system_providers(CONFIG)
            if not providers:
                return None
            value = (await providers[0].provider.get(PLAY, user_id=user)).value
        except Exception:
            return None
        return value if isinstance(value, str) else None

    # --- where we are ------------------------------------------------------------------------------------
    def _local(self, at: datetime) -> tuple[date, ZoneInfo]:
        zone = _zone(str(getattr(self.config(), "timezone", "UTC") or "UTC"))
        return at.astimezone(zone).date(), zone

    def season(self, today: date) -> tuple[Season, int]:
        """Where the calendar stands today, and its year: closed before (teased), open, done after."""
        if today.month == DECEMBER:
            return ("open" if today.day <= self.days() else "after"), today.year
        first = date(today.year, DECEMBER, 1)
        if timedelta(0) < first - today <= timedelta(days=TEASE_DAYS):
            return "before", today.year
        return "off", today.year

    def _at_midnight(self, day: date, zone: ZoneInfo) -> datetime:
        return datetime.combine(day, time.min, tzinfo=zone)

    async def state(self, user: UUID, language: str = "en") -> dict[str, Any]:
        now = utc_now(self.clock)
        today, zone = self._local(now)
        season, year = self.season(today)
        play = await self._play(user)
        doors = self.calendar(year)
        async with self.database.session() as session:
            opened = {
                row.day: row
                for row in (
                    await session.execute(
                        select(AdventDoor).where(AdventDoor.user_id == user, AdventDoor.year == year)
                    )
                ).scalars()
            }
        current = today.day if today.month == DECEMBER else 0
        days = self.days()
        shown = []
        for door in doors:
            row = opened.get(door.day)
            if row is not None:
                status = "opened"
            elif season == "open" and door.day == current:
                status = "today"
            elif season in ("open", "after") and door.day < current:
                status = "ready" if self.catch_up() and season == "open" else "missed"
            else:
                status = "locked"
            item: dict[str, Any] = {"day": door.day, "status": status}
            if row is not None:  # what a door held is said once it is opened, never before
                item["gift"] = {
                    "kind": row.kind,
                    "amount": row.amount,
                    "delta": row.delta,
                    "product": row.product,
                    "given": row.given,
                    "label": door.gift.label(language) if door.gift.kind == row.kind else None,
                }
                item["message"] = _text(door.message, language)
                item["opened_at"] = row.opened_at.isoformat()
            shown.append(item)
        next_day = (
            self._at_midnight(today + timedelta(days=1), zone)
            if season == "open" and current < days
            else self._at_midnight(date(year, DECEMBER, 1), zone)
            if season == "before"
            else None
        )
        return {
            "enabled": self.enabled(),
            # « just the media »: no game, no calendar; without the cards: Coins for its Mediacards
            "playing": play != WITHOUT_ANY_GAME,
            "collects": play not in WITHOUT_CARDS,
            "season": season,
            "year": year,
            "today": current if season == "open" else None,
            "days": days,
            "catch_up": self.catch_up(),
            "campaign": self.campaign(),
            "opens_at": self._at_midnight(date(year, DECEMBER, 1), zone).isoformat(),
            "christmas_at": self._at_midnight(date(year, DECEMBER, 25), zone).isoformat(),
            "next_at": next_day.isoformat() if next_day else None,
            "order": self.order(year),
            "opened": len(opened),
            "doors": shown,
        }

    def preview(self, year: int, language: str = "en") -> dict[str, Any]:
        """The administration's look at a year's calendar: every door and what it holds."""
        return {
            "year": year,
            "days": self.days(),
            "doors": [
                {
                    "day": door.day,
                    "fixed": door.fixed,
                    "kind": door.gift.kind,
                    "amount": door.gift.amount,
                    "product": door.gift.product,
                    "label": door.gift.label(language),
                    "message": _text(door.message, language),
                }
                for door in self.calendar(year)
            ],
        }

    # --- a door opened -----------------------------------------------------------------------------------
    async def open(self, user: UUID, day: int, language: str = "en") -> dict[str, Any]:
        if not self.enabled():
            raise Unavailable("The Advent calendar is switched off.", code="gamification.advent_off")
        now = utc_now(self.clock)
        today, _ = self._local(now)
        season, year = self.season(today)
        if not 1 <= day <= self.days():
            raise ValidationFailed("No such door.", code="gamification.advent_no_door")
        if await self._play(user) == WITHOUT_ANY_GAME:
            raise NotPlaying("You chose just the media: the calendar is not shown to you.")
        if season != "open" or day > today.day:
            raise NotYet("Come back on the day to open this door.")
        if day < today.day and not self.catch_up():
            raise Missed("This door's day has passed.")
        door = self.calendar(year)[day - 1]
        try:
            async with self.database.unit_of_work() as uow:
                session = uow.session
                await lock_user(session, user)
                if await session.scalar(
                    select(AdventDoor.id).where(
                        AdventDoor.user_id == user, AdventDoor.year == year, AdventDoor.day == day
                    )
                ):
                    raise AlreadyOpened("This door is already open.")
                delta = await self._record(session, user, door.gift, year, day, now)
                session.add(
                    AdventDoor(
                        user_id=user,
                        year=year,
                        day=day,
                        gift=door.gift.key,
                        kind=door.gift.kind,
                        amount=door.gift.amount,
                        delta=delta,
                        product=door.gift.product,
                        given=False,
                        opened_at=now,
                    )
                )
                await session.flush()
        except IntegrityError as exc:  # the same door opened twice at the same moment
            raise AlreadyOpened("This door is already open.") from exc
        if door.gift.kind in ("product", "cards"):
            await self._offer(user, door.gift, year, day, now)
        return await self.state(user, language)

    async def _record(self, session: Any, user: UUID, gift: Gift, year: int, day: int, now: datetime) -> int:
        if gift.kind not in ("coins", "xp"):
            return 0
        await self.writer.record(
            session,
            Entry(
                user_id=user,
                value=gift.kind,
                delta=gift.amount,
                kind="grant",
                source_kind=SOURCE,
                source_ref=f"advent:{year}-{day:02d}",
                idempotency_key=f"advent:{user}:{year}:{day}",
                occurred_at=now,
                base_amount=gift.amount,
                reason=f"advent door {day}",
            ),
        )
        return gift.amount

    async def _give_cards(self, user: UUID, gift: Gift, year: int, day: int) -> bool:
        """Mediacards boosters (a genre's works, else the whole library's) — none to one who does not collect
        (the cards say so themselves too)."""
        if await self._play(user) in WITHOUT_CARDS:
            return False
        boosters = self.capabilities.system_providers(CONTENT_BOOSTERS)
        if not boosters:
            return False
        among = {"genre": gift.genre} if gift.genre else {}
        try:
            given = await boosters[0].provider.give_among(
                user, among, gift.amount, f"advent:{year}-{day:02d}"
            )
        except Exception:
            return False
        return int(given or 0) > 0

    async def _offer(self, user: UUID, gift: Gift, year: int, day: int, now: datetime) -> None:
        given = False
        gifts = self.capabilities.system_providers(GIFTS)
        if gift.kind == "cards":
            given = await self._give_cards(user, gift, year, day)
        elif gifts and gift.product:
            try:
                given = bool(await gifts[0].provider.gift(user, gift.product, f"advent {year}-{day:02d}"))
            except Exception:
                given = False
        async with self.database.unit_of_work() as uow:
            row = await uow.session.scalar(
                select(AdventDoor)
                .where(AdventDoor.user_id == user, AdventDoor.year == year, AdventDoor.day == day)
                .with_for_update()
            )
            if row is None:
                return
            row.given = given
            if not given and gift.fallback > 0:
                log.info("advent gift not given, Coins instead")
                await lock_user(uow.session, user)
                await self.writer.record(
                    uow.session,
                    Entry(
                        user_id=user,
                        value="coins",
                        delta=gift.fallback,
                        kind="grant",
                        source_kind=SOURCE,
                        source_ref=f"advent:{year}-{day:02d}",
                        idempotency_key=f"advent:{user}:{year}:{day}:fallback",
                        occurred_at=now,
                        base_amount=gift.fallback,
                        reason=f"advent door {day} (fallback)",
                    ),
                )
                row.delta = gift.fallback
