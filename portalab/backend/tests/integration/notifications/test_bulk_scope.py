"""The panel's « select all » of a tab: one bulk action reaches every notification of the tab — not only the
page loaded — as the list reads the tab (all, unread, alerts, archived), never past ``before`` (the listing's
``as_of``, so what arrives meanwhile is left alone), and never another member's notifications."""

from datetime import timedelta

import httpx
import pytest
from fastapi import FastAPI

from portalab.capabilities.notifications import declare_category
from portalab.core.time import FixedClock
from tests.integration.identity.helpers import create_user, login, module_of
from tests.integration.notifications.conftest import NotifyHarness
from tests.integration.notifications.test_center import request

pytestmark = pytest.mark.integration

LIST = "/api/v1/me/notifications"
BULK = "/api/v1/me/notifications/bulk"


async def test_a_bulk_action_on_a_whole_tab(
    app: FastAPI, client: httpx.AsyncClient, notify: NotifyHarness, clock: FixedClock
) -> None:
    declare_category(
        "media.new",
        "module:media",
        "media:category",
        default_channels=("portal",),
        registry=notify.categories,
    )
    alex = await create_user(module_of(app), "alex")
    sam = await create_user(module_of(app), "sam")
    for n in range(33):  # more than a page (30)
        await notify.module.send(request(alex, f"a{n}"))
    for n in range(2):
        await notify.module.send(request(alex, f"alert{n}", kind="alert", priority="critical"))
    for n in range(3):
        await notify.module.send(request(sam, f"s{n}"))
    await login(client, "alex")

    page = (await client.get(LIST)).json()
    assert len(page["items"]) == 30 and page["next_cursor"]
    assert page["total"] == 35 and page["unread"] == 35
    as_of = page["as_of"]
    assert (await client.get(LIST, params={"kind": "alert"})).json()["total"] == 2
    first = page["items"][-1]["id"]
    await client.post(f"{LIST}/{first}/read")
    assert (await client.get(LIST, params={"unread": True})).json()["total"] == 34

    # a notification arriving after the listing is not swept by an action up to its moment
    clock.advance(timedelta(minutes=1))
    await notify.module.send(request(alex, "late"))
    done = await client.post(BULK, json={"all": True, "filter": "unread", "before": as_of, "action": "read"})
    assert done.json() == {"done": 34}
    assert (await client.get(f"{LIST}/unread-count")).json() == {"unread": 1}

    # alerts only; then back from the archive, the whole archive
    assert (await client.post(BULK, json={"all": True, "filter": "alerts", "action": "archive"})).json() == {
        "done": 2
    }
    archived = (await client.get(LIST, params={"archived": True})).json()
    assert archived["total"] == 2 and all(i["archived"] for i in archived["items"])
    assert (
        await client.post(BULK, json={"all": True, "filter": "archived", "action": "unarchive"})
    ).json() == {"done": 2}

    # every notification of « All » up to the listing, then the whole archive deleted
    done = await client.post(BULK, json={"all": True, "filter": "all", "before": as_of, "action": "archive"})
    assert done.json() == {"done": 35}
    left = (await client.get(LIST)).json()
    assert left["total"] == 1 and left["unread"] == 1  # the late one
    assert (await client.post(BULK, json={"all": True, "filter": "archived", "action": "delete"})).json() == {
        "done": 35
    }
    assert (await client.get(LIST, params={"archived": True})).json()["total"] == 0
    assert (await client.post(BULK, json={"all": True, "action": "delete"})).json() == {"done": 1}
    assert (await client.get(LIST)).json()["total"] == 0

    # another member's notifications were never touched
    await login(client, "sam")
    theirs = (await client.get(LIST)).json()
    assert theirs["total"] == 3 and theirs["unread"] == 3


@pytest.mark.parametrize(
    "body",
    [
        {"action": "read"},  # neither ids nor all
        {"all": True, "ids": ["01900000-0000-7000-8000-000000000000"], "action": "read"},  # both
        {"all": False, "action": "delete"},
        {"all": True, "filter": "everything", "action": "read"},
        {"all": True, "before": "2026-10-03T10:00:00", "action": "read"},  # no time zone
        {"all": True, "user_id": "01900000-0000-7000-8000-000000000000", "action": "delete"},
    ],
)
async def test_a_whole_tab_request_is_validated(
    app: FastAPI, client: httpx.AsyncClient, notify: NotifyHarness, body: dict[str, object]
) -> None:
    await create_user(module_of(app), "alex")
    await login(client, "alex")
    assert (await client.post(BULK, json=body)).status_code == 422
