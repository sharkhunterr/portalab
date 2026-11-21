"""Spec 033: the watch party's rules — filters, match rule, draw, order and result."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest

from portalab.core.errors import BadRequest
from portalab.modules.media.watchparty import rules as r

NOW = datetime(2026, 11, 21, 18, 0, tzinfo=UTC)


def title(**kw: object) -> r.Candidate:
    base: dict[str, object] = {"id": uuid4(), "title": "T"}
    base.update(kw)
    return r.Candidate(**base)  # type: ignore[arg-type]


# --- filters ---------------------------------------------------------------------------------------------


def test_no_filter_keeps_everything() -> None:
    assert r.keeps(r.Filters(), title())


def test_filters_parse_fold_and_dump() -> None:
    filters = r.Filters.parse(
        {"genres": ["Comédie", "comedie", "Science-Fiction"], "countries": ["fr", "us"], "year_from": 1990}
    )
    assert filters.genres == ("comedie", "science fiction")
    assert filters.countries == ("FR", "US")
    assert r.Filters.parse(filters.dump()) == filters


@pytest.mark.parametrize(
    "raw",
    [
        {"genres": "drama"},
        {"min_rating": 11},
        {"year_from": 2000, "year_to": 1990},
        {"runtime_min": 120, "runtime_max": 90},
        {"max_age": True},
    ],
)
def test_bad_filters_are_refused(raw: dict[str, object]) -> None:
    with pytest.raises(BadRequest):
        r.Filters.parse(raw)


def test_each_criterion() -> None:
    film = title(
        year=1995,
        genres=r.genre_keys(["Comédie & Drame"]),
        countries=frozenset({"FR"}),
        languages=frozenset({"french"}),
        rating=7.5,
        runtime=95,
        age=12,
    )
    assert r.keeps(r.Filters(genres=("comedie",)), film)
    assert not r.keeps(r.Filters(without_genres=("drame",)), film)
    assert not r.keeps(r.Filters(countries=("US",)), film)
    assert r.keeps(r.Filters(languages=("french",)), film)
    assert r.keeps(r.Filters(year_from=1990, year_to=2000), film)
    assert not r.keeps(r.Filters(year_from=1996), film)
    assert not r.keeps(r.Filters(min_rating=8), film)
    assert r.keeps(r.Filters(runtime_max=100), film)
    assert not r.keeps(r.Filters(runtime_min=100), film)
    assert not r.keeps(r.Filters(max_age=10), film)


def test_unknown_values_fail_only_the_criteria_set() -> None:
    blank = title()
    assert r.keeps(r.Filters(genres=()), blank)
    assert not r.keeps(r.Filters(year_from=1990), blank)
    assert not r.keeps(r.Filters(max_age=18), blank)  # unrated: kept out once an age is asked


# --- creation checks -------------------------------------------------------------------------------------


def test_deck_size_bounds() -> None:
    assert r.check_deck_size(30) == 30
    for bad in (9, 101):
        with pytest.raises(BadRequest):
            r.check_deck_size(bad)


def test_majority_bounds() -> None:
    assert r.check_rule(None, 5) is None
    assert r.check_rule(3, 5) == 3
    assert r.check_rule(5, 5) == 5
    for bad in (2, 6):
        with pytest.raises(BadRequest):
            r.check_rule(bad, 5)
    assert r.check_rule(2, 2) == 2  # never fewer than 2
    with pytest.raises(BadRequest):
        r.check_rule(1, 2)


def test_screening_time() -> None:
    assert r.check_screening(NOW + timedelta(minutes=20), NOW)
    for bad in (NOW + timedelta(minutes=10), NOW + timedelta(days=400)):
        with pytest.raises(BadRequest):
            r.check_screening(bad, NOW)
    with pytest.raises(BadRequest):
        r.check_screening(datetime(2026, 12, 1, 20, 0), NOW)  # noqa: DTZ001 — naive on purpose


# --- matches ---------------------------------------------------------------------------------------------


def test_unanimity_and_majority() -> None:
    assert r.is_match(3, None, 3)
    assert not r.is_match(2, None, 3)
    assert r.is_match(3, 3, 4)
    assert not r.is_match(2, 3, 4)
    assert r.is_match(2, 3, 2)  # a majority above the joined count: everyone
    assert not r.is_match(1, None, 1)  # alone: never a match
    assert r.needed(None, 1) is None


def test_draw_and_order_are_stable() -> None:
    ids = [uuid4() for _ in range(50)]
    party, user = uuid4(), uuid4()
    assert r.draw(ids, 10, str(party)) == r.draw(list(reversed(ids)), 10, str(party))
    assert len(r.draw(ids, 100, "x")) == 50
    mine = r.order_for(ids, party, user)
    assert mine == r.order_for(reversed(ids), party, user)
    assert mine != r.order_for(ids, party, uuid4())


# --- result ----------------------------------------------------------------------------------------------


def tally(name: str, likes: int, rating: float | None = None, matched: bool = False) -> r.Tally:
    return r.Tally(UUID(int=hash(name) & ((1 << 128) - 1)), name, likes, rating, matched)


def test_result_ranks_matches_with_the_one_first() -> None:
    a, b, c = tally("A", 3, 6.0, True), tally("B", 4, 7.0, True), tally("C", 2)
    out = r.result([a, b, c], chosen=a.id, joined=4)
    assert [t.title for t in out.matches] == ["A", "B"]
    assert out.closest == [] and out.chosen == a.id


def test_result_without_match_gives_the_closest() -> None:
    tallies = [tally("A", 1), tally("B", 2, 6.0), tally("C", 2, 8.0), tally("D", 0), tally("E", 1, 9.0)]
    out = r.result(tallies, chosen=None, joined=3)
    assert [t.title for t in out.closest] == ["C", "B", "E"]
    assert out.matches == []


def test_result_when_nobody_joined() -> None:
    assert r.result([tally("A", 1)], chosen=None, joined=1).nobody
    kept = r.result([tally("A", 2, matched=True)], chosen=None, joined=1)  # the other one left since
    assert not kept.nobody and [t.title for t in kept.matches] == ["A"]
