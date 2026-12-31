"""Maintainerr's rules in the portal's words (issue 677): its numbered properties and actions, and the
values it finds when asked to test a title."""

import json
import re
from collections.abc import Mapping, Sequence
from dataclasses import replace
from typing import Any

from portalab.capabilities.media.cleanup_rules import (
    TESTS,
    CleanupCondition,
    CleanupGroup,
    CleanupReason,
    join,
)
from portalab.connectors.http_base import parse_time

NUMBER, DATE, TEXT, BOOL, TEXT_LIST = "0", "1", "2", "3", "4"
DAY = 86400
MAX_CONDITIONS = 60
# a property's name in Maintainerr -> what it is for the portal
PROPERTIES = {
    **dict.fromkeys(("addDate", "mediaAddedAt", "fileDate"), "added"),
    **dict.fromkeys(("releaseDate", "inCinemas", "firstAirDate"), "released"),
    **dict.fromkeys(("seenBy", "sw_watchers", "sw_watchersSinceAdded"), "watched_by"),
    **dict.fromkeys(("sw_allEpisodesSeenBy", "sw_allEpisodesSeenBySinceAdded"), "finished_by"),
    **dict.fromkeys(("viewCount", "sw_amountOfViews", "playCount", "sw_playCount"), "views"),
    **dict.fromkeys(
        ("lastViewedAt", "sw_lastWatched", "lastPlayedAt", "sw_lastViewedAtThroughSeason"), "last_viewed"
    ),
    "sw_viewedEpisodes": "viewed_episodes",
    "isWatched": "watched",
    "rating_user": "rating_user",
    **dict.fromkeys(
        (
            "rating_critics",
            "rottenTomatoesRating",
            "rating_rottenTomatoesCritic",
            "rating_rottenTomatoesCriticShow",
        ),
        "rating_critics",
    ),
    **dict.fromkeys(
        ("rating_audience", "rating_rottenTomatoesAudience", "rating_rottenTomatoesAudienceShow"),
        "rating_audience",
    ),
    **dict.fromkeys(("rating_imdb", "rating_imdbShow", "imdbRating", "rating"), "rating_imdb"),
    **dict.fromkeys(("rating_tmdb", "rating_tmdbShow"), "rating_tmdb"),
    "traktRating": "rating_trakt",
    "watchlist_isWatchlisted": "watchlisted",
    "watchlist_isListedByUsers": "watchlisted_by",
    **dict.fromkeys(("favoritedBy", "sw_favoritedBy", "sw_favoritedBy_including_parent"), "favorited_by"),
    "addUser": "requested_by",
    "isRequested": "requested",
    **dict.fromkeys(("requestDate", "approvalDate"), "requested_at"),
    "amountRequested": "requests",
    **dict.fromkeys(("fileSize", "diskSizeEntireShow"), "size_mb"),
    "diskspace_remaining_gb": "disk_free_gb",
    "diskspace_remaining_percent": "disk_free_percent",
    **dict.fromkeys(("fileQuality", "fileVideoResolution"), "resolution"),
    **dict.fromkeys(("profile", "qualityProfileName", "fileQualityName"), "quality"),
    "genre": "genres",
    **dict.fromkeys(("tags", "labels"), "tags"),
    "originalLanguage": "language",
    **dict.fromkeys(
        ("collections", "collection_names", "collectionsIncludingSmart", "collection_names_including_smart"),
        "collections",
    ),
    **dict.fromkeys(("playlists", "playlist_names"), "playlists"),
    "monitored": "monitored",
    "ended": "ended",
    "sw_lastEpisodeAddedAt": "last_episode_added",
    "sw_lastEpisodeAiredAt": "last_episode_aired",
}


def _properties(constants: Any) -> dict[tuple[int, int], tuple[str, str, str]]:
    """``(application, property)`` -> its name, its label (« Seerr - Request date ») and its type."""
    out: dict[tuple[int, int], tuple[str, str, str]] = {}
    applications = constants.get("applications") if isinstance(constants, Mapping) else None
    for app in applications if isinstance(applications, list) else []:
        for prop in app.get("props") or []:
            kind = prop.get("type")
            key = str(kind.get("key") if isinstance(kind, Mapping) else kind)
            label = f"{app.get('name')} - {prop.get('humanName') or prop.get('name')}"
            out[(app.get("id"), prop.get("id"))] = (str(prop.get("name")), label, key)
    return out


def _custom(custom: Mapping[str, Any], kind: str) -> tuple[Any, int | None]:
    """A rule's own value: a number, a yes/no, a date, texts — or a number of days for a date."""
    raw = str(custom.get("value", ""))
    typed = str(custom.get("ruleTypeId"))
    if typed == NUMBER:
        number = float(raw)
        if kind == DATE:
            return None, round(number / DAY)
        return (int(number) if number.is_integer() else number), None
    if typed == BOOL:
        return raw in ("1", "true"), None
    if typed == DATE:
        return parse_time(raw), None
    if raw.startswith("["):
        listed = json.loads(raw)
        if isinstance(listed, list):
            return tuple(str(v) for v in listed), None
    return (raw,), None


def _condition(
    raw: Any, properties: Mapping[tuple[int, int], tuple[str, str, str]], first: bool
) -> CleanupCondition:
    rule = json.loads(raw) if isinstance(raw, str) else raw
    name, label, kind = properties.get(tuple(rule["firstVal"]), ("", "?", TEXT))
    field = PROPERTIES.get(name, "other")
    test = TESTS[int(rule["action"])]
    operator = rule.get("operator")
    joined = None if first else "or" if str(operator) == "1" else "and"
    value: Any = None
    days: int | None = None
    against: str | None = None
    if test in ("exists", "not_exists"):
        pass
    elif rule.get("lastVal"):
        other = properties.get(tuple(rule["lastVal"]), ("", "?", TEXT))
        against = PROPERTIES.get(other[0], "other")
    elif isinstance(rule.get("customVal"), Mapping):
        value, days = _custom(rule["customVal"], kind)
        if kind == BOOL and isinstance(value, int):
            value = bool(value)
    return CleanupCondition(field, test, joined, label, value, days, against)


def read_rule(group: Mapping[str, Any], constants: Any) -> CleanupReason:
    """A rule's groups of conditions, in its order; nothing when one of them is not understood — half a rule
    would tell the wrong reason."""
    properties = _properties(constants)
    sections: dict[Any, list[CleanupCondition]] = {}
    joined: dict[Any, str | None] = {}
    rules = group.get("rules")
    try:
        for row in (rules if isinstance(rules, list) else [])[:MAX_CONDITIONS]:
            section = row.get("section")
            condition = _condition(row["ruleJson"], properties, section not in sections)
            if section not in sections:
                operator = json.loads(row["ruleJson"]).get("operator")
                joined[section] = None if not sections else "and" if str(operator) == "0" else "or"
            sections.setdefault(section, []).append(condition)
    except (KeyError, TypeError, ValueError, IndexError, AttributeError):
        return CleanupReason()
    return CleanupReason(tuple(CleanupGroup(tuple(c), joined[key]) for key, c in sections.items()))


def _value(raw: Any, like: str) -> Any:
    if isinstance(raw, list):
        return tuple(str(v) for v in raw)
    if isinstance(raw, str) and re.match(r"\d{4}-\d{2}-\d{2}T", raw):
        return parse_time(raw)
    if like in ("requested", "watched", "watchlisted", "monitored", "ended") and isinstance(raw, int):
        return bool(raw)
    return raw


def _answered(condition: CleanupCondition, answer: Mapping[str, Any]) -> CleanupCondition:
    # a value left out could not be read; ``null`` is « none »
    unread = "firstValue" not in answer or (condition.against is not None and "secondValue" not in answer)
    return replace(
        condition,
        actual=_value(answer.get("firstValue"), condition.field),
        against_actual=_value(answer.get("secondValue"), condition.against or "")
        if condition.against
        else None,
        met=None if unread else bool(answer.get("result")),
    )


def _group(group: CleanupGroup, answers: Sequence[Any]) -> tuple[CleanupGroup, bool] | None:
    """The answers beside their conditions. Maintainerr leaves out those it had no need to look at: an « and »
    after a refusal, an « or » after a match. With them, whether one it looked at could not be read."""
    left = list(answers)
    unread = False
    out: list[CleanupCondition] = []
    held: bool | None = False
    for index, condition in enumerate(group.conditions):
        asked = index == 0 or (condition.joined == "and") == bool(held)
        if asked:
            answer = left.pop(0) if left else None
            if not isinstance(answer, Mapping) or answer.get("action") != condition.test:
                return None  # not the rule that was read: changed meanwhile
            result = bool(answer.get("result"))
            condition = _answered(condition, answer)
            unread = unread or condition.met is None
            held = result if index == 0 else join(held, condition.joined, result)
        out.append(condition)
    return None if left else (replace(group, conditions=tuple(out)), unread)


def with_answers(reason: CleanupReason, answer: Any) -> CleanupReason:
    """The rule with what Maintainerr found for the title."""
    results = answer.get("result") if isinstance(answer, Mapping) and answer.get("code") == 1 else None
    stats = results[0] if isinstance(results, list) and results and isinstance(results[0], Mapping) else {}
    sections = stats.get("sectionResults")
    if not isinstance(sections, list) or len(sections) != len(reason.groups):
        return reason
    groups: list[CleanupGroup] = []
    unread = False
    for group, section in zip(reason.groups, sections, strict=True):
        found = _group(group, section.get("ruleResults") or []) if isinstance(section, Mapping) else None
        if found is None:
            return reason
        groups.append(found[0])
        unread = unread or found[1]
    if stats.get("result") is True:
        return CleanupReason(tuple(groups), checked=True, matches=True)
    # « no » is only sure when all it looked at could be read
    return CleanupReason(tuple(groups), checked=not unread, matches=None if unread else False)
