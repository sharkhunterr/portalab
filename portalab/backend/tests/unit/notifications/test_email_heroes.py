"""Issue 538 — the top of a level-up and of a purchase e-mail: the level reached over the previous one, the
progress, how long it took against the level before, what it gave and unlocked; the product as a card and
its price with the reduction. Escaped; nothing for other moments."""

from datetime import UTC, datetime, timedelta
from typing import Any

from portalab.modules.gamification.progression.level_up import reached_at
from portalab.modules.notifications.fanout.heroes import duration, hero

TEXTS = {
    "gamification:notify.level_up.hero.label": "Level",
    "gamification:notify.level_up.hero.progress": "{to_next} XP to level {next_level}",
    "gamification:notify.level_up.hero.total": "{total_xp} XP in all",
    "gamification:notify.level_up.took": "Reached in",
    "gamification:notify.level_up.before": "Level {level} took",
    "gamification:notify.level_up.faster": "{duration} faster",
    "gamification:notify.level_up.slower": "{duration} longer",
    "gamification:notify.level_up.same": "Same pace",
    "gamification:notify.level_up.unlocked": "Unlocked",
    "gamification:notify.level_up.unlocked.shop": "New in the shop",
    "gamification:value.coins": "Coins",
    "marketplace:rarity.epic": "Epic",
    "marketplace:type.theme": "Interface",
    "marketplace:notify.purchase.hero.paid": "Paid",
    "marketplace:notify.purchase.hero.price": "{price} Coins",
    "marketplace:notify.purchase.hero.discount": "-{discount} % · {campaign}",
    "marketplace:notify.purchase.hero.saved": "{saved} Coins saved",
    "notifications:email.duration.days": "{days} d {hours} h",
    "notifications:email.duration.hours": "{hours} h {minutes} min",
    "notifications:email.duration.minutes": "{minutes} min",
}


def words(key: str, params: dict[str, Any]) -> str | None:
    text = TEXTS.get(key)
    return text.format(**params) if text is not None else None


def number(value: int) -> str:
    return f"{value:,}"


def test_when_each_level_was_reached() -> None:
    start = datetime(2026, 12, 1, tzinfo=UTC)
    moves = [(start + timedelta(days=i), 100) for i in range(10)]
    reached = reached_at(moves, {1: 0, 2: 250, 3: 600})
    assert reached == {1: start, 2: start + timedelta(days=2), 3: start + timedelta(days=5)}


def test_durations_in_words() -> None:
    assert duration(8 * 60, words) == "8 min"
    assert duration(3 * 3600 + 12 * 60, words) == "3 h 12 min"
    assert duration(6 * 86400 + 4 * 3600, words) == "6 d 4 h"


def test_a_level_up_top_says_the_moment() -> None:
    html = hero(
        "gamification:notify.level_up",
        {
            "level": 10,
            "previous_level": 9,
            "total_xp": 6519,
            "to_next": 1424,
            "next_level": 11,
            "progress": 0.4,
            "took_s": 6 * 86400,
            "previous_took_s": 8 * 86400,
            "coins": 150,
            "unlocks": [{"names": {"en": "Aurora <frame>", "fr": "Cadre aurore"}, "rarity": "epic"}],
        },
        words,
        number,
        "en",
    )
    assert ">9<" in html and ">10<" in html  # the level left, the level reached
    assert "1,424 XP to level 11" in html and "6,519 XP in all" in html
    assert "Reached in" in html and "6 d 0 h" in html and "Level 9 took" in html
    assert "2 d 0 h faster" in html
    assert "+150 Coins" in html
    assert "New in the shop" in html and "Aurora &lt;frame&gt;" in html  # escaped, in the reader's language


def test_a_slower_level_says_so() -> None:
    html = hero(
        "gamification:notify.level_up",
        {"level": 4, "took_s": 3 * 86400, "previous_took_s": 2 * 86400},
        words,
        number,
        "en",
    )
    assert "24 h 0 min longer" in html  # under two days: in hours


def test_a_purchase_top_shows_the_product_and_its_reduction() -> None:
    html = hero(
        "marketplace:notify.purchase",
        {
            "product": "Night sky",
            "price": 540,
            "full_price": 600,
            "rarity": "epic",
            "kind": "theme",
            "discount": 10,
            "campaign": {"en": "Christmas", "fr": "Noël"},
        },
        words,
        number,
        "fr",
    )
    assert "Night sky" in html and "Epic" in html and "Interface" in html
    assert "540 Coins" in html and "line-through" in html and "600 Coins" in html
    assert "-10 % · Noël" in html and "60 Coins saved" in html


def test_a_purchase_at_full_price_shows_no_reduction() -> None:
    html = hero(
        "marketplace:notify.purchase",
        {"product": "Owl", "price": 45, "full_price": 0, "rarity": "common", "kind": "badge"},
        words,
        number,
        "en",
    )
    assert "45 Coins" in html and "line-through" not in html and "saved" not in html


def test_other_moments_keep_their_usual_body() -> None:
    assert hero("support:notify.ticket", {"level": 3}, words, number, "en") == ""
    assert hero("gamification:notify.level_up", {"level": "x"}, words, number, "en") == ""


async def test_the_icons_travel_in_the_email() -> None:
    """Issue 538: the e-mails' icons are Portalab's own pictures, embedded — never emoji; only the known
    icons are answered, never a path out of them."""
    from portalab.modules.notifications.channels.icons import EmailIcons
    from portalab.modules.notifications.channels.inline import embed

    html = hero(
        "marketplace:notify.purchase",
        {"product": "Owl", "price": 36, "full_price": 45, "rarity": "rare", "kind": "badge", "discount": 20},
        words,
        number,
        "en",
    )
    assert "kind-badge.png" in html and "check.png" in html
    assert not any(ord(c) > 0x2FFF and ord(c) not in (0x202F,) for c in html)  # no emoji
    icons = EmailIcons()
    assert (await icons.image("gift.png", None) or b"").startswith(b"\x89PNG")
    assert await icons.image("../../layout.py", None) is None
    assert await icons.image("nothing-here.png", None) is None
    body, inline = await embed(html, "https://portal.example", [icons], None)
    assert inline and "cid:" in body and "/email-icons/" not in body
