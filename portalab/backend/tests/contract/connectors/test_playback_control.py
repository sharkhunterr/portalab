"""Issue 671 — a play stopped on its media server: Plex by its session's id (refused without a Plex Pass),
Jellyfin with a message first."""

import json
from typing import Any

import httpx
import pytest

from portalab.capabilities.media import PLAYBACK_CONTROL
from portalab.capabilities.results import ProviderAuthError, ProviderNotFound
from portalab.connectors.jellyfin import JellyfinConnector
from portalab.connectors.plex import PlexConnector
from tests.contract.connectors.builtin_fixtures import handle_for

SESSIONS = {"MediaContainer": {"Metadata": [{"sessionKey": "7", "Session": {"id": "abc"}}]}}


async def test_plex_ends_the_session() -> None:
    seen: list[httpx.Request] = []
    routes = {"/status/sessions": SESSIONS, "/status/sessions/terminate": {}}
    control = PlexConnector().provider(PLAYBACK_CONTROL, handle_for("plex", routes=routes, seen=seen))
    assert await control.stop("7", "Maintenance") is True
    assert dict(seen[-1].url.params) == {"sessionId": "abc", "reason": "Maintenance"}
    with pytest.raises(ProviderNotFound):
        await control.stop("9", "")


async def test_plex_without_its_pass_refuses(monkeypatch: pytest.MonkeyPatch) -> None:
    connector = PlexConnector()
    control = connector.provider(PLAYBACK_CONTROL, handle_for("plex", routes={"/status/sessions": SESSIONS}))
    asked = connector.request

    async def request(service: Any, method: str, path: str, **more: Any) -> Any:
        if path.endswith("/terminate"):
            raise ProviderAuthError("the service rejected the credentials")
        return await asked(service, method, path, **more)

    monkeypatch.setattr(connector, "request", request)
    assert await control.stop("7", "") is False


async def test_jellyfin_tells_then_stops() -> None:
    seen: list[httpx.Request] = []
    routes = {"/Sessions/s1/Message": {}, "/Sessions/s1/Playing/Stop": {}}
    control = JellyfinConnector().provider(PLAYBACK_CONTROL, handle_for("jellyfin", routes=routes, seen=seen))
    assert await control.stop("s1", "Maintenance") is True
    assert [(r.method, r.url.path) for r in seen] == [
        ("POST", "/Sessions/s1/Message"),
        ("POST", "/Sessions/s1/Playing/Stop"),
    ]
    assert json.loads(seen[0].content)["Text"] == "Maintenance"
