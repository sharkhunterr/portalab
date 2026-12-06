"""Issue 548 — the shop a page at a time (the phone app): filtered by kinds, search and rarity, the « only »
flags and the showcase's picks, sorted, sliced — the whole catalogue never sent; and how many products of each
kind (and collection) are on offer, for the departments' counts."""

import pytest
from httpx import AsyncClient
from sqlalchemy import text

from tests.integration.identity.helpers import login
from tests.integration.marketplace.conftest import MkHarness, published

pytestmark = pytest.mark.integration


async def _shop(mk: MkHarness) -> None:
    await published(mk, "owl", "badge", price_coins=10)
    await published(mk, "fox", "badge", price_coins=40)
    await published(mk, "bat", "badge", price_coins=25)
    await published(mk, "free_widget", "widget", price_coins=None)
    await published(mk, "boost_pack", "quota", price_coins=15)
    async with mk.database.unit_of_work() as uow:
        await uow.session.execute(
            text("UPDATE marketplace.products SET repeatable = true WHERE key = 'boost_pack'")
        )
        await uow.session.execute(
            text("UPDATE marketplace.products SET rarity = 'legendary', featured = true WHERE key = 'fox'")
        )
    await mk.coins("ursula", 100)
    await mk.module.purchases.acquire(mk.p("ursula"), "owl", "k-owl")


async def test_a_page_filtered_sorted_and_sliced(mk: MkHarness, client: AsyncClient) -> None:
    await _shop(mk)
    await login(client, "ursula")
    page = await client.get(
        "/api/v1/marketplace/products/page", params={"types": "badge", "sort": "priceDesc", "limit": 2}
    )
    assert page.status_code == 200, page.text
    body = page.json()
    assert body["total"] == 3 and [p["key"] for p in body["items"]] == ["fox", "bat"]
    rest = (
        await client.get(
            "/api/v1/marketplace/products/page",
            params={"types": "badge", "sort": "priceDesc", "limit": 2, "offset": 2},
        )
    ).json()
    assert [p["key"] for p in rest["items"]] == ["owl"]
    # what I do not own yet, within my 30 coins
    mine = await client.get(
        "/api/v1/marketplace/products/page",
        params={"only": "afford,unowned", "coins": 30, "sort": "priceAsc"},
    )
    assert [p["key"] for p in mine.json()["items"]] == ["boost_pack", "bat"]
    # a kind within (or without) a collection: the showcase's shelves
    themed = await client.get("/api/v1/marketplace/products/page", params={"types": "badge@nope,widget!nope"})
    assert {p["key"] for p in themed.json()["items"]} == {"free_widget"}
    legendary = await client.get("/api/v1/marketplace/products/page", params={"rarity": "legendary"})
    assert [p["key"] for p in legendary.json()["items"]] == ["fox"]
    assert [
        p["key"]
        for p in (await client.get("/api/v1/marketplace/products/page", params={"pick": "featured"})).json()[
            "items"
        ]
    ] == ["fox"]
    free = await client.get("/api/v1/marketplace/products/page", params={"pick": "free"})
    assert [p["key"] for p in free.json()["items"]] == ["free_widget"]
    some = await client.get("/api/v1/marketplace/products/page", params={"keys": "owl,bat,nope"})
    assert {p["key"] for p in some.json()["items"]} == {"owl", "bat"}  # a pack's contents, no catalogue
    assert (await client.get("/api/v1/marketplace/products/page", params={"limit": 500})).status_code == 422
    assert (await client.get("/api/v1/marketplace/products/page", params={"sort": "evil"})).status_code == 422


async def test_a_purchase_shows_at_once(mk: MkHarness, client: AsyncClient) -> None:
    """The offer kept a few seconds for the front's pages is asked again after a purchase."""
    await _shop(mk)
    await login(client, "ursula")
    params = {"types": "badge", "only": "unowned"}
    before = (await client.get("/api/v1/marketplace/products/page", params=params)).json()
    assert {p["key"] for p in before["items"]} == {"fox", "bat"}
    bought = await client.post(
        "/api/v1/marketplace/products/bat/acquire", headers={"Idempotency-Key": "k-bat"}
    )
    assert bought.status_code == 201, bought.text
    after = (await client.get("/api/v1/marketplace/products/page", params=params)).json()
    assert {p["key"] for p in after["items"]} == {"fox"}


async def test_how_many_of_each_kind(mk: MkHarness, client: AsyncClient) -> None:
    await _shop(mk)
    await login(client, "ursula")
    counts = await client.get("/api/v1/marketplace/products/counts")
    assert counts.status_code == 200, counts.text
    told = {(c["type"], c["category"]): c["count"] for c in counts.json()}
    assert told[("badge", None)] == 3 and told[("widget", None)] == 1 and told[("quota", None)] == 1
    # the product sheet's address still answers a product
    assert (await client.get("/api/v1/marketplace/products/owl")).status_code == 200
