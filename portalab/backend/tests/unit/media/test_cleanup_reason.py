"""Issue 677 — what takes a title off the cleanup's list depends on its rule: watching it when the rule looks
at views, only by the one who asked for it, a watchlist, or nothing but a rescue; never a member's name."""

import json
from datetime import UTC, datetime
from pathlib import Path

import pytest

from portalab.capabilities.media.cleanup_rules import (
    FIELDS,
    TESTS,
    CleanupCondition,
    CleanupGroup,
    CleanupReason,
    solve,
)
from portalab.modules.media.cleanup_reason import in_words, told

NOW = datetime(2026, 12, 31, tzinfo=UTC)
LOCALES = Path(__file__).parents[3] / "locales"
C = CleanupCondition


def rule(*groups: list[CleanupCondition], joined: str = "or", matches: bool | None = True) -> CleanupReason:
    made = [CleanupGroup(tuple(g), joined if i else None) for i, g in enumerate(groups)]
    return CleanupReason(tuple(made), checked=matches is not None, matches=matches)


def ways(reason: CleanupReason) -> list[str]:
    return [w["kind"] for w in told(reason, NOW)["ways"]]


OLD = C("added", "before", "and", days=120, actual=datetime(2026, 3, 1, tzinfo=UTC), met=True)


@pytest.mark.parametrize(
    ("condition", "expected"),
    [
        (C("views", "equals", value=0, actual=0, met=True), "watch"),
        (C("views", "smaller", value=1), "watch"),  # not read: once is enough all the same
        (C("views", "smaller", value=3, actual=2, met=True), "watch"),
        (C("last_viewed", "before", days=60, met=True), "watch"),
        (C("last_viewed", "not_exists", met=True), "watch"),
        (C("watched", "equals", value=False, met=True), "watch"),
        (C("watched_by", "count_equals", value=0, actual=(), met=True), "watch"),
        (C("watched_by", "not_exists"), "watch"),
        (C("finished_by", "not_exists", met=True), "watch_all"),
        (C("watched_by", "not_contains", against="requested_by", met=True), "watch_requester"),
        (C("watched_by", "not_contains", value=("Ada",), actual=("bob",), met=True), "watch_person"),
        (C("watchlisted", "equals", value=False, met=True), "watchlist"),
        (C("watchlisted_by", "count_equals", value=0, actual=(), met=True), "watchlist"),
    ],
)
def test_what_is_enough(condition: CleanupCondition, expected: str) -> None:
    assert ways(rule([condition, OLD])) == [expected]


@pytest.mark.parametrize(
    "condition",
    [
        C("views", "smaller", value=5, actual=2, met=True),  # once more is not five times
        C("views", "smaller", value=5),  # how many times it was seen could not be read
        C("last_viewed", "after", days=0, met=True),
        C("rating_imdb", "smaller", value=5, actual=4.2, met=True),
        C("watched_by", "contains", against="requested_by", met=True),
    ],
)
def test_what_is_not_enough(condition: CleanupCondition) -> None:
    assert ways(rule([condition, OLD])) == []


def test_the_owners_rule_never_spares_a_watched_title() -> None:
    """« Requested films never seen », whose conditions say otherwise: seen by the one who asked and 90 days
    old, or simply 120 days old — whether Seerr answered Maintainerr or not."""
    for met in (True, None):
        reason = rule(
            [
                C("watched_by", "contains", against="requested_by", actual=("Zoe",), met=met),
                C("requested", "equals", "and", value=True, met=met),
                C("added", "before", "and", days=90, met=met),
            ],
            [C("added", "before", days=120, met=met), C("requested", "equals", "and", value=True, met=met)],
            matches=met,
        )
        page = told(reason, NOW)
        assert (page["ways"], page["watching"], len(page["groups"])) == ([], "no", 2)
        assert "Zoe" not in json.dumps(page)


def test_every_way_onto_the_list_must_close() -> None:
    seen = C("views", "equals", value=0, actual=0, met=True)
    assert ways(rule([seen], [OLD])) == []  # still old enough
    assert ways(rule([seen], [OLD], joined="and")) == ["watch"]
    late = C("added", "before", days=400, met=False)
    page = told(rule([seen], [late]), NOW)
    assert [w["kind"] for w in page["ways"]] == ["watch"]
    assert [c["field"] for g in page["groups"] for c in g["conditions"]] == ["views"]  # not the other group


def test_a_watched_title_comes_back_after_a_while() -> None:
    page = told(rule([C("last_viewed", "before", days=60, met=True)]), NOW)
    assert page["ways"] == [{"kind": "watch", "days": 60}] and page["watching"] == "enough"
    unsure = told(rule([C("views", "smaller", value=5, actual=2, met=True)]), NOW)
    assert unsure["watching"] == "maybe"


def test_a_title_the_rule_let_go() -> None:
    page = told(rule([C("views", "equals", value=0, actual=1, met=False)], matches=False), NOW)
    assert (page["matches"], page["ways"], page["watching"]) == (False, [], None)
    assert told(CleanupReason(), NOW)["groups"] == []


def test_no_members_name_is_told() -> None:
    names = ("Ada", "Bob")
    reason = rule(
        [
            C("watched_by", "contains", value=("Ada",), actual=names, met=True),
            C("requested_by", "equals", "and", value=("Ada",), actual=names, met=True),
            C("tags", "contains", "and", value=("1 - Ada",), actual=("1 - Ada",), met=True),
            C(
                "other",
                "equals",
                "and",
                label="Radarr - File path",
                value=("/x/Ada",),
                actual="/x/Ada",
                met=True,
            ),
            C("genres", "contains", "and", value=("Horror",), actual=("Horror",), met=True),
        ]
    )
    page = told(reason, NOW)
    said = json.dumps([page, in_words([{"rule": "R", "manual": False, **page}])])
    assert "Ada" not in said and "Bob" not in said and "Horror" in said and "Radarr - File path" in said


def test_unknowns() -> None:
    assert solve([]) is False
    assert solve(rule([C("views", "equals"), C("added", "before", "and", met=False)]).groups) is False
    assert solve(rule([C("views", "equals"), C("added", "before", "or", met=True)]).groups) is True
    assert solve(rule([C("views", "equals")]).groups) is None


@pytest.mark.parametrize("language", ["en", "fr"])
def test_every_field_and_test_has_its_words(language: str) -> None:
    words = json.loads((LOCALES / language / "media.json").read_text())
    missing = [f for f in FIELDS if f != "other" and f"leaving.field.{f}" not in words]
    missing += [t for t in TESTS if f"leaving.test.{t}" not in words]
    assert missing == []
