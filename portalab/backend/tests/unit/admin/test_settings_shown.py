"""Issue 670 — what an administrator reads of the settings: a number, a switch or an identifier is never
masked because its name holds « password », « token » or « key »; the secrets still are."""

from portalab.modules.administration.config.service import shown
from portalab.modules.gamification.advent.service import parse_fixed, parse_gifts
from portalab.modules.gamification.settings import DEFAULT_ADVENT_POOL
from portalab.modules.gamification.wheel.service import parse_segments


def test_what_is_not_a_secret_is_read_whole() -> None:
    assert shown(False, "identity.passwordReset.enabled") is False
    assert shown(50_000, "ai.dailyTokenBudgetPerUser") == 50_000
    lengths = {"min_length": 12, "max_length": 256}
    assert shown(lengths, "identity.passwordPolicy") == lengths
    wheel = {"segments": [{"key": "coins_20", "amount": 20}]}
    assert shown(wheel, "economy.wheel") == wheel
    assert shown([{"widget_key": "gamification.progress"}], "dashboard.starterLayout") == [
        {"widget_key": "gamification.progress"}
    ]


def test_secrets_stay_masked() -> None:
    assert shown("s3cr3t-value", "plugin_x.apiToken") == "***"
    assert shown(["s3cr3t-value"], "plugin_x.tokens") == ["***"]
    server = {"name": "notes", "headers": {"Authorization": "Bearer abcdefgh"}, "api_key": "k-123456"}
    assert shown(server, "ai.mcp.servers") == {
        "name": "notes",
        "headers": {"Authorization": "***"},
        "api_key": "***",
    }
    assert "hunter2" not in shown("https://me:hunter2@feeds.example/rss", "news.address")


def test_a_wheel_saved_with_masked_keys_is_drawn_again() -> None:
    masked = [{"key": "***", "kind": "coins", "amount": n, "weight": 1} for n in (5, 10, 15)]
    assert [s.amount for s in parse_segments(masked)] == [5, 10, 15]
    assert len({s.key for s in parse_segments(masked)}) == 3
    assert [g.amount for g in parse_gifts(masked, DEFAULT_ADVENT_POOL)] == [5, 10, 15]
    assert parse_fixed({"24": masked[0]})[24].amount == 5
