"""Issue 682 — what the portal finds unusual by itself, and where a member stands among the others."""

from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from portalab.modules.media.connections.rules import Seen, crowds, distance_km, journeys
from portalab.modules.media.insights.storage import split, standing

T = datetime(2026, 11, 10, 20, tzinfo=UTC)
PARIS, MADRID, VERSAILLES = ("Paris", 48.9, 2.4), ("Madrid", 40.4, -3.7), ("Versailles", 48.8, 2.1)


def seen(
    start: float, minutes: float = 30, device: str = "tv", where: tuple[str, float, float] | None = None
) -> Seen:
    begin = T + timedelta(minutes=start)
    city, lat, lon = where or (None, None, None)
    return Seen(uuid4(), begin, begin + timedelta(minutes=minutes), device, "Dark", city, lat, lon)


def test_a_journey_no_one_makes() -> None:
    assert round(distance_km(seen(0, where=PARIS), seen(0, where=MADRID)) or 0) == 1060
    assert distance_km(seen(0), seen(0, where=PARIS)) is None
    [found] = journeys([seen(70, where=MADRID), seen(0, where=PARIS)])
    assert (found.first.city, found.then.city, found.minutes) == ("Paris", "Madrid", 40)
    [both] = journeys([seen(0, where=PARIS), seen(10, where=MADRID)])
    assert both.minutes == 0
    assert journeys([seen(0, where=PARIS), seen(300, where=MADRID)]) == []  # a flight
    assert journeys([seen(0, where=PARIS), seen(1, where=VERSAILLES)]) == []  # the provider's own city
    assert journeys([seen(0, where=PARIS), seen(1)]) == []


def test_too_many_screens_at_once() -> None:
    plays = [seen(0, device="tv"), seen(5, device="phone"), seen(10, device="tablet"), seen(12, device="pc")]
    [(play, count)] = crowds(plays)  # told once an evening
    assert (play.device, count) == ("tablet", 3)
    assert crowds([seen(0, device="tv"), seen(5, device="tv"), seen(10, device="tv")]) == []
    following = [seen(0, 30, "a"), seen(29.5, 30, "b"), seen(59, 30, "c")]
    assert crowds(following) == []


def test_a_rank_among_the_others() -> None:
    assert standing(10, [5, 0]) is None  # two people: the other one's figure would be told
    assert standing(10, [5, 20, 0]) == {"mine": 10, "median": 10, "best": 20, "rank": 2, "members": 3}
    none = standing(0, [1, 2, 3])
    assert none is not None and none["rank"] is None and none["members"] == 3
    me, son, other = UUID(int=1), UUID(int=2), UUID(int=3)
    assert split({me: 1, son: 2, other: 3}, frozenset({me, son})) == ([1, 2], [3])
