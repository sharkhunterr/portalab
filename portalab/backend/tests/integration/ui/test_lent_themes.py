"""Issue 525 — a running campaign lends its members a theme sold in the shop: chosen free while it runs (said
with the campaign and until when), locked again once it ends unless owned."""

from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest

from portalab.capabilities.campaigns import LENDS, LentTheme
from portalab.capabilities.themes import ENTITLEMENTS
from tests.ui_fixtures import UiHarness

pytestmark = pytest.mark.integration

UNTIL = datetime(2027, 1, 2, 22, 59, tzinfo=UTC)


class Shop:
    def __init__(self) -> None:
        self.owners: dict[UUID, set[str]] = {}

    async def sold(self) -> frozenset[str]:
        return frozenset({"christmas"})

    async def owned(self, user_id: UUID) -> frozenset[str]:
        return frozenset(self.owners.get(user_id, set()))


class Christmas:
    def __init__(self) -> None:
        self.running = True

    async def lent_themes(self, user: UUID, at: datetime | None = None) -> list[LentTheme]:
        names = {"fr": "Noël", "en": "Christmas"}
        return [LentTheme("christmas", "christmas", names, UNTIL)] if self.running else []


async def test_a_campaign_lends_a_sold_theme_while_it_runs(ui: UiHarness) -> None:
    caps = ui.full.identity.capabilities
    shop, campaign = Shop(), Christmas()
    caps.provide(ENTITLEMENTS, shop, instance_ref="shop", owner="module:test")
    caps.provide(LENDS, campaign, instance_ref="lends", owner="module:test")
    themes = ui.module.themes
    member, buyer = uuid4(), uuid4()
    catalog = await themes.catalog(member)
    lent = next(t for t in catalog["themes"] if t["key"] == "christmas")
    assert lent["lent"] == {
        "campaign": "christmas",
        "names": {"fr": "Noël", "en": "Christmas"},
        "until": UNTIL.isoformat(),
    }
    assert "christmas" not in {t["key"] for t in catalog["locked"]}
    assert await themes.choice_errors("christmas", str(member)) == []
    shop.owners[buyer] = {"christmas"}  # owned: nothing lent to say
    assert "lent" not in next(t for t in (await themes.catalog(buyer))["themes"] if t["key"] == "christmas")
    campaign.running = False  # the campaign ended: taken back, unless owned
    catalog = await themes.catalog(member)
    assert "christmas" in {t["key"] for t in catalog["locked"]}
    assert await themes.choice_errors("christmas", str(member)) != []
    assert "christmas" in {t["key"] for t in (await themes.catalog(buyer))["themes"]}


class Cosmetics:
    """The shop's ambiences: one sold (« noel-boules »), owned by nobody."""

    async def sold(self, kind: str, field: str) -> frozenset[str]:
        return frozenset({"noel-boules"}) if kind == "ambient" else frozenset()

    async def owned(self, user_id: UUID, kind: str, field: str) -> frozenset[str]:
        return frozenset()

    async def equipped(self, user_id: UUID) -> dict[str, object]:
        return {}


class AmbientLends:
    running = True

    async def lent_themes(self, user: UUID, at: datetime | None = None) -> list[LentTheme]:
        lend = LentTheme("noel-boules", "christmas", {"fr": "Noël"}, UNTIL, "ambient")
        return [lend] if self.running else []


async def test_a_campaign_lends_an_animated_background(ui: UiHarness) -> None:
    from portalab.capabilities.themes import COSMETICS

    caps = ui.full.identity.capabilities
    lends = AmbientLends()
    caps.provide(COSMETICS, Cosmetics(), instance_ref="shop", owner="module:test")
    caps.provide(LENDS, lends, instance_ref="lends", owner="module:test")
    looks, member = ui.module.looks, uuid4()
    assert "noel-boules" not in await looks.locked("ui.ambient", member)
    assert (await looks.lent("ui.ambient", member))["noel-boules"]["campaign"] == "christmas"
    assert await looks.lent("ui.palette", member) == {}  # only animated backgrounds are lent this way
    assert "noel-boules" not in {t["key"] for t in (await ui.module.themes.catalog(member))["themes"]}
    lends.running = False
    assert "noel-boules" in await looks.locked("ui.ambient", member)
