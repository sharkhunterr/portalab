"""What the member came for: the kinds of works their unticked interests leave out of their lists."""

from portalab.modules.media.interests import ignored_kinds


def test_nothing_chosen_leaves_nothing_out() -> None:
    assert ignored_kinds([]) == frozenset()
    assert ignored_kinds(["unknown"]) == frozenset()  # a word the question does not ask is no choice


def test_the_unticked_families_are_left_out() -> None:
    left = ignored_kinds(["movies"])
    assert {"series", "season", "episode", "book", "audiobook", "game"} <= left
    assert "movie" not in left
    assert "album" not in left and "track" not in left  # music is never asked about, never left out


def test_one_reading_interest_keeps_every_reading_kind() -> None:
    left = ignored_kinds(["comics", "retro_games"])
    assert not {"book", "comic", "manga", "magazine", "game"} & left
    assert {"movie", "series", "audiobook"} <= left
