"""027 (#31) — the widgets' other looks: ``style`` is a setting whose default is the original look
(« classic », free); every look sold in the shop is one its widget accepts, and every look a widget offers
is on sale."""

from portalab.capabilities.dashboard import WidgetDefinition, with_styles
from portalab.modules.community.integrations import ACTIVITY_WIDGET
from portalab.modules.dashboard.widgets.builtin import CLOCK, COUNTDOWN, SERVICES_SUMMARY
from portalab.modules.gamification.integrations import DAILY_WIDGET, PROGRESS_WIDGET
from portalab.modules.media.providers.insight_widgets import (
    POSTER_WALL,
    RECENT_RELEASES,
    RECENTLY_ADDED,
    RECENTLY_REQUESTED,
    STATS,
)
from portalab.modules.media.providers.widgets import CONTINUE
from portalab.modules.news.integrations import LATEST
from tests.catalog_fixtures import full_catalog
from tests.unit.dashboard.fakes import definition

STYLED: tuple[WidgetDefinition, ...] = (
    ACTIVITY_WIDGET,
    CLOCK,
    COUNTDOWN,
    SERVICES_SUMMARY,
    DAILY_WIDGET,
    PROGRESS_WIDGET,
    POSTER_WALL,
    RECENT_RELEASES,
    RECENTLY_ADDED,
    RECENTLY_REQUESTED,
    STATS,
    CONTINUE,
    LATEST,
)


def _styles(widget: WidgetDefinition) -> list[str]:
    return list(widget.config_schema["properties"]["style"]["enum"])


def test_a_style_setting_defaults_to_the_original_look() -> None:
    styled = with_styles(definition("t.w"), "neon", "paper")
    assert _styles(styled) == ["classic", "neon", "paper"]
    assert styled.config_defaults["style"] == "classic"
    assert definition("t.w").config_defaults.get("style") is None  # the original definition is untouched


def test_every_look_on_sale_is_one_its_widget_offers_and_back() -> None:
    offered = {(w.key, style) for w in STYLED for style in _styles(w) if style != "classic"}
    on_sale = set()
    for product in full_catalog():
        if product["type"] == "widget_option" and ":style=" in product["payload"]["option"]:
            key, style = product["payload"]["option"].split(":style=")
            on_sale.add((key, style))
    assert on_sale == offered
    assert all(w.config_defaults["style"] == "classic" for w in STYLED)


def test_every_look_comes_in_a_pack_with_the_widget_it_needs() -> None:
    """027 (#30): each look is also sold in packs (a theme pack takes its universe's), and a pack never holds
    a look for a sold widget without that widget."""
    from portalab.app.demo_shop import LOOK_NEEDS

    catalog = full_catalog()  # 028: the packs' bundles too
    looks = {
        p["key"] for p in catalog if p["type"] == "widget_option" and ":style=" in p["payload"]["option"]
    }
    packs = [p for p in catalog if p["type"] == "bundle"]
    in_packs = {key for pack in packs for key in pack["payload"]["products"]}
    assert looks <= in_packs
    for pack in packs:
        contents = set(pack["payload"]["products"])
        for look, widget in LOOK_NEEDS.items():
            if look in contents:
                assert widget in contents, (pack["key"], look)


def test_every_setting_on_sale_is_one_its_widget_offers() -> None:
    """Issue 469: every widget option sold (a chart, a period, the whole server's view, a series… not only the
    looks) names a widget, one of its settings and one of that setting's values — a renamed setting or value
    would sell an option that changes nothing."""
    from portalab.modules.dashboard.widgets.hosts import CHART
    from portalab.modules.media.providers.insight_widgets import SERVER_PLAYING  # issue 547: who watches

    widgets = {w.key: w for w in (*STYLED, CHART, SERVER_PLAYING)}
    wrong = []
    for product in full_catalog():
        option = (product.get("payload") or {}).get("option") if product["type"] == "widget_option" else None
        key, _, setting = (option or "").partition(":")
        field, _, value = setting.partition("=")
        if not option or field == "_options":
            continue  # a pack's add-on: its element names the widget it is made for
        widget = widgets.get(key)
        schema = (widget.config_schema.get("properties") or {}).get(field) if widget else None
        if schema is None or value not in [str(v) for v in schema.get("enum", [])]:
            wrong.append(f"{product['key']}: {option}")
    assert wrong == []
