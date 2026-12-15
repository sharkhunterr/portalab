"""#129 — where a gain comes from: asking for a title is a request of its own, never a play."""

from portalab.modules.gamification.progression.sources import action_of, boosts


def test_each_action_has_its_source() -> None:
    assert action_of("media.request_created") == "requests"
    assert action_of("media.request_available") == "requests"
    assert action_of("media.played") == "media"
    # #393: a review given is not a play, whatever was reviewed
    assert action_of("media.reviewed") == action_of("media.reviewed", "movie") == "reviews"
    # issue 412: a season finished is the series' gain, a game played its length the game's
    assert action_of("media.season_finished") == "episode"
    assert action_of("media.game_length_reached") == "game"
    assert action_of("marketplace.purchased") == "shop"
    assert action_of("ticket.created") == "support"
    # issue 265: the games page's games, the day's title, the week's challenges, the boards
    assert action_of("games.played") == action_of("games.board_ranked") == "minigames"
    assert action_of("user.signed_in") == "visits"
    assert action_of("dashboard.layout_changed") == "activity"
    assert action_of(None) == "activity"


def test_each_boost_on_its_own_a_campaigns_bonuses_together() -> None:
    """A Christmas film on a streak, a boost bought: each bonus apart (« x 2 boost x 3 Noël x 1,5 série »),
    the rule's own multiplier and a neutral one left out."""
    applied = [
        {"source_ref": "rule", "factor": 1.0},
        {"source_ref": "boost:abc", "factor": 2.0},
        {"source_ref": "campaign:christmas:8:festive_xp", "factor": 1.5},
        {"source_ref": "campaign:christmas:8:xmas", "factor": 2.0},
        {"source_ref": "pace", "factor": 1.0},
        {"source_ref": "streak:2d", "factor": 1.5},
    ]
    assert boosts({"applied": applied}) == [
        ("boost", 2.0, None),
        ("campaigns", 3.0, "christmas"),
        ("streak", 1.5, None),
    ]
    assert boosts({}) == []
