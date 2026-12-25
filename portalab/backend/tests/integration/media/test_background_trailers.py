"""Issue 667 — a title's trailer behind its page in the phone app: the administrator's setting is the default,
each member's own switch wins, both ways, and stays theirs."""

import httpx
from fastapi import FastAPI

from portalab.core.authz_port import Principal
from portalab.modules.administration.config.service import Change
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

KEY = "media.apps.backgroundTrailers"


async def _value(client: httpx.AsyncClient) -> bool:
    preferences = (await client.get("/api/v1/me/preferences")).json()["preferences"]
    return bool(next(p["value"] for p in preferences if p["key"] == KEY))


async def test_the_members_switch_wins_over_the_administrators_default(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    async def default(value: bool) -> None:
        await media.ev.full.administration.config.apply(
            [Change(KEY, value)], Principal(channel="system"), admin_change=True
        )

    await users(app, media, "lea", "tom")
    await login(client, "lea")
    assert await _value(client) is False  # off by default: no browser reaches YouTube by itself

    assert (await client.put("/api/v1/me/preferences", json={KEY: True})).status_code == 200
    assert await _value(client) is True  # on for her, whatever the default
    await default(True)
    assert (await client.put("/api/v1/me/preferences", json={KEY: False})).status_code == 200
    assert await _value(client) is False  # … and off

    await login(client, "tom")
    assert await _value(client) is True  # he chose nothing: the administrator's
