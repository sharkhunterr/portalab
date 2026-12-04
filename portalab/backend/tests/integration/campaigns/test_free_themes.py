"""Issue 525 — a campaign lends interface themes while it runs, to the members it concerns; its page says
so."""

import pytest
from httpx import AsyncClient

from tests.integration.campaigns.conftest import HALLOWEEN, CampHarness, later, paris
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration


async def test_themes_lent_while_it_runs(cm: CampHarness, client: AsyncClient) -> None:
    await cm.create(definition={**HALLOWEEN, "free_themes": ["pumpkin", "pumpkin"], "free_ambients": ["fog"]})
    ursula = cm.people["ursula"]
    assert await cm.campaigns.presentation.lent_themes(ursula, later(paris(10, 19, 0), minutes=1)) == []
    running = later(paris(10, 20, 0), minutes=1)
    await cm.at(running)
    lent = await cm.campaigns.presentation.lent_themes(ursula, running)
    assert [(t.kind, t.theme, t.campaign, t.names["en"]) for t in lent] == [
        ("theme", "pumpkin", "halloween", "Halloween"),
        ("ambient", "fog", "halloween", "Halloween"),
    ]
    assert lent[0].until is not None and lent[0].until > running
    await login(client, "ursula")
    page = (await client.get("/api/v1/campaigns/halloween")).json()
    assert (page["free_themes"], page["free_ambients"]) == (["pumpkin"], ["fog"])
    ended = later(paris(11, 2, 0), minutes=1)
    await cm.at(ended)
    assert await cm.campaigns.presentation.lent_themes(ursula, ended) == []
