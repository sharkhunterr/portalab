"""Issue 538 — the top of an e-mail for the moments worth more than a line: a level reached (from which level,
how far into the next, how long it took against the level before, what it gave and unlocked) and a purchase
(the product as a card, the price with its reduction). In the portal's e-mail look; every text escaped by the
layout; nothing here when a moment has no such top (the e-mail keeps its usual body)."""

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from portalab.capabilities.notifications.layout import (
    AMBER,
    GREEN,
    RARITY_COLORS,
    chips,
    level_badges,
    price_block,
    product_card,
    progress,
    section,
    stat_tiles,
    unlocked_rows,
)
from portalab.modules.notifications.observability import log

Words = Callable[[str, Mapping[str, Any]], str | None]  # « namespace:key », params → text (None: none)
Number = Callable[[int], str]

# a product's kind → its icon (``scripts/render_email_icons.mjs``)
KIND_ICONS = {
    "theme": "kind-theme",
    "palette": "kind-theme",
    "theme_pack": "kind-theme",
    "widget": "kind-widget",
    "widget_option": "kind-widget",
    "widget_style": "kind-widget",
    "badge": "kind-badge",
    "title": "kind-title",
    "level_badge": "kind-level",
    "level_up": "kind-celebration",
    "ambient": "kind-effect",
    "effect": "kind-effect",
    "profile_banner": "kind-picture",
    "profile_backdrop": "kind-picture",
    "profile_background": "kind-picture",
    "login_backdrop": "kind-picture",  # issue 545
    "avatar_frame": "kind-frame",
    "name_style": "kind-name",
    "notification_style": "kind-notification",
    "notification_animation": "kind-notification",
    "booster": "kind-cards",
    "card_booster": "kind-cards",
    "card_face": "kind-cards",
    "card_back": "kind-cards",
    "bundle": "kind-bundle",
    "quota": "kind-quota",
    "xp_boost": "kind-boost",
    "streak_freeze": "kind-freeze",
    "special_request": "kind-request",
    "service_access": "kind-access",
    "access": "kind-access",
}
SAME_PACE = 0.05  # within 5 %: the same pace as the level before


def duration(seconds: int, words: Words) -> str:
    """« 6 d 4 h », « 3 h 12 min », « 8 min » — in the reader's language."""
    minutes = max(1, round(seconds / 60))
    if minutes < 60:
        return words("notifications:email.duration.minutes", {"minutes": minutes}) or f"{minutes} min"
    hours = minutes // 60
    if hours < 48:
        return words("notifications:email.duration.hours", {"hours": hours, "minutes": minutes % 60}) or (
            f"{hours} h"
        )
    return words("notifications:email.duration.days", {"days": hours // 24, "hours": hours % 24}) or (
        f"{hours // 24} d"
    )


def _in_language(names: Any, language: str) -> str:
    if isinstance(names, str):
        return names
    if not isinstance(names, Mapping):
        return ""
    base = language.split("-")[0]
    found = names.get(language) or names.get(base) or names.get("en") or next(iter(names.values()), "")
    return str(found)


def level_up(params: Mapping[str, Any], words: Words, number: Number, language: str) -> str:
    level = params.get("level")
    if not isinstance(level, int):
        return ""
    given = params.get("previous_level")
    before: int = given if isinstance(given, int) else level - 1
    out = [
        level_badges(
            number(before),
            number(level),
            words("gamification:notify.level_up.hero.label", {}) or "Level",
        )
    ]
    share = params.get("progress")
    if isinstance(params.get("to_next"), int):
        shown = {
            "to_next": number(int(params["to_next"])),
            "next_level": number(int(params.get("next_level") or level + 1)),
            "total_xp": number(int(params.get("total_xp") or 0)),
        }
        out.append(
            progress(
                float(share) if isinstance(share, int | float) else None,
                words("gamification:notify.level_up.hero.progress", shown) or "",
                words("gamification:notify.level_up.hero.total", shown) or "",
            )
        )
    took = params.get("took_s")
    if isinstance(took, int) and took > 0:
        mark: str | None = None
        tiles: list[tuple[str, str, str | None, str | None]] = [
            (words("gamification:notify.level_up.took", {}) or "", duration(took, words), None, None)
        ]
        earlier = params.get("previous_took_s")
        if isinstance(earlier, int) and earlier > 0:
            gap = earlier - took
            if abs(gap) <= earlier * SAME_PACE:
                verdict, color, mark = words("gamification:notify.level_up.same", {}), AMBER, "same"
            elif gap > 0:
                verdict = words("gamification:notify.level_up.faster", {"duration": duration(gap, words)})
                color, mark = GREEN, "faster"
            else:
                verdict = words("gamification:notify.level_up.slower", {"duration": duration(-gap, words)})
                color, mark = AMBER, "slower"
            tiles.append(
                (
                    words("gamification:notify.level_up.before", {"level": number(before)}) or "",
                    duration(earlier, words),
                    verdict,
                    color,
                )
            )
        out.append(stat_tiles(tiles, verdict_icon=mark))
    won = [
        f"+{number(int(params[value]))} {words(f'gamification:value.{value}', {}) or value}"
        for value in ("xp", "coins", "contribution")
        if isinstance(params.get(value), int) and params[value] > 0
    ]
    if won:
        out.append(section(words("gamification:notify.level_up.rewards", {}) or "") + chips(won))
    rows = _unlocked(params, words, language)
    if rows:
        out.append(section(words("gamification:notify.level_up.unlocked", {}) or "") + unlocked_rows(rows))
    return "".join(out)


def _unlocked(
    params: Mapping[str, Any], words: Words, language: str
) -> list[tuple[str, str, str, str | None]]:
    rows: list[tuple[str, str, str, str | None]] = []
    gifts = params.get("gifts")
    if isinstance(gifts, str) and gifts.strip():
        kind = words("gamification:notify.level_up.unlocked.gift", {}) or ""
        rows += [("gift", kind, name.strip(), AMBER) for name in gifts.split(",") if name.strip()]
    achievements = params.get("achievements")
    if isinstance(achievements, Sequence) and not isinstance(achievements, str):
        kind = words("gamification:notify.level_up.unlocked.achievement", {}) or ""
        rows += [("trophy", kind, str(name), None) for name in achievements if str(name).strip()]
    unlocks = params.get("unlocks")
    if isinstance(unlocks, Sequence) and not isinstance(unlocks, str):
        kind = words("gamification:notify.level_up.unlocked.shop", {}) or ""
        for item in unlocks:
            if not isinstance(item, Mapping):
                continue
            name = _in_language(item.get("names"), language)
            rarity = str(item.get("rarity") or "common")
            if name:
                rows.append(("shop", kind, name, RARITY_COLORS.get(rarity)))
    return rows[:10]


def purchase(params: Mapping[str, Any], words: Words, number: Number, language: str) -> str:
    name = str(params.get("product") or "").strip()
    if not name:
        return ""
    rarity = str(params.get("rarity") or "common")
    kind = str(params.get("kind") or "")
    out = [
        product_card(
            name,
            KIND_ICONS.get(kind, "kind-other"),
            rarity,
            words(f"marketplace:rarity.{rarity}", {}) or rarity,
            words(f"marketplace:type.{kind}", {}) or kind,
        )
    ]
    price = params.get("price")
    if isinstance(price, int):
        full = params.get("full_price") if isinstance(params.get("full_price"), int) else 0
        discount = params.get("discount")
        campaign = _in_language(params.get("campaign"), language)
        badge = None
        if isinstance(discount, int) and discount > 0:
            badge = words(
                "marketplace:notify.purchase.hero.discount",
                {"discount": discount, "campaign": campaign or "none"},
            )
        out.append(
            price_block(
                words("marketplace:notify.purchase.hero.paid", {}) or "",
                words("marketplace:notify.purchase.hero.price", {"price": number(price)}) or number(price)
                if price > 0
                else words("marketplace:notify.purchase.hero.free", {}) or "0",
                before=words("marketplace:notify.purchase.hero.price", {"price": number(int(full))})
                if full and full > price
                else None,
                badge=badge,
                saved=words("marketplace:notify.purchase.hero.saved", {"saved": number(int(full) - price)})
                if full and full > price
                else None,
            )
        )
    return "".join(out)


HEROES: dict[str, Callable[[Mapping[str, Any], Words, Number, str], str]] = {
    "gamification:notify.level_up": level_up,
    "marketplace:notify.purchase": purchase,
}


def hero(template_key: str, params: Mapping[str, Any], words: Words, number: Number, language: str) -> str:
    """The top of this moment's e-mail — empty when it has none, or when drawing it fails."""
    draw = HEROES.get(template_key)
    if draw is None:
        return ""
    try:
        return draw(params, words, number, language)
    except Exception:
        log.warning("e-mail top not drawn", extra={"fields": {"template": template_key}})
        return ""
