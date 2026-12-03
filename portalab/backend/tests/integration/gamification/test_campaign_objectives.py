"""Issue 523 — a campaign's own objectives say which campaign they belong to: on the member's quests, and in
the journals under their own name and a « campaign objectives » source (even once the campaign ended)."""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import pytest
from httpx import AsyncClient

from portalab.capabilities.economy import DEFINITION_SOURCES, ExternalDefinition
from tests.integration.gamification.conftest import GamHarness
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration

NAMES = {"fr": "Noël", "en": "Christmas"}
VISIT = {
    "kind": "daily",
    "label": "Calendrier de l'Avent",
    "period": "day",
    "steps": [{"kind": "event_count", "event_type": "media.played", "count": 1}],
    "rewards": [{"value": "coins", "amount": 15}],
}


@dataclass
class Christmas:
    active: bool = True

    async def achievements(self, at: datetime) -> list[ExternalDefinition]:
        return []

    async def quests(self, at: datetime) -> list[ExternalDefinition]:
        if not self.active:
            return []
        return [
            ExternalDefinition(
                "christmas.daily_visit", 5, VISIT, at - timedelta(days=1), None, "campaign:christmas:5", NAMES
            )
        ]

    async def quest_names(self) -> dict[str, dict[str, Any]]:
        return {
            "christmas.daily_visit": {
                "label": VISIT["label"],
                "translations": {},
                "campaign": {"key": "christmas", "names": NAMES},
            }
        }


async def test_a_campaign_objective_says_its_campaign(gm: GamHarness, client: AsyncClient) -> None:
    christmas = Christmas()
    gm.module.capabilities.provide(DEFINITION_SOURCES, christmas, instance_ref="xmas", owner="module:test")
    user = gm.people["ursula"]
    mine = await gm.module.quests.mine(user)
    assert [(q["key"], q["campaign"]) for q in mine] == [
        ("christmas.daily_visit", {"key": "christmas", "names": NAMES})
    ]
    await gm.emit(user)
    await login(client, "ursula")
    quests = (await client.get("/api/v1/me/quests")).json()
    assert quests[0]["campaign"]["key"] == "christmas" and quests[0]["completed_at"]
    from portalab.modules.community.quests.view import FIELDS

    assert "campaign" in FIELDS  # the community's view passes it on
    christmas.active = False  # ended: the journal still names it after its campaign
    ops = (await client.get("/api/v1/me/progression/operations")).json()["items"]
    gain = next(o for o in ops if o["value"] == "coins")
    assert (gain["source"], gain["label"]) == ("campaign_quests", "Calendrier de l'Avent")
    assert gain["campaign"] == {"key": "christmas", "names": NAMES}
    sources = (await client.get("/api/v1/me/progression/sources", params={"value": "coins"})).json()
    assert [s["source"] for s in sources["sources"]] == ["campaign_quests"]


async def test_portalabs_own_quests_say_none(gm: GamHarness) -> None:
    from tests.integration.gamification.conftest import SYSTEM

    await gm.module.quests.save(SYSTEM, "own", VISIT)
    gm.clock.advance(timedelta(minutes=1))
    mine = await gm.module.quests.mine(gm.people["ursula"])
    assert [(q["key"], q["campaign"]) for q in mine] == [("own", None)]
