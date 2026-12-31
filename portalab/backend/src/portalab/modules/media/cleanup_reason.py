"""What takes a title off the cleanup's list (issue 677): the rule read again as if the title had been
watched, or put on a watchlist — told only when that is enough for sure, whatever could not be read."""

from collections.abc import Callable
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any

from portalab.capabilities.media.cleanup_rules import (
    PEOPLE,
    CleanupCondition,
    CleanupGroup,
    CleanupReason,
    solve,
    solve_group,
)

ANYONE = "\0someone"
# texts a member may read; the others (tags, paths, names…) can hold a member's name
TOLD_TEXTS = frozenset({"genres", "language", "quality", "resolution", "collections"})
Effect = Callable[[CleanupCondition, datetime], bool | None]


def _names(value: Any) -> set[str]:
    listed = value if isinstance(value, list | tuple) else [value]
    return {str(name).casefold() for name in listed if name not in (None, "")}


def _number(test: str, actual: float, value: Any) -> bool | None:
    if isinstance(value, bool) or not isinstance(value, int | float):
        return None
    answers = {
        "bigger": actual > value,
        "smaller": actual < value,
        "equals": actual == value,
        "not_equals": actual != value,
    }
    return answers.get(test)


def _watched_now(condition: CleanupCondition, now: datetime) -> bool | None:
    """A « last seen » condition for a title seen just now."""
    limit = condition.value if isinstance(condition.value, datetime) else None
    if condition.days is not None:
        back = condition.test in ("before", "in_last")
        limit = now - timedelta(days=condition.days) if back else now + timedelta(days=condition.days)
    if condition.test in ("exists", "not_exists"):
        return condition.test == "exists"
    if limit is None:
        return None
    answers = {"before": now <= limit, "after": now >= limit, "in_last": now >= limit, "in_next": False}
    return answers.get(condition.test)


def _seen_by(condition: CleanupCondition, people: set[str]) -> bool | None:
    """A « seen by » condition once ``people`` saw the title too."""
    test = condition.test
    if test in ("exists", "not_exists"):
        return test == "exists"
    if test.startswith("count_"):
        if isinstance(condition.actual, list | tuple):
            before = len(_names(condition.actual))
            after = len(_names(condition.actual) | people)
            # someone who may already have seen it: the count may not move
            if ANYONE in people and before:
                return condition.met
            return _number(test.removeprefix("count_"), after, condition.value)
        return False if test == "count_equals" and condition.value == 0 else None
    wanted = _names(condition.against_actual if condition.against else condition.value)
    if not wanted or test not in ("contains", "not_contains"):
        return condition.met
    if wanted & people:
        return test == "contains"
    return condition.met


def _watch(condition: CleanupCondition, now: datetime, *, whole: bool, named: bool) -> bool | None:
    field = condition.field
    if field == "last_viewed":
        return _watched_now(condition, now)
    if field == "watched":
        return _yes(condition)
    if field in ("views", "viewed_episodes"):
        if isinstance(condition.actual, int | float) and not isinstance(condition.actual, bool):
            return _number(condition.test, condition.actual + 1, condition.value)
        # seen once at least, whatever it was
        once = _number(condition.test, 1, condition.value)
        return once if condition.test in ("equals", "smaller") and once is False and _one(condition) else None
    if field == "watched_by" or (field == "finished_by" and whole):
        if named:
            wanted = _names(condition.against_actual if condition.against else condition.value)
            if not wanted and condition.against == "requested_by" and condition.test == "not_contains":
                return False  # the one who asked for it is not known here, but will have seen it
            return _seen_by(condition, wanted or {ANYONE})
        return _seen_by(condition, {ANYONE})
    return condition.met


def _one(condition: CleanupCondition) -> bool:
    """« Never seen », « seen less than once »: false from the first view on."""
    return (condition.test == "equals" and condition.value == 0) or (
        condition.test == "smaller" and condition.value <= 1
    )


def _yes(condition: CleanupCondition) -> bool | None:
    if condition.test in ("exists", "not_exists"):
        return condition.test == "exists"
    if condition.test not in ("equals", "not_equals"):
        return None
    return bool(condition.value) == (condition.test == "equals")


def _watchlist(condition: CleanupCondition, now: datetime) -> bool | None:
    if condition.field == "watchlisted":
        return _yes(condition)
    if condition.field == "watchlisted_by":
        return _seen_by(condition, {ANYONE})
    return condition.met


def _after(groups: tuple[CleanupGroup, ...], effect: Effect, now: datetime) -> bool | None:
    return solve(
        [replace(g, conditions=tuple(replace(c, met=effect(c, now)) for c in g.conditions)) for g in groups]
    )


WAYS: tuple[tuple[str, Effect], ...] = (
    ("watch", lambda c, now: _watch(c, now, whole=False, named=False)),
    ("watch_all", lambda c, now: _watch(c, now, whole=True, named=False)),
    ("watch_requester", lambda c, now: _watch(c, now, whole=False, named=True)),
    ("watch_all_requester", lambda c, now: _watch(c, now, whole=True, named=True)),
)


def _relevant(reason: CleanupReason) -> tuple[CleanupGroup, ...]:
    """The groups that hold (or may hold) the title, when any one is enough to be on the list."""
    if any(g.joined == "and" for g in reason.groups[1:]):
        return reason.groups
    kept = [g for g in reason.groups if solve_group(g.conditions) is not False] or list(reason.groups)
    return tuple(replace(g, joined="or" if i else None) for i, g in enumerate(kept))


def ways_out(reason: CleanupReason, now: datetime) -> list[dict[str, Any]]:
    """What a member can do for the rule to let the title go: watching it (all of it, or by the one who asked
    for it), putting it on a watchlist. Only what is enough by itself, and for sure."""
    if not reason.groups or reason.matches is False:
        return []
    out: list[dict[str, Any]] = []
    asked = any(c.against == "requested_by" for g in reason.groups for c in g.conditions)
    for kind, effect in WAYS:
        if _after(reason.groups, effect, now) is False:
            days = [
                c.days
                for g in reason.groups
                for c in g.conditions
                if c.field == "last_viewed" and c.test == "before" and c.days
            ]
            name = kind if asked else kind.replace("requester", "person")
            out.append({"kind": name, "days": min(days) if days else None})
            break
    if _after(reason.groups, _watchlist, now) is False:
        out.append({"kind": "watchlist", "days": None})
    return out


def _counted(condition: CleanupCondition) -> bool:
    """« Seen less than five times »: once more is not enough, more may be."""
    return condition.field in ("views", "viewed_episodes") and condition.test in ("smaller", "equals")


def _watching(reason: CleanupReason, ways: list[dict[str, Any]], now: datetime) -> str:
    """Whether watching it is ``enough``, changes ``no``thing for the rule, or ``maybe`` helps."""
    if any(way["kind"].startswith("watch") and way["kind"] != "watchlist" for way in ways):
        return "enough"
    conditions = [c for g in reason.groups for c in g.conditions]
    helps = any(
        c.met is not False and (_counted(c) or effect(c, now) not in (c.met, True))
        for _, effect in WAYS
        for c in conditions
    )
    return "maybe" if helps else "no"


def _told(condition: CleanupCondition) -> dict[str, Any]:
    """A condition as a member may read it: never who saw, asked for or listed the title."""

    def shown(value: Any) -> Any:
        if isinstance(value, datetime):
            return value.isoformat()
        if isinstance(value, bool | int | float):
            return value
        if condition.field in TOLD_TEXTS and isinstance(value, str | list | tuple):
            return [str(v)[:60] for v in ([value] if isinstance(value, str) else value)][:6]
        return None

    people = condition.field in PEOPLE
    known = condition.field != "other"
    return {
        "field": condition.field,
        "test": condition.test,
        "joined": condition.joined,
        "label": None if known else condition.label[:120],
        "value": shown(condition.value),
        "days": condition.days,
        "against": condition.against,
        "actual": None if people or not known else shown(condition.actual),
        "met": condition.met,
    }


def told(reason: CleanupReason, now: datetime) -> dict[str, Any]:
    """The rule for a title's page: the conditions that put it there, and what takes it off."""
    groups = _relevant(reason)
    ways = ways_out(reason, now)
    return {
        "checked": reason.checked,
        "matches": reason.matches,
        "groups": [
            {
                "joined": group.joined,
                # what is not true of the title had no part in it (an « or » of the group)
                "conditions": [_told(c) for c in group.conditions if c.met is not False]
                or [_told(c) for c in group.conditions],
            }
            for group in groups
        ],
        "ways": ways,
        "watching": _watching(reason, ways, now) if reason.groups and reason.matches is not False else None,
    }


WAYS_IN_WORDS = {
    "watch": "watch it (any member)",
    "watch_all": "watch all of it (any member)",
    "watch_requester": "the member who requested it watches it",
    "watch_all_requester": "the member who requested it watches all of it",
    "watch_person": "a member named by the rule watches it",
    "watch_all_person": "a member named by the rule watches all of it",
    "watchlist": "put it on a watchlist",
}
WATCHING_IN_WORDS = {
    "enough": "enough to keep it",
    "maybe": "may help, not sure",
    "no": "changes nothing: this rule does not spare a title that was watched",
}


def in_words(reasons: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """The reasons for the assistant: short, in English, with no member's name (``told`` left them out)."""
    out: list[dict[str, Any]] = []
    for reason in reasons[:3]:
        groups = [
            [
                " ".join(
                    str(part)
                    for part in (
                        condition["label"] or condition["field"],
                        condition["test"],
                        condition["value"],
                        f"{condition['days']} days" if condition["days"] is not None else None,
                        condition["against"],
                        f"(this title: {condition['actual']})" if condition["actual"] is not None else None,
                    )
                    if part is not None
                )
                for condition in group["conditions"]
            ]
            for group in reason["groups"]
        ]
        out.append(
            {
                "rule": reason["rule"],
                "added_by_hand": reason["manual"],
                "taken_when_all_of_one_group_is_true": groups,
                "checked_for_this_title": reason["checked"],
                "no_longer_matches_the_rule": reason["matches"] is False,
                "watching_it": WATCHING_IN_WORDS.get(reason["watching"] or ""),
                "enough_to_keep_it_without_a_rescue": [WAYS_IN_WORDS[w["kind"]] for w in reason["ways"]],
            }
        )
    return out
