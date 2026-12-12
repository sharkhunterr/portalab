"""Issue 524 — the Advent calendar: a door a day in December (economy time zone), the same calendar for every
member and drawn again each year; what a door holds is said only once it is opened; Coins, XP, a product
offered (or Coins when it cannot be); missed doors caught up when allowed; its own source in the journals."""

from dataclasses import replace
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

import pytest
from httpx import AsyncClient

from portalab.capabilities.i18n import LocaleContext
from portalab.capabilities.marketplace import GIFTS
from portalab.capabilities.media_core import CONTENT_BOOSTERS
from portalab.modules.gamification.advent.service import (
    DEFAULT_MESSAGES,
    AlreadyOpened,
    Missed,
    NotPlaying,
    NotYet,
    parse_fixed,
    parse_gifts,
)
from portalab.modules.gamification.integrations import AdventWidget
from portalab.modules.gamification.settings import DEFAULT_ADVENT_POOL, EconomyConfig
from tests.integration.gamification.conftest import GamHarness
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration

DEC_3 = datetime(2026, 12, 3, 10, 0, tzinfo=UTC)


class Gifts:
    def __init__(self, ok: bool = True) -> None:
        self.ok = ok
        self.given: list[tuple[UUID, str]] = []

    async def gift(self, user: UUID, product_key: str, reason: str, key: str | None = None) -> bool:
        self.given.append((user, product_key))
        return self.ok


def settings(**changes: Any) -> dict[str, Any]:
    return {**EconomyConfig().advent, **changes}


def test_gifts_and_fixed_days_parse_safely() -> None:
    default = parse_gifts(None, DEFAULT_ADVENT_POOL)
    assert {g.kind for g in default} == {"coins", "xp", "product", "cards"}
    assert all(g.amount >= 0 for g in default)
    # a door never takes: nonsense left out, nothing left: the defaults
    assert parse_gifts([{"kind": "coins", "amount": -5}, {"kind": "product"}], DEFAULT_ADVENT_POOL) == default
    fixed = parse_fixed({"24": {"kind": "xp", "amount": 500}, "40": {"kind": "xp", "amount": 1}, "x": {}})
    assert list(fixed) == [24] and fixed[24].amount == 500
    assert len(DEFAULT_MESSAGES) >= 25 and all({"fr", "en"} <= set(m) for m in DEFAULT_MESSAGES)


async def test_the_same_calendar_for_everyone_drawn_again_each_year(gm: GamHarness) -> None:
    advent = gm.module.advent
    this_year = [(d.day, d.gift.key, d.message["en"]) for d in advent.calendar(2026)]
    assert this_year == [(d.day, d.gift.key, d.message["en"]) for d in advent.calendar(2026)]
    assert len(this_year) == 24
    assert this_year != [(d.day, d.gift.key, d.message["en"]) for d in advent.calendar(2027)]
    # the 24th's big gift is fixed by hand; another seed draws another calendar, the fixed day kept
    assert advent.calendar(2026)[23].gift.product == "booster_christmas"
    gm.module.config = replace(gm.module.config, advent=settings(seed=7))
    redrawn = advent.calendar(2026)
    assert [(d.day, d.gift.key) for d in redrawn] != [(day, key) for day, key, _ in this_year]
    assert redrawn[23].gift.product == "booster_christmas"
    assert sorted(advent.order(2026)) == list(range(1, 25))


async def test_a_door_a_day_its_gift_said_once_opened(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    gm.module.config = replace(
        gm.module.config,
        advent=settings(pool=[{"key": "c", "kind": "coins", "amount": 20}], fixed={}),
    )
    gm.clock.set(DEC_3)
    state = await gm.module.advent.state(user)
    assert (state["season"], state["today"], state["opened"]) == ("open", 3, 0)
    statuses = {d["day"]: d["status"] for d in state["doors"]}
    assert (statuses[1], statuses[3], statuses[4], statuses[24]) == ("ready", "today", "locked", "locked")
    assert all("gift" not in d for d in state["doors"])  # nothing said before a door is opened
    opened = await gm.module.advent.open(user, 3)
    door = next(d for d in opened["doors"] if d["day"] == 3)
    assert door["status"] == "opened" and door["gift"]["delta"] == 20 and door["message"]
    assert await gm.balance(user, "coins") == 20
    with pytest.raises(AlreadyOpened):
        await gm.module.advent.open(user, 3)
    with pytest.raises(NotYet):
        await gm.module.advent.open(user, 4)  # tomorrow's door stays shut
    await gm.module.advent.open(user, 1)  # a missed door caught up
    assert await gm.balance(user, "coins") == 40
    # another member opens the same calendar
    other = gm.people["ulrich"]
    await gm.module.advent.open(other, 3)
    assert await gm.balance(other, "coins") == 20


async def test_no_catching_up_when_it_is_not_allowed(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    gm.module.config = replace(gm.module.config, advent=settings(catch_up=False))
    gm.clock.set(DEC_3)
    assert {d["day"]: d["status"] for d in (await gm.module.advent.state(user))["doors"]}[2] == "missed"
    with pytest.raises(Missed):
        await gm.module.advent.open(user, 2)


async def test_the_day_is_the_economys_and_the_season(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    gm.module.config = replace(gm.module.config, timezone="Europe/Paris")
    gm.clock.set(datetime(2026, 11, 30, 23, 30, tzinfo=UTC))  # 00:30 on the 1st in Paris
    state = await gm.module.advent.state(user)
    assert (state["season"], state["today"]) == ("open", 1)
    assert state["next_at"] == "2026-12-02T00:00:00+01:00"
    gm.clock.set(datetime(2026, 11, 25, 12, 0, tzinfo=UTC))
    teased = await gm.module.advent.state(user)
    assert teased["season"] == "before" and teased["next_at"] == "2026-12-01T00:00:00+01:00"
    with pytest.raises(NotYet):
        await gm.module.advent.open(user, 1)
    gm.clock.set(datetime(2026, 12, 26, 12, 0, tzinfo=UTC))
    after = await gm.module.advent.state(user)
    assert after["season"] == "after" and {d["status"] for d in after["doors"]} == {"missed"}
    gm.clock.set(datetime(2026, 7, 1, tzinfo=UTC))
    assert gm.module.advent.season(date(2026, 7, 1))[0] == "off"
    payload = await AdventWidget(gm.module.advent).load(gm.p("ursula"), {}, LocaleContext(language="fr"))
    assert payload.state == "no-data"  # #615: hidden when empty, never « Unavailable »


async def test_a_booster_offered_or_coins_instead(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    gifts = Gifts()
    gm.ev.full.identity.capabilities.provide(GIFTS, gifts, instance_ref="t", owner="test")
    gm.clock.set(datetime(2026, 12, 24, 10, 0, tzinfo=UTC))
    state = await gm.module.advent.open(user, 24, "fr")
    door = next(d for d in state["doors"] if d["day"] == 24)
    assert gifts.given == [(user, "booster_christmas")]
    assert door["gift"]["given"] is True and door["gift"]["label"] == "Booster de Noël"
    gifts.ok = False  # the shop cannot offer it: Coins instead
    state = await gm.module.advent.open(gm.people["ulrich"], 24)
    door = next(d for d in state["doors"] if d["day"] == 24)
    assert door["gift"]["given"] is False and door["gift"]["delta"] == 300
    assert await gm.balance(gm.people["ulrich"], "coins") == 300


async def test_switched_off(gm: GamHarness) -> None:
    gm.module.config = replace(gm.module.config, advent=settings(enabled=False))
    gm.clock.set(DEC_3)
    with pytest.raises(Exception, match="switched off"):
        await gm.module.advent.open(gm.people["ursula"], 3)
    payload = await AdventWidget(gm.module.advent).load(gm.p("ursula"), {}, LocaleContext(language="fr"))
    assert payload.state == "no-data"  # #615: the widget goes away with « hide when empty »


async def test_api_journal_and_preview(gm: GamHarness, client: AsyncClient) -> None:
    gm.module.config = replace(
        gm.module.config, advent=settings(pool=[{"key": "x", "kind": "xp", "amount": 50}], fixed={})
    )
    gm.clock.set(DEC_3)
    await login(client, "ursula")
    shown = (await client.get("/api/v1/me/advent")).json()
    assert shown["today"] == 3 and shown["days"] == 24 and len(shown["order"]) == 24
    opened = await client.post("/api/v1/me/advent/3/open")
    assert opened.status_code == 200, opened.text
    assert next(d for d in opened.json()["doors"] if d["day"] == 3)["gift"]["delta"] == 50
    again = await client.post("/api/v1/me/advent/3/open")
    assert again.status_code == 409 and again.json()["code"] == "gamification.advent_already_opened"
    assert (await client.post("/api/v1/me/advent/9/open")).json()["code"] == "gamification.advent_not_yet"
    assert (await client.post("/api/v1/me/advent/30/open")).status_code == 422
    # its own source in my journal, nothing raw shown
    ops = (await client.get("/api/v1/me/progression/operations")).json()["items"]
    assert [(o["source"], o["delta"], o["reason"]) for o in ops] == [("advent", 50, None)]
    sources = (await client.get("/api/v1/me/progression/sources", params={"value": "xp"})).json()
    assert [s["source"] for s in sources["sources"]] == ["advent"]
    # the preview is the administration's
    body = {"year": 2026, "settings": settings(fixed={"5": {"kind": "coins", "amount": 999}})}
    assert (await client.post("/api/v1/admin/gamification/advent/preview", json=body)).status_code == 403
    await login(client, "boss")
    preview = (await client.post("/api/v1/admin/gamification/advent/preview", json=body)).json()
    fifth = preview["doors"][4]
    assert (fifth["fixed"], fifth["amount"]) == (True, 999)
    assert preview["doors"][2]["opened_by"] == 1


class Cards:
    def __init__(self) -> None:
        self.given: list[tuple[UUID, dict[str, Any], int, str]] = []

    async def give(self, user: UUID, object_id: UUID, count: int, reason: str) -> int:
        return 0

    async def give_among(self, user: UUID, among: dict[str, Any], count: int, reason: str) -> int:
        self.given.append((user, dict(among), count, reason))
        return count


def playing(gm: GamHarness, plays: dict[UUID, str]) -> None:
    async def play(user: UUID) -> str | None:
        return plays.get(user)

    gm.module.advent._play = play  # type: ignore[method-assign]


async def test_mediacards_boosters_and_coins_for_who_does_not_collect(gm: GamHarness) -> None:
    cards = Cards()
    gm.ev.full.identity.capabilities.provide(CONTENT_BOOSTERS, cards, instance_ref="t", owner="test")
    gm.module.config = replace(
        gm.module.config,
        advent=settings(
            pool=[{"key": "c", "kind": "cards", "amount": 2, "fallback": 120, "genre": "comedy"}], fixed={}
        ),
    )
    collector, other = gm.people["ursula"], gm.people["ulrich"]
    playing(gm, {collector: "collector", other: "progression"})
    gm.clock.set(DEC_3)
    state = await gm.module.advent.open(collector, 3)
    door = next(d for d in state["doors"] if d["day"] == 3)
    assert cards.given == [(collector, {"genre": "comedy"}, 2, "advent:2026-03")]
    assert (door["gift"]["kind"], door["gift"]["amount"], door["gift"]["given"]) == ("cards", 2, True)
    assert await gm.balance(collector, "coins") == 0 and state["collects"] is True
    state = await gm.module.advent.open(other, 3)  # no cards for one who does not collect: Coins
    door = next(d for d in state["doors"] if d["day"] == 3)
    assert len(cards.given) == 1 and door["gift"]["given"] is False and door["gift"]["delta"] == 120
    assert await gm.balance(other, "coins") == 120 and state["collects"] is False


async def test_just_the_media_no_calendar(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    playing(gm, {user: "none"})
    gm.clock.set(DEC_3)
    assert (await gm.module.advent.state(user))["playing"] is False
    with pytest.raises(NotPlaying):
        await gm.module.advent.open(user, 3)
    payload = await AdventWidget(gm.module.advent).load(gm.p("ursula"), {}, LocaleContext(language="fr"))
    assert payload.state == "no-data"  # #615: hidden when empty, never « Unavailable »


async def test_the_words_are_the_administrators(gm: GamHarness) -> None:
    user = gm.people["ursula"]
    gm.clock.set(DEC_3)
    words = [{"fr": "Mot maison", "en": "Home word"}]
    gm.module.config = replace(gm.module.config, advent=settings(messages=words))
    assert {d.message["fr"] for d in gm.module.advent.calendar(2026) if d.message} == {"Mot maison"}
    gm.module.config = replace(gm.module.config, advent=settings(messages=words, messages_enabled=False))
    assert all(d.message is None for d in gm.module.advent.calendar(2026))
    state = await gm.module.advent.open(user, 3)
    assert next(d for d in state["doors"] if d["day"] == 3)["message"] is None
    gm.module.config = replace(gm.module.config, advent=settings(messages=[]))
    assert all(d.message is None for d in gm.module.advent.calendar(2026))


async def test_portalabs_own_words_for_the_administration(gm: GamHarness, client: AsyncClient) -> None:
    await login(client, "ursula")
    assert (await client.get("/api/v1/admin/gamification/advent/anecdotes")).status_code == 403
    await login(client, "boss")
    words = (await client.get("/api/v1/admin/gamification/advent/anecdotes")).json()
    assert len(words) >= 25 and all({"fr", "en"} <= set(w) for w in words)
