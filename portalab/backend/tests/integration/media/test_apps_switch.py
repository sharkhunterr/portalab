"""Issue 548 — the Media Center's apps (the phone app /app, the TV app /tv) are a beta the administrator
opens: closed by default, open as soon as the setting says so (no restart), and only asked by members who may
watch."""

import httpx
from fastapi import FastAPI

from portalab.core.authz_port import Principal
from portalab.modules.administration.config.service import Change
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


async def test_closed_by_default_then_open_at_once(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    assert (await client.get("/api/v1/media/apps")).status_code == 401
    await users(app, media, "lea")
    await login(client, "lea")
    assert (await client.get("/api/v1/media/apps")).json() == {"enabled": False, "trailers": False}

    # the administrator's switch counts at once — the module's cached configuration is not refreshed here
    await media.ev.full.administration.config.apply(
        [Change("media.apps.enabled", True)], Principal(channel="system"), admin_change=True
    )
    assert media.module.config.apps_enabled is False
    assert (await client.get("/api/v1/media/apps")).json() == {"enabled": True, "trailers": False}

    await media.configure("media.apps.enabled", False)
    assert (await client.get("/api/v1/media/apps")).json() == {"enabled": False, "trailers": False}


async def test_background_trailers_are_the_administrators_choice(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """Issue 667: off by default (no browser reaches YouTube by itself), on at once when chosen."""
    await users(app, media, "lea")
    await login(client, "lea")
    assert (await client.get("/api/v1/media/apps")).json()["trailers"] is False
    await media.ev.full.administration.config.apply(
        [Change("media.apps.backgroundTrailers", True)], Principal(channel="system"), admin_change=True
    )
    assert (await client.get("/api/v1/media/apps")).json()["trailers"] is True
