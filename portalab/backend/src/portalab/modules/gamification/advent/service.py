"""The Advent calendar (issue 524): from the 1st of December, a door a day — a day of the economy's time
zone — up to the 24th (or the 25th). Each door gives what it holds — Coins, XP or a shop product offered (a
booster, into the member's reserve) — and a little Christmas word. Opening is the member's gesture; the
server alone knows what a door holds until it is opened.

The calendar is the same for every member in a year and drawn again each year: each day's gift is drawn
from the administrator's pool (weighted), with the days the administrator fixed by hand (the 24th's big
gift by default), from a seed made of the year and the administrator's ``seed`` (changed to draw another
calendar). A missed door can still be opened later in the season when ``catch_up`` allows it.

A product is offered through ``marketplace.gifts`` once the door is recorded; when the shop cannot offer it
(unknown, switched off) its ``fallback`` Coins are given instead, so a door never holds nothing by mistake.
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

from portalab.capabilities.marketplace import GIFTS
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.errors import Conflict, Unavailable, ValidationFailed
from portalab.core.time import Clock, utc_now
from portalab.modules.gamification.ledger.writer import Entry, LedgerWriter, lock_user
from portalab.modules.gamification.models import AdventDoor
from portalab.modules.gamification.observability import log
from portalab.modules.gamification.settings import DEFAULT_ADVENT_FIXED, DEFAULT_ADVENT_POOL

SOURCE = "advent"  # its own source in the histories (issue 524)
MAX_GIFTS = 24
MAX_MESSAGES = 60
DAYS = (24, 25)
DECEMBER = 12
TEASE_DAYS = 14  # the calendar shows, closed, this many days before the 1st of December

Season = Literal["off", "before", "open", "after"]


class AlreadyOpened(Conflict):
    default_code = "gamification.advent_already_opened"
    default_title = "This door is already open"


class NotYet(Conflict):
    default_code = "gamification.advent_not_yet"
    default_title = "This door does not open yet"


class Missed(Conflict):
    default_code = "gamification.advent_missed"
    default_title = "This door can no longer be opened"


class Gift(BaseModel):
    model_config = ConfigDict(extra="ignore", frozen=True)
    key: str = Field(default="gift", pattern=r"^[a-z0-9][a-z0-9_-]{0,47}$")
    kind: Literal["coins", "xp", "product"]
    amount: int = Field(default=0, ge=0, le=10_000)  # a door never takes anything
    product: str | None = Field(default=None, max_length=96)
    labels: dict[str, str] = Field(default_factory=dict)
    weight: int = Field(default=1, ge=1, le=1000)
    fallback: int = Field(default=50, ge=0, le=10_000)  # Coins when the product cannot be offered

    @model_validator(mode="after")
    def _coherent(self) -> "Gift":
        if self.kind in ("coins", "xp") and self.amount <= 0:
            raise ValueError("a Coins or XP gift gives some")
        if self.kind == "product" and not self.product:
            raise ValueError("a product gift names its product")
        return self

    def label(self, language: str) -> str | None:
        return self.labels.get(language.split("-")[0]) or self.labels.get("en") or None


# A word for each door, drawn again each year (the administrator may write their own)
DEFAULT_MESSAGES: list[dict[str, str]] = [
    {
        "fr": "Le premier sapin décoré dans une maison remonterait au XVIe siècle, en Alsace.",
        "en": "The first decorated Christmas tree in a home is said to date from 16th-century Alsace.",
    },
    {
        "fr": "« Maman, j'ai raté l'avion » a été tourné en grande partie dans un lycée désaffecté.",
        "en": "Much of « Home Alone » was shot in an empty high school.",
    },
    {
        "fr": "Pourquoi le Père Noël est-il si doué en musique ? Il a le sens du rythme… des rennes.",
        "en": "Why does Santa love music? Because he always gets into the sleigh-ride rhythm.",
    },
    {
        "fr": "« La vie est belle » (1946), un échec à sa sortie, est devenu le film de Noël par excellence.",
        "en": "« It's a Wonderful Life » (1946) flopped on release before becoming the Christmas classic.",
    },
    {
        "fr": "Rudolph, le renne au nez rouge, est né en 1939 dans le livret d'un grand magasin.",
        "en": "Rudolph the red-nosed reindeer was born in 1939, in a department store's colouring book.",
    },
    {
        "fr": "Que dit un bonhomme de neige à un autre ? « Ça sent la carotte ! »",
        "en": "What did one snowman say to the other? « Smells like carrots around here! »",
    },
    {
        "fr": "« Love Actually » entremêle dix histoires d'amour pendant les cinq semaines avant Noël.",
        "en": "« Love Actually » weaves ten love stories through the five weeks before Christmas.",
    },
    {
        "fr": "La bûche de Noël rappelle la grosse bûche qui brûlait toute la nuit du réveillon.",
        "en": "The Yule log cake recalls the big log that used to burn all through Christmas Eve.",
    },
    {
        "fr": "« L'Étrange Noël de monsieur Jack » a demandé trois ans d'animation image par image.",
        "en": "« The Nightmare Before Christmas » took three years of stop-motion animation.",
    },
    {
        "fr": "En Islande, treize lutins farceurs descendent des montagnes, un par nuit, avant Noël.",
        "en": "In Iceland, thirteen prankster Yule Lads come down from the mountains, one a night.",
    },
    {
        "fr": "« Piège de cristal » se passe la veille de Noël : film de Noël ou pas ? Le débat continue.",
        "en": "« Die Hard » takes place on Christmas Eve: a Christmas film or not? The debate goes on.",
    },
    {
        "fr": "Le chant « Douce nuit » a été traduit dans plus de 300 langues.",
        "en": "« Silent Night » has been translated into more than 300 languages.",
    },
    {
        "fr": "Quel est le comble pour un lutin ? Avoir une petite mine en plein atelier.",
        "en": "What do elves learn at school? The elf-abet.",
    },
    {
        "fr": "Les papillotes lyonnaises cachent une blague ou une citation dans leur papier.",
        "en": "Christmas crackers were invented in London in the 1840s by a sweet maker.",
    },
    {
        "fr": "« Le Grinch » de Jim Carrey : quatre heures de maquillage chaque matin de tournage.",
        "en": "Jim Carrey's « Grinch » took four hours of make-up every shooting day.",
    },
    {
        "fr": "Au Japon, un repas de poulet frit est devenu une tradition de Noël depuis les années 1970.",
        "en": "In Japan, a fried-chicken dinner has been a Christmas tradition since the 1970s.",
    },
    {
        "fr": "« Un conte de Noël » de Dickens a été écrit en six semaines, en 1843.",
        "en": "Dickens wrote « A Christmas Carol » in six weeks, in 1843.",
    },
    {
        "fr": "Pourquoi les rennes ont-ils des bois ? Parce que le Père Noël n'a pas trouvé de guidon.",
        "en": "Why does Santa's sleigh need reindeer? Because the sleigh has no horse-power of its own.",
    },
    {
        "fr": "La tradition des calendriers de l'Avent est née en Allemagne au XIXe siècle.",
        "en": "Advent calendars were born in 19th-century Germany.",
    },
    {
        "fr": "« Elfe » : Will Ferrell a vraiment mangé tous ces bonbons au tournage… et l'a regretté.",
        "en": "« Elf »: Will Ferrell really ate all that candy on set — and regretted it.",
    },
    {
        "fr": "Le houx et le gui étaient déjà suspendus en hiver bien avant que Noël existe.",
        "en": "Holly and mistletoe were hung in winter long before Christmas existed.",
    },
    {
        "fr": "« Le Pôle Express » a été l'un des premiers films entièrement en capture de mouvement.",
        "en": "« The Polar Express » was one of the first films made entirely with motion capture.",
    },
    {
        "fr": "Les treize desserts de Provence représentent le Christ et les douze apôtres.",
        "en": "Provence's thirteen desserts stand for Christ and the twelve apostles.",
    },
    {
        "fr": "Ce soir, c'est le réveillon : bonnes fêtes à toute la maison !",
        "en": "Tonight is Christmas Eve: happy holidays to the whole household!",
    },
    {
        "fr": "Joyeux Noël ! Un bon film, un plaid, et le tour est joué.",
        "en": "Merry Christmas! A good film, a blanket, and you're all set.",
    },
]


def parse_gifts(raw: Any, fallback: list[dict[str, Any]]) -> list[Gift]:
    """The administrator's gifts (those that do not make sense are left out); the defaults when none
    remains."""
    out: list[Gift] = []
    for item in (raw if isinstance(raw, list) else [])[:MAX_GIFTS]:
        try:
            out.append(Gift.model_validate(item))
        except ValidationError:
            continue
    return out or [Gift.model_validate(item) for item in fallback]


def parse_fixed(raw: Any) -> dict[int, Gift]:
    """The days fixed by hand: ``{"24": gift}``."""
    out: dict[int, Gift] = {}
    for day, item in raw.items() if isinstance(raw, Mapping) else []:
        try:
            number = int(day)
            gift = Gift.model_validate(item)
        except (TypeError, ValueError, ValidationError):
            continue
        if 1 <= number <= max(DAYS):
            out[number] = gift
    return out


def parse_messages(raw: Any) -> list[dict[str, str]]:
    out = [
        {str(k): str(v)[:400] for k, v in item.items() if isinstance(v, str) and v.strip()}
        for item in (raw if isinstance(raw, list) else [])[:MAX_MESSAGES]
        if isinstance(item, Mapping)
    ]
    out = [m for m in out if m]
    return out or [dict(m) for m in DEFAULT_MESSAGES]


@dataclass(frozen=True, slots=True)
class Door:
    day: int
    gift: Gift
    message: dict[str, str]
    fixed: bool = False


def _zone(name: str) -> ZoneInfo:
    try:
        return ZoneInfo(name)
    except (KeyError, ValueError):
        return ZoneInfo("UTC")


def _text(message: Mapping[str, str], language: str) -> str:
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
        seed = str(settings.get("seed", 0))[:40]
        rng = random.Random(f"advent:{year}:{seed}")  # noqa: S311 — a festive draw, not a secret
        words = list(messages)
        rng.shuffle(words)
        doors: list[Door] = []
        for day in range(1, self.days() + 1):
            message = words[(day - 1) % len(words)]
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
        if door.gift.kind == "product":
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

    async def _offer(self, user: UUID, gift: Gift, year: int, day: int, now: datetime) -> None:
        given = False
        gifts = self.capabilities.system_providers(GIFTS)
        if gifts and gift.product:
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
                log.warning("advent product not offered, Coins instead")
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
