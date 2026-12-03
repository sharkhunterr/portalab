"""Issue 525 — the shop says a theme is free for a limited time while a running campaign lends it (not to its
owners), and says nothing once the campaign ended."""

from datetime import UTC, datetime
from uuid import UUID

import pytest
from httpx import AsyncClient

from portalab.capabilities.campaigns import LENDS, LentTheme
from tests.integration.identity.helpers import login
from tests.integration.marketplace.conftest import MkHarness, published

pytestmark = pytest.mark.integration

UNTIL = datetime(2027, 1, 2, 22, 59, tzinfo=UTC)


class Christmas:
    running = True

    async def lent_themes(self, user: UUID, at: datetime | None = None) -> list[LentTheme]:
        names = {"fr": "Noël", "en": "Christmas"}
        lends = [
            LentTheme("christmas", "christmas", names, UNTIL),
            LentTheme("noel-rue", "christmas", names, UNTIL, "ambient"),
        ]
        return lends if self.running else []


async def test_the_shop_says_a_lent_theme_is_free_for_now(mk: MkHarness, client: AsyncClient) -> None:
    campaign = Christmas()
    mk.module.capabilities.provide(LENDS, campaign, instance_ref="lends", owner="module:test")
    await published(mk, "theme_christmas", "theme", price_coins=10, payload={"theme": "christmas"})
    await login(client, "ursula")
    shown = (await client.get("/api/v1/marketplace/products/theme_christmas")).json()
    assert shown["lent"] == {
        "campaign": "christmas",
        "name": "Christmas",
        "names": {"fr": "Noël", "en": "Christmas"},
        "until": "2027-01-02T22:59:00Z",
    }
    await published(mk, "ambient_noel_rue", "ambient", price_coins=10, payload={"ambient": "noel-rue"})
    ambient = (await client.get("/api/v1/marketplace/products/ambient_noel_rue")).json()
    assert ambient["lent"]["campaign"] == "christmas"
    listed = next(
        p for p in (await client.get("/api/v1/marketplace/products")).json() if p["key"] == "theme_christmas"
    )
    assert listed["lent"]["campaign"] == "christmas"
    await mk.coins("ursula", 50)
    await mk.module.purchases.acquire(mk.p("ursula"), "theme_christmas", "buy-xmas")
    assert (await client.get("/api/v1/marketplace/products/theme_christmas")).json()["lent"] is None  # owned
    campaign.running = False
    await login(client, "vera")
    assert (await client.get("/api/v1/marketplace/products/theme_christmas")).json()["lent"] is None
