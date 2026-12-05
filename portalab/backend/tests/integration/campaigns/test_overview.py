"""Issue 529 — the campaigns overview: every published campaign, running first (soonest to end), then those
to come (soonest to start), then those over (latest first) — each with its dates and what it multiplies."""

from datetime import datetime

import pytest
from httpx import AsyncClient

from tests.integration.campaigns.conftest import HALLOWEEN, CampHarness, later, paris
from tests.integration.identity.helpers import login

pytestmark = pytest.mark.integration


def _once(name: str, start: str, end: str) -> dict[str, object]:
    return {
        **HALLOWEEN,
        "names": {"en": name},
        "description": f"{name} pitch",
        "schedule": {"start_at": start, "end_at": end},
    }


async def test_every_campaign_with_its_status(cm: CampHarness, client: AsyncClient) -> None:
    await cm.create()  # Halloween: Oct 20 → Nov 1, yearly
    await cm.create("harvest", _once("Harvest", "2026-10-05T00:00:00", "2026-10-10T00:00:00"))
    await cm.create("spring", _once("Spring", "2027-03-20T00:00:00", "2027-04-01T00:00:00"))
    await cm.create("winter", _once("Winter", "2026-12-01T00:00:00", "2026-12-26T00:00:00"))
    await cm.at(later(paris(10, 6, 0), minutes=1))  # Harvest runs
    await cm.at(later(paris(10, 21, 0), minutes=1))
    await login(client, "ursula")
    listed = (await client.get("/api/v1/campaigns")).json()
    assert [(c["key"], c["status"]) for c in listed] == [
        ("halloween", "live"),
        ("winter", "upcoming"),
        ("spring", "upcoming"),
        ("harvest", "ended"),
    ]
    halloween, winter, _, harvest = listed
    assert datetime.fromisoformat(halloween["ends_at"]) == paris(11, 1, 0)
    assert datetime.fromisoformat(winter["starts_at"]) == paris(12, 1, 0)
    assert datetime.fromisoformat(harvest["ends_at"]) == paris(10, 10, 0)
    # what each multiplies, once per value and factor (Halloween doubles XP twice, Coins by 1.5)
    assert halloween["boosts"] == [{"value": "xp", "factor": 2.0}, {"value": "coins", "factor": 1.5}]
    assert harvest["description"] == "Harvest pitch" and harvest["names"] == {"en": "Harvest"}

    # Halloween over: it comes back next year — to come again, not over
    await cm.at(later(paris(11, 2, 0), minutes=1))
    await login(client, "ursula")
    statuses = {c["key"]: c["status"] for c in (await client.get("/api/v1/campaigns")).json()}
    assert statuses == {
        "halloween": "upcoming",
        "winter": "upcoming",
        "spring": "upcoming",
        "harvest": "ended",
    }


async def test_drafts_and_archived_stay_out(cm: CampHarness, client: AsyncClient) -> None:
    gone = await cm.create("harvest", _once("Harvest", "2026-10-05T00:00:00", "2026-10-10T00:00:00"))
    await cm.at(later(paris(10, 6, 0), minutes=1))
    await cm.at(later(paris(10, 11, 0), minutes=1))
    await cm.campaigns.definitions.archive(cm.p("boss"), gone)
    await login(client, "ursula")
    assert (await client.get("/api/v1/campaigns")).json() == []
