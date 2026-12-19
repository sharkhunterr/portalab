"""#655 — the administrator chooses how « Auto » moves: careful (default), quality, or their own values."""

from dataclasses import replace

from portalab.modules.media.player.service import AUTO_PROFILES, AutoTuning, auto_tuning
from portalab.modules.media.settings import MediaConfig


def test_careful_is_the_default() -> None:
    assert MediaConfig().player_auto_profile == "careful"
    assert auto_tuning(MediaConfig()) == AUTO_PROFILES["careful"]


def test_quality_raises_sooner_and_holds_less() -> None:
    careful, quality = AUTO_PROFILES["careful"], AUTO_PROFILES["quality"]
    assert quality.raise_margin > careful.raise_margin
    assert quality.lower_margin > careful.lower_margin
    assert quality.hold_s < careful.hold_s
    assert quality.mobile_start_kbps > careful.mobile_start_kbps
    assert auto_tuning(replace(MediaConfig(), player_auto_profile="quality")) == quality


def test_custom_uses_the_administrator_values_and_profiles_ignore_them() -> None:
    config = replace(
        MediaConfig(),
        player_auto_profile="custom",
        player_auto_raise_margin=75,
        player_auto_lower_margin=90,
        player_auto_hold_seconds=30,
        player_auto_mobile_start_kbps=6000,
    )
    expected = AutoTuning(raise_margin=75, lower_margin=90, hold_s=30, mobile_start_kbps=6000)
    assert auto_tuning(config) == expected
    assert auto_tuning(replace(config, player_auto_profile="careful")) == AUTO_PROFILES["careful"]
