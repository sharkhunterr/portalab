"""Economy settings (T002), declared to Administration."""

from dataclasses import dataclass, field
from typing import Any

from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:gamification"

# issue 225: Coins won or lost, some XP, a discovery booster (« labels »: a product's name, per language)
DEFAULT_SEGMENTS: list[dict[str, Any]] = [
    {"key": "coins_20", "kind": "coins", "amount": 20, "weight": 20},
    {"key": "coins_5", "kind": "coins", "amount": 5, "weight": 14},
    {"key": "coins_50", "kind": "coins", "amount": 50, "weight": 13},
    {"key": "xp_100", "kind": "xp", "amount": 100, "weight": 10},
    {"key": "coins_10", "kind": "coins", "amount": 10, "weight": 20},
    {"key": "xp_25", "kind": "xp", "amount": 25, "weight": 8},
    {
        "key": "booster",
        "kind": "product",
        "product": "booster_discovery",
        "labels": {"fr": "Booster Découverte", "en": "Discovery booster"},
        "weight": 6,
    },
    {"key": "jackpot", "kind": "coins", "amount": 150, "weight": 4},
    {"key": "nothing", "kind": "nothing", "weight": 5},
]


# issue 524: the Advent calendar's gifts — drawn again each year from this pool (by weight)
DEFAULT_ADVENT_POOL: list[dict[str, Any]] = [
    {"key": "coins_25", "kind": "coins", "amount": 25, "weight": 6},
    {"key": "coins_50", "kind": "coins", "amount": 50, "weight": 6},
    {"key": "coins_75", "kind": "coins", "amount": 75, "weight": 4},
    {"key": "coins_100", "kind": "coins", "amount": 100, "weight": 3},
    {"key": "coins_150", "kind": "coins", "amount": 150, "weight": 1},
    {"key": "xp_50", "kind": "xp", "amount": 50, "weight": 5},
    {"key": "xp_100", "kind": "xp", "amount": 100, "weight": 4},
    {"key": "xp_200", "kind": "xp", "amount": 200, "weight": 2},
    # Mediacards boosters (Coins instead for a member who does not collect the cards)
    {"key": "cards_1", "kind": "cards", "amount": 1, "weight": 6, "fallback": 60},
    {"key": "cards_2", "kind": "cards", "amount": 2, "weight": 3, "fallback": 120},
    {
        "key": "booster",
        "kind": "product",
        "product": "booster_discovery",
        "labels": {"fr": "Booster Découverte", "en": "Discovery booster"},
        "weight": 4,
        "fallback": 80,
    },
]
# and the days set by hand: the 24th's big gift
DEFAULT_ADVENT_FIXED: dict[str, dict[str, Any]] = {
    "12": {"key": "cards_mid", "kind": "cards", "amount": 3, "fallback": 180},
    "24": {
        "key": "christmas_booster",
        "kind": "product",
        "product": "booster_christmas",
        "labels": {"fr": "Booster de Noël", "en": "Christmas booster"},
        "fallback": 300,
    },
}


# and the doors' little words — Portalab's own until the administrator writes theirs (or switches them off)
DEFAULT_ADVENT_MESSAGES: list[dict[str, str]] = [
    {
        "fr": "Le premier sapin décoré dans une maison remonterait au XVIe siècle, en Alsace.",
        "en": "The first decorated Christmas tree in a home is said to date from 16th-century Alsace.",
    },
    {
        "fr": "« Maman, j'ai raté l'avion » a été tourné en grande partie dans un lycée désaffecté.",
        "en": "Much of « Home Alone » was shot in an empty high school.",
    },
    {
        "fr": "Pourquoi le Père Noël est-il si doué en musique ? Il a le sens du rythme… des rennes.",
        "en": "Why does Santa love music? Because he always gets into the sleigh-ride rhythm.",
    },
    {
        "fr": "« La vie est belle » (1946), un échec à sa sortie, est devenu le film de Noël par excellence.",
        "en": "« It's a Wonderful Life » (1946) flopped on release before becoming the Christmas classic.",
    },
    {
        "fr": "Rudolph, le renne au nez rouge, est né en 1939 dans le livret d'un grand magasin.",
        "en": "Rudolph the red-nosed reindeer was born in 1939, in a department store's colouring book.",
    },
    {
        "fr": "Que dit un bonhomme de neige à un autre ? « Ça sent la carotte ! »",
        "en": "What did one snowman say to the other? « Smells like carrots around here! »",
    },
    {
        "fr": "« Love Actually » entremêle dix histoires d'amour pendant les cinq semaines avant Noël.",
        "en": "« Love Actually » weaves ten love stories through the five weeks before Christmas.",
    },
    {
        "fr": "La bûche de Noël rappelle la grosse bûche qui brûlait toute la nuit du réveillon.",
        "en": "The Yule log cake recalls the big log that used to burn all through Christmas Eve.",
    },
    {
        "fr": "« L'Étrange Noël de monsieur Jack » a demandé trois ans d'animation image par image.",
        "en": "« The Nightmare Before Christmas » took three years of stop-motion animation.",
    },
    {
        "fr": "En Islande, treize lutins farceurs descendent des montagnes, un par nuit, avant Noël.",
        "en": "In Iceland, thirteen prankster Yule Lads come down from the mountains, one a night.",
    },
    {
        "fr": "« Piège de cristal » se passe la veille de Noël : film de Noël ou pas ? Le débat continue.",
        "en": "« Die Hard » takes place on Christmas Eve: a Christmas film or not? The debate goes on.",
    },
    {
        "fr": "Le chant « Douce nuit » a été traduit dans plus de 300 langues.",
        "en": "« Silent Night » has been translated into more than 300 languages.",
    },
    {
        "fr": "Quel est le comble pour un lutin ? Avoir une petite mine en plein atelier.",
        "en": "What do elves learn at school? The elf-abet.",
    },
    {
        "fr": "Les papillotes lyonnaises cachent une blague ou une citation dans leur papier.",
        "en": "Christmas crackers were invented in London in the 1840s by a sweet maker.",
    },
    {
        "fr": "« Le Grinch » de Jim Carrey : quatre heures de maquillage chaque matin de tournage.",
        "en": "Jim Carrey's « Grinch » took four hours of make-up every shooting day.",
    },
    {
        "fr": "Au Japon, un repas de poulet frit est devenu une tradition de Noël depuis les années 1970.",
        "en": "In Japan, a fried-chicken dinner has been a Christmas tradition since the 1970s.",
    },
    {
        "fr": "« Un conte de Noël » de Dickens a été écrit en six semaines, en 1843.",
        "en": "Dickens wrote « A Christmas Carol » in six weeks, in 1843.",
    },
    {
        "fr": "Pourquoi les rennes ont-ils des bois ? Parce que le Père Noël n'a pas trouvé de guidon.",
        "en": "Why does Santa's sleigh need reindeer? Because the sleigh has no horse-power of its own.",
    },
    {
        "fr": "La tradition des calendriers de l'Avent est née en Allemagne au XIXe siècle.",
        "en": "Advent calendars were born in 19th-century Germany.",
    },
    {
        "fr": "« Elfe » : Will Ferrell a vraiment mangé tous ces bonbons au tournage… et l'a regretté.",
        "en": "« Elf »: Will Ferrell really ate all that candy on set — and regretted it.",
    },
    {
        "fr": "Le houx et le gui étaient déjà suspendus en hiver bien avant que Noël existe.",
        "en": "Holly and mistletoe were hung in winter long before Christmas existed.",
    },
    {
        "fr": "« Le Pôle Express » a été l'un des premiers films entièrement en capture de mouvement.",
        "en": "« The Polar Express » was one of the first films made entirely with motion capture.",
    },
    {
        "fr": "Les treize desserts de Provence représentent le Christ et les douze apôtres.",
        "en": "Provence's thirteen desserts stand for Christ and the twelve apostles.",
    },
    {
        "fr": "Ce soir, c'est le réveillon : bonnes fêtes à toute la maison !",
        "en": "Tonight is Christmas Eve: happy holidays to the whole household!",
    },
    {
        "fr": "Joyeux Noël ! Un bon film, un plaid, et le tour est joué.",
        "en": "Merry Christmas! A good film, a blanket, and you're all set.",
    },
]


@dataclass(frozen=True, slots=True)
class EconomyConfig:
    max_total_boost: float = 5.0
    manual_grant_confirm_threshold: int = 1000
    anomaly_max_grants_per_hour: int = 60
    anomaly_max_coins_per_day: int = 1000
    anomaly_escalate_to_incident: bool = False
    timezone: str = "UTC"
    leaderboard_metrics: list[str] = field(
        default_factory=lambda: ["xp", "level", "contribution", "achievements"]
    )
    leaderboard_refresh_minutes: int = 15
    leaderboard_include_coins: bool = False
    withheld_retention_days: int = 90
    level_curve_active: int = 0  # 0: the latest published curve
    contribution_amount: int = 10
    # issue 443: the administration's charts show a household profile's figures on its master's row
    # (« group »), or each profile on its own row — the household's economy is its master's choice
    household_grouped: bool = True
    # 027: play streaks — consecutive days with one of these events multiply their rewards
    streak: dict[str, Any] = field(
        default_factory=lambda: {
            "enabled": False,
            "event_types": ["media.playback_finished"],
            "values": ["xp"],
            "tiers": [{"days": 2, "multiplier": 1.5}, {"days": 5, "multiplier": 2.0}],
        }
    )
    # 027: what reaching a level gives — Coins, Contribution, a shop product offered — per tier
    level_rewards: list[dict[str, Any]] = field(default_factory=list)
    # issue 226: the rewards that follow the streak, the campaigns, the boosts and the pace like an action's
    reward_bonuses: list[str] = field(
        default_factory=lambda: [
            "daily",
            "quest",
            "challenge",
            "discovery",
            "achievement",
            "level_reward",
            "contribution",
            "automation",
        ]
    )
    # 027: the overall pace — one factor on every rule's gains, set from the progression curve
    pace: dict[str, Any] = field(default_factory=lambda: {"factor": 1.0, "values": ["xp"]})
    # issue 225: the daily wheel — one spin a day (economy time zone), its segments drawn by their weight
    wheel: dict[str, Any] = field(
        default_factory=lambda: {"enabled": True, "segments": [dict(s) for s in DEFAULT_SEGMENTS]}
    )
    # issue 524: the Advent calendar — a door a day from the 1st of December, gifts drawn again each year
    advent: dict[str, Any] = field(
        default_factory=lambda: {
            "enabled": True,
            "days": 24,
            "catch_up": True,
            "campaign": "christmas",
            "seed": 0,
            "pool": [dict(g) for g in DEFAULT_ADVENT_POOL],
            "fixed": {day: dict(g) for day, g in DEFAULT_ADVENT_FIXED.items()},
            "messages_enabled": True,
            "messages": [dict(m) for m in DEFAULT_ADVENT_MESSAGES],
        }
    )


SETTINGS: dict[str, str] = {
    "max_total_boost": "economy.maxTotalBoost",
    "manual_grant_confirm_threshold": "economy.manualGrantConfirmThreshold",
    "anomaly_max_grants_per_hour": "economy.anomaly.maxGrantsPerHour",
    "anomaly_max_coins_per_day": "economy.anomaly.maxCoinsPerDay",
    "anomaly_escalate_to_incident": "economy.anomaly.escalateToIncident",
    "timezone": "economy.timezone",
    "leaderboard_metrics": "economy.leaderboards.metrics",
    "leaderboard_refresh_minutes": "economy.leaderboards.refreshMinutes",
    "leaderboard_include_coins": "economy.leaderboards.includeCoins",
    "withheld_retention_days": "economy.withheldRetentionDays",
    "level_curve_active": "economy.levelCurve.active",
    "contribution_amount": "economy.contribution.amount",
    "household_grouped": "economy.household.grouped",
    "streak": "economy.streak",
    "level_rewards": "economy.levelRewards",
    "reward_bonuses": "economy.rewardBonuses",
    "pace": "economy.pace",
    "wheel": "economy.wheel",
    "advent": "economy.advent",
}
_DESCRIPTIONS = {
    "max_total_boost": "Maximum combined multiplier (rule x campaign modifiers).",
    "manual_grant_confirm_threshold": "Manual grants at or above this amount need a confirmation.",
    "anomaly_max_grants_per_hour": "Grants per user per hour above which rewards are withheld for review.",
    "anomaly_max_coins_per_day": "Coins per user per day above which rewards are withheld for review.",
    "anomaly_escalate_to_incident": "Also open an incident when an economy anomaly is flagged.",
    "timezone": "Time zone of economy periods (days, weeks).",
    "leaderboard_metrics": "Leaderboard metrics offered.",
    "leaderboard_refresh_minutes": "Minutes between leaderboard snapshots.",
    "leaderboard_include_coins": "Offer a Coins leaderboard.",
    "withheld_retention_days": "Days withheld rewards are kept after review.",
    "level_curve_active": "Level curve version in force (0: the latest).",
    "contribution_amount": "Contribution granted for a recognised contribution (e.g. a converted report).",
    "household_grouped": "Administration charts: household profiles grouped on their master's row (off: each "
    "profile on its own row).",
    "streak": "Play streaks: {enabled, event_types, values, tiers: [{days, multiplier}]}.",
    "level_rewards": "Level rewards: [{level, coins, contribution, product, label}].",
    "reward_bonuses": "Rewards that follow the streak, campaigns, boosts and pace like an action's gains: "
    "daily, quest, challenge, discovery, achievement, level_reward, contribution, automation.",
    "pace": "Overall pace: {factor, values} — multiplies every rule's gains of these values.",
    "wheel": "Daily wheel: {enabled, segments: [{key, kind: coins|xp|product|nothing, amount, product, "
    "labels, weight}]} — one spin a day; it never takes anything (a segment of lost Coins is left out).",
    "advent": "Advent calendar: {enabled, days: 24|25, catch_up, campaign, seed, pool: [{key, kind: "
    "coins|xp|product|cards, amount, product, genre, labels, weight, fallback}], fixed: {day: gift}, "
    "messages_enabled, messages: [{fr, en}]} — a door a day in December, the same calendar for everyone, "
    "drawn again each year (change seed to redraw).",
}


def declare_economy_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {d.key for d in catalog.all()}
    defaults = EconomyConfig()
    schemas: dict[str, Any] = {
        "leaderboard_metrics": list[str],
        "streak": dict[str, Any],
        "level_rewards": list[dict[str, Any]],
        "reward_bonuses": list[str],
        "pace": dict[str, Any],
        "wheel": dict[str, Any],
        "advent": dict[str, Any],
    }
    for name, key in SETTINGS.items():
        if key not in known:
            default = getattr(defaults, name)
            declare(
                scope="global",
                key=key,
                schema=schemas.get(name, type(default)),
                default=default,
                owner=OWNER,
                description=_DESCRIPTIONS[name],
            )


declare_economy_settings()


def with_its_key(item: Any, index: int) -> Any:
    """Issue 670: a segment or a gift saved with « *** » for its key (the settings' page masked it, the games'
    page saved it back): the draw left it out, without a word. It gets a key of its own again."""
    if isinstance(item, dict) and item.get("key") == "***":
        return {**item, "key": f"part-{index}"}
    return item
