"""Why a cleanup tool (Maintainerr) put a title on its list, in the portal's own words (issue 677).

A rule is groups of conditions; each condition compares something about the title (``field``) with a value,
a number of days or another field. ``solve`` reads them as the tool does, from the first to the last, with a
third answer — ``None``, not known — for what could not be read.
"""

from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from typing import Any

#: what a condition may look at; anything else is ``other`` (told by the tool's own name for it)
FIELDS = (
    "added",
    "collections",
    "disk_free_gb",
    "disk_free_percent",
    "ended",
    "favorited_by",
    "finished_by",
    "genres",
    "language",
    "last_episode_added",
    "last_episode_aired",
    "last_viewed",
    "monitored",
    "other",
    "playlists",
    "quality",
    "rating_audience",
    "rating_critics",
    "rating_imdb",
    "rating_tmdb",
    "rating_trakt",
    "rating_user",
    "released",
    "requested",
    "requested_at",
    "requested_by",
    "requests",
    "resolution",
    "size_mb",
    "tags",
    "viewed_episodes",
    "views",
    "watched",
    "watched_by",
    "watchlisted",
    "watchlisted_by",
)
#: the fields made of members' names: never told to another member
PEOPLE = frozenset({"watched_by", "finished_by", "requested_by", "watchlisted_by", "favorited_by"})
TESTS = (
    "bigger",
    "smaller",
    "equals",
    "not_equals",
    "contains",
    "before",
    "after",
    "in_last",
    "in_next",
    "not_contains",
    "contains_partial",
    "not_contains_partial",
    "contains_all",
    "not_contains_all",
    "count_equals",
    "count_not_equals",
    "count_bigger",
    "count_smaller",
    "exists",
    "not_exists",
)


@dataclass(frozen=True, slots=True)
class CleanupCondition:
    field: str
    test: str
    joined: str | None = None  # how it joins those before it in its group: ``and`` | ``or``
    label: str = ""  # the tool's own name of what it looks at
    value: Any = None  # a number, a yes/no, a text, a date or a tuple of texts
    days: int | None = None  # a date « so many days ago » (or ahead)
    against: str | None = None  # compared with another field rather than a value
    actual: Any = None  # the title's own, when it was read
    against_actual: Any = None
    met: bool | None = None  # ``None``: not known


@dataclass(frozen=True, slots=True)
class CleanupGroup:
    conditions: tuple[CleanupCondition, ...]
    joined: str | None = None


@dataclass(frozen=True, slots=True)
class CleanupReason:
    groups: tuple[CleanupGroup, ...] = ()
    checked: bool = False  # the tool looked at the title again just now, and could read everything
    matches: bool | None = None  # whether the rule still takes the title


def join(so_far: bool | None, joined: str | None, met: bool | None) -> bool | None:
    """« and » / « or » with an unknown: known only when the other side decides."""
    if joined == "and":
        return False if False in (so_far, met) else None if None in (so_far, met) else True
    return True if True in (so_far, met) else None if None in (so_far, met) else False


def solve_group(conditions: Iterable[CleanupCondition]) -> bool | None:
    result: bool | None = False
    for index, condition in enumerate(conditions):
        result = condition.met if index == 0 else join(result, condition.joined, condition.met)
    return result


def solve(groups: Sequence[CleanupGroup]) -> bool | None:
    result: bool | None = False
    for index, group in enumerate(groups):
        met = solve_group(group.conditions)
        result = met if index == 0 else join(result, group.joined, met)
    return result
