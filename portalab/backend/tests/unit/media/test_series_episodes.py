"""Issue 666 — a series « partially available »: what its download manager knows of its episodes, crossed
with those the library holds."""

from datetime import UTC, datetime, timedelta

from portalab.capabilities.media import SourceEpisode
from portalab.modules.media.requests.episodes import LISTED, summary

NOW = datetime(2026, 12, 25, 12, tzinfo=UTC)


def _ep(season: int, episode: int, days: int | None, has_file: bool = False) -> SourceEpisode:
    at = None if days is None else NOW + timedelta(days=days)
    return SourceEpisode(season, episode, f"{season}x{episode}", at, has_file)


def test_a_season_under_way_is_partial() -> None:
    """Two episodes out, both here; the others to come, each with its date — one without."""
    found = summary([_ep(1, 1, -7, True), _ep(1, 2, -1, True), _ep(1, 4, None), _ep(1, 3, 6)], (), NOW)
    assert found is not None
    assert (found["here"], found["total"], found["partial"], found["missing_count"]) == (2, 4, True, 0)
    assert [(e["episode"], e["at"]) for e in found["coming"]] == [
        (3, (NOW + timedelta(days=6)).isoformat()),
        (4, None),
    ]


def test_a_season_not_started_does_not_make_it_partial() -> None:
    found = summary([_ep(1, 1, -400, True), _ep(2, 1, 90), _ep(2, 2, None)], (), NOW)
    assert found is not None and found["partial"] is False
    assert [e["season"] for e in found["coming"]] == [2, 2]


def test_missing_seasons_and_the_library_own_episodes() -> None:
    """The library may hold what the manager never downloaded; the specials do not count."""
    known = [_ep(0, 1, -300), _ep(1, 1, -300), _ep(1, 2, -290), _ep(2, 1, -100)]
    found = summary(known, {(1, 1), (1, 2), (0, 1)}, NOW, ended=True)
    assert found is not None and found["partial"] is True
    assert (found["here"], found["total"], found["missing_count"]) == (2, 3, 1)
    assert [(e["season"], e["episode"]) for e in found["missing"]] == [(2, 1)]
    whole = summary(known, {(1, 1), (1, 2), (2, 1)}, NOW, ended=True)
    assert whole is not None and whole["partial"] is False and whole["missing"] == []


def test_one_season_alone() -> None:
    known = [_ep(1, 1, -300, True), _ep(2, 1, -100)]
    first, second = summary(known, (), NOW, season=1), summary(known, (), NOW, season=2)
    assert first is not None and first["partial"] is False and first["total"] == 1
    # nothing of it here: missing, not « partially » available
    assert second is not None and second["partial"] is False and second["missing_count"] == 1


def test_another_numbering_compares_counts_only() -> None:
    """An anime the library holds as one long season: no episode is called missing by its number."""
    known = [_ep(1, n, -300, True) for n in (1, 2)] + [_ep(2, n, -100) for n in (1, 2)]
    whole = summary(known, {(1, n) for n in (1, 2, 3, 4)}, NOW)
    assert whole is not None and (whole["here"], whole["partial"], whole["missing"]) == (4, False, [])
    short = summary(known, {(1, n) for n in (1, 2, 3)}, NOW)
    assert short is not None and (short["here"], short["missing_count"], short["partial"]) == (3, 1, True)
    assert short["missing"] == []


def test_nothing_known_and_undated_episodes_of_a_series_that_ended() -> None:
    assert summary([], {(1, 1)}, NOW) is None
    assert summary([_ep(0, 1, -3, True)], (), NOW) is None  # specials alone
    ended = summary([_ep(1, 1, -300, True), _ep(1, 2, None)], (), NOW, ended=True)
    assert ended is not None and ended["partial"] is False and ended["coming"] == []


def test_a_very_long_series_is_counted_whole_and_listed_in_part() -> None:
    known = [_ep(1, 1, -900, True)] + [_ep(1, n, -800) for n in range(2, LISTED + 52)]
    found = summary(known, (), NOW)
    assert found is not None and found["missing_count"] == LISTED + 50 and len(found["missing"]) == LISTED
