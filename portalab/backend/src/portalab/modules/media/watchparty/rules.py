"""Spec 033: the rules of a watch party, without any storage — what the creator may ask (filters, deck size,
match rule, screening time), which library titles a filter keeps, when a title is a match and how the result
is ranked. Deterministic: the same inputs always give the same answer (constitution XIV)."""

import hashlib
import math
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any, Literal
from uuid import UUID

from portalab.core.errors import BadRequest
from portalab.modules.media.taste.features import fold, genres_of

Kind = Literal["movie", "series"]
KINDS: tuple[str, ...] = ("movie", "series")
States = Literal["open", "closed", "cancelled"]
DECK_MIN, DECK_MAX, DECK_DEFAULT = 10, 100, 30
POOL_MIN = 5  # fewer titles than this: nothing worth swiping
LEAD = timedelta(minutes=15)  # the screening is at least this far ahead when set
REMIND_BEFORE = timedelta(hours=2)
CLOSEST = 3  # without a match, the result shows this many of the best-liked titles
MAX_PARTICIPANTS = 30
AGES: tuple[int, ...] = (0, 6, 10, 12, 14, 16, 18)


@dataclass(frozen=True, slots=True)
class Filters:
    """What the creator keeps of the libraries' titles of the party's kind; nothing set: every title."""

    genres: tuple[str, ...] = ()  # any of these (folded keys)
    without_genres: tuple[str, ...] = ()  # none of these
    countries: tuple[str, ...] = ()  # ISO 3166-1 codes of production
    languages: tuple[str, ...] = ()  # spoken languages, folded
    year_from: int | None = None
    year_to: int | None = None
    min_rating: float | None = None  # 0 to 10
    runtime_min: int | None = None  # minutes (films)
    runtime_max: int | None = None
    seasons_max: int | None = None  # series
    max_age: int | None = None  # the strictest age rating kept
    include_seen: bool = False  # titles every participant has seen

    @classmethod
    def parse(cls, raw: Mapping[str, Any] | None) -> "Filters":
        raw = raw or {}

        def keys(name: str, limit: int = 30) -> tuple[str, ...]:
            values = raw.get(name) or []
            if not isinstance(values, list | tuple):
                raise BadRequest(f"{name} must be a list", code="watchparty.filters")
            out = []
            for value in values[:limit]:
                key = fold(str(value))[:60]
                if key and key not in out:
                    out.append(key)
            return tuple(out)

        def number(name: str, low: float, high: float) -> float | None:
            value = raw.get(name)
            if value is None or value == "":
                return None
            if isinstance(value, bool) or not isinstance(value, int | float) or not low <= value <= high:
                raise BadRequest(f"{name} must be between {low:g} and {high:g}", code="watchparty.filters")
            return float(value)

        def whole(name: str, low: int, high: int) -> int | None:
            value = number(name, low, high)
            return None if value is None else int(value)

        codes = (str(c).strip().upper()[:2] for c in (raw.get("countries") or [])[:30])
        countries = tuple(dict.fromkeys(code for code in codes if code))
        filters = cls(
            genres=keys("genres"),
            without_genres=keys("without_genres"),
            countries=countries,
            languages=keys("languages"),
            year_from=whole("year_from", 1870, 2200),
            year_to=whole("year_to", 1870, 2200),
            min_rating=number("min_rating", 0, 10),
            runtime_min=whole("runtime_min", 0, 1000),
            runtime_max=whole("runtime_max", 0, 1000),
            seasons_max=whole("seasons_max", 1, 200),
            max_age=whole("max_age", 0, 18),
            include_seen=bool(raw.get("include_seen", False)),
        )
        if filters.year_from and filters.year_to and filters.year_from > filters.year_to:
            raise BadRequest("year_from is after year_to", code="watchparty.filters")
        if filters.runtime_min and filters.runtime_max and filters.runtime_min > filters.runtime_max:
            raise BadRequest("runtime_min is above runtime_max", code="watchparty.filters")
        return filters

    def dump(self) -> dict[str, Any]:
        out: dict[str, Any] = {}
        for name in self.__slots__:
            value = getattr(self, name)
            if value not in (None, (), False):
                out[name] = list(value) if isinstance(value, tuple) else value
        return out


@dataclass(frozen=True, slots=True)
class Candidate:
    """A title of the libraries with what the filters read of it."""

    id: UUID
    title: str
    year: int | None = None
    genres: frozenset[str] = frozenset()  # folded keys
    countries: frozenset[str] = frozenset()
    languages: frozenset[str] = frozenset()
    rating: float | None = None
    runtime: int | None = None
    seasons: int | None = None
    age: int | None = None


def genre_keys(values: Iterable[str]) -> frozenset[str]:
    return frozenset(key for value in values for key in genres_of(str(value)))


def keeps(filters: Filters, title: Candidate) -> bool:
    """Whether a title passes the creator's filters (a criterion the title says nothing of keeps it out
    only when that criterion is set: an unknown year does not pass « from 1990 »)."""
    if filters.genres and not (title.genres & set(filters.genres)):
        return False
    if filters.without_genres and title.genres & set(filters.without_genres):
        return False
    if filters.countries and not (title.countries & set(filters.countries)):
        return False
    if filters.languages and not (title.languages & set(filters.languages)):
        return False
    if filters.year_from is not None and (title.year is None or title.year < filters.year_from):
        return False
    if filters.year_to is not None and (title.year is None or title.year > filters.year_to):
        return False
    if filters.min_rating is not None and (title.rating is None or title.rating < filters.min_rating):
        return False
    if filters.runtime_min is not None and (title.runtime is None or title.runtime < filters.runtime_min):
        return False
    if filters.runtime_max is not None and (title.runtime is None or title.runtime > filters.runtime_max):
        return False
    if filters.seasons_max is not None and (title.seasons is None or title.seasons > filters.seasons_max):
        return False
    return not (filters.max_age is not None and (title.age is None or title.age > filters.max_age))


def check_deck_size(size: int) -> int:
    if not DECK_MIN <= size <= DECK_MAX:
        raise BadRequest(f"the deck holds {DECK_MIN} to {DECK_MAX} titles", code="watchparty.deck_size")
    return size


def check_rule(rule_min: int | None, participants: int) -> int | None:
    """``None``: everyone must like a title. A majority is a number of likes from just over half of the
    participants up to all of them, never fewer than 2."""
    if rule_min is None:
        return None
    lowest = max(2, participants // 2 + 1)
    if rule_min < lowest or rule_min > max(participants, lowest):
        raise BadRequest(
            f"a majority is {lowest} to {max(participants, lowest)} likes", code="watchparty.rule"
        )
    return rule_min


def check_screening(at: datetime, now: datetime) -> datetime:
    if at.tzinfo is None:
        raise BadRequest("the screening time needs its time zone", code="watchparty.screening")
    if at < now + LEAD:
        raise BadRequest("the screening is at least 15 minutes ahead", code="watchparty.screening")
    if at > now + timedelta(days=366):
        raise BadRequest("the screening is within a year", code="watchparty.screening")
    return at


def needed(rule_min: int | None, joined: int) -> int | None:
    """How many likes make a match among ``joined`` participants — ``None`` when no match is possible (fewer
    than 2 joined). A majority above the joined count falls back to everyone."""
    if joined < 2:
        return None
    if rule_min is None:
        return joined
    return min(rule_min, joined)


def is_match(likes: int, rule_min: int | None, joined: int) -> bool:
    need = needed(rule_min, joined)
    return need is not None and likes >= need


def draw(candidates: Sequence[UUID], size: int, seed: str) -> list[UUID]:
    """``size`` titles among the candidates, the same for the same seed (the party's id)."""
    ranked = sorted(candidates, key=lambda c: _hash(seed, str(c)))
    return ranked[:size]


def order_for(titles: Iterable[UUID], party: UUID, user: UUID) -> list[UUID]:
    """Each participant's own order through the shared pool — stable, so a deck reopened is the same."""
    return sorted(titles, key=lambda t: _hash(str(party), str(user), str(t)))


def _hash(*parts: str) -> str:
    return hashlib.sha256("\x1f".join(parts).encode()).hexdigest()


@dataclass(frozen=True, slots=True)
class Tally:
    id: UUID
    title: str
    likes: int
    rating: float | None = None
    matched: bool = False


@dataclass(slots=True)
class Result:
    matches: list[Tally] = field(default_factory=list)
    closest: list[Tally] = field(default_factory=list)
    chosen: UUID | None = None
    nobody: bool = False  # nobody but the creator joined


def rank(tallies: Iterable[Tally]) -> list[Tally]:
    def key(t: Tally) -> tuple[int, float, str]:
        return (-t.likes, -(t.rating if t.rating is not None else -math.inf), t.title)

    return sorted(tallies, key=key)


def result(tallies: Iterable[Tally], chosen: UUID | None, joined: int) -> Result:
    """The matches ranked by likes (ties: rating, then title), « the one » first; without any, the best-liked
    titles as « the closest » (only titles somebody liked). A match stays one when people left since; with
    no match and fewer than two participants, nobody joined."""
    tallies = list(tallies)
    matches = rank(t for t in tallies if t.matched)
    if not matches and joined < 2:
        return Result(chosen=None, nobody=True)
    if chosen is not None:
        matches.sort(key=lambda t: t.id != chosen)
    closest = [] if matches else [t for t in rank(tallies) if t.likes > 0][:CLOSEST]
    kept = chosen if any(t.id == chosen for t in matches) else None
    return Result(matches=matches, closest=closest, chosen=kept)
