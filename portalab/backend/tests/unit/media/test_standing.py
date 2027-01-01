"""Issue 682 — where a member stands among the others."""

from uuid import UUID

from portalab.modules.media.insights.storage import split, standing


def test_a_rank_among_the_others() -> None:
    assert standing(10, [5, 0]) is None  # two people: the other one's figure would be told
    assert standing(10, [5, 20, 0]) == {"mine": 10, "median": 10, "best": 20, "rank": 2, "members": 3}
    none = standing(0, [1, 2, 3])
    assert none is not None and none["rank"] is None and none["members"] == 3
    me, son, other = UUID(int=1), UUID(int=2), UUID(int=3)
    assert split({me: 1, son: 2, other: 3}, frozenset({me, son})) == ([1, 2], [3])
