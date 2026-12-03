"""Issue 523 — a campaign's objectives on its page (texts, rewards, period, keyed as Gamification knows them)
and named after their campaign in the journals — also once the campaign ended."""

import pytest
from httpx import AsyncClient

from tests.integration.campaigns.conftest import HALLOWEEN, CampHarness, later, paris
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration

WITH_QUEST = {
    **HALLOWEEN,
    "quests": [
        {
            "key": "spooky_night",
            "definition": {
                "kind": "daily",
                "label": "Nuit d'épouvante",
                "description": "Un film d'horreur ce soir.",
                "icon": "ghost",
                "period": "day",
                "steps": [{"kind": "event_count", "event_type": "media.played", "count": 1}],
                "rewards": [{"value": "coins", "amount": 15}, {"value": "xp", "amount": 10}],
                "unlocks": [
                    {"kind": "booster", "label": "Booster d'Halloween", "product": "booster_halloween"}
                ],
                "translations": {"en": {"label": "Spooky night", "description": "A horror film tonight."}},
            },
        }
    ],
}


async def test_the_campaign_page_lists_its_objectives(cm: CampHarness, client: AsyncClient) -> None:
    await cm.create(definition=WITH_QUEST)
    await cm.at(later(paris(10, 20, 0), minutes=1))
    await login(client, "ursula")
    page = (await client.get("/api/v1/campaigns/halloween")).json()
    assert page["quests"] == [
        {
            "key": "spooky_night",
            "label": "Nuit d'épouvante",
            "id": "halloween.spooky_night",
            "kind": "daily",
            "description": "Un film d'horreur ce soir.",
            "icon": "ghost",
            "period": "day",
            "rewards": [{"value": "coins", "amount": 15}, {"value": "xp", "amount": 10}],
            "gifts": ["Booster d'Halloween"],
            "translations": {"en": {"label": "Spooky night", "description": "A horror film tonight."}},
        }
    ]
    names = await cm.campaigns.content.quest_names()
    assert names["halloween.spooky_night"]["campaign"] == {"key": "halloween", "names": HALLOWEEN["names"]}
    active = await cm.campaigns.content.quests(later(paris(10, 20, 0), minutes=2))
    assert [(q.key, dict(q.source_names)) for q in active] == [("halloween.spooky_night", HALLOWEEN["names"])]
    await cm.at(later(paris(11, 2, 0), minutes=1))  # ended: no longer active, still named
    assert await cm.campaigns.content.quests(later(paris(11, 2, 0), minutes=2)) == []
    assert "halloween.spooky_night" in await cm.campaigns.content.quest_names()
