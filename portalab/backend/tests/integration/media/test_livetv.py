"""Issue 553 — live TV in the portal: closed until the administrator opens it; then the channels with what
they show (ended airings left out), a channel started as the server's own account under a player's ticket
only its member may use, relayed, kept alive and stopped by the player's routes; a busy tuner said as such;
the guide's pictures served as images only."""

from collections.abc import Sequence
from datetime import datetime, timedelta

import httpx
import pytest
from fastapi import FastAPI

from portalab.capabilities.isolation import IsolationPolicy, ProviderGuard
from portalab.capabilities.media import (
    LIVE_TV,
    STREAMING,
    LiveAiring,
    LiveChannel,
    LiveTunerBusy,
    LiveTvProvider,
    StreamOptions,
    StreamStart,
)
from portalab.capabilities.media.testkit import FakeStreaming
from portalab.capabilities.results import ProviderNotFound
from portalab.modules.connectors.breaker.breaker import CircuitBreaker
from portalab.modules.connectors.services.providers import guarded_provider
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

pytestmark = pytest.mark.integration


class FakeLiveTv:
    def __init__(self) -> None:
        self.busy = False
        self.started: list[tuple[str, str]] = []

    def tuner(self) -> "FakeLiveTv":
        return self

    async def channels(self) -> Sequence[LiveChannel]:
        return [LiveChannel("C1", "1", "Kids TV"), LiveChannel("C6", "6", "RetroToon", logo="a" * 24)]

    async def airings(self, start: datetime, end: datetime) -> Sequence[LiveAiring]:
        now = start  # the portal's « now » (its clock)
        return [
            LiveAiring("C6", "Over", now - timedelta(hours=2), now - timedelta(hours=1)),
            LiveAiring(
                "C6", "Tintin", now + timedelta(minutes=20), now + timedelta(minutes=42), kind="episode"
            ),
            LiveAiring(
                "C6", "Spirit", now - timedelta(minutes=10), now + timedelta(minutes=20), kind="movie"
            ),
        ]

    async def start(self, channel: str, options: StreamOptions, session: str) -> StreamStart:
        if self.busy:
            raise LiveTunerBusy("every tuner is in use")
        if channel not in ("C1", "C6"):
            raise ProviderNotFound("no such channel")
        self.started.append((channel, options.quality))
        return StreamStart(
            session=session,
            playlist=f"session/{session}/base/index.m3u8",
            video="transcode",
            audio="copy",
            subtitles="none",
        )

    async def image(self, ref: str) -> bytes:
        if ref != "a" * 24:
            raise ProviderNotFound("no such picture")
        return b"\x89PNG\r\n\x1a\nlogo"


async def test_live_tv(app: FastAPI, client: httpx.AsyncClient, media: MediaHarness) -> None:
    await users(app, media, "zoe", "max", admin="ann")
    plex = media.service(3, "plex")
    streaming = media.provide(STREAMING, plex, FakeStreaming())
    live = FakeLiveTv()
    # guarded as every provider is in the portal (its guide's answers wrapped, its tuner called directly)
    guarded = guarded_provider(
        live,
        LiveTvProvider,
        capability=LIVE_TV,
        guard=ProviderGuard(source_system="test", policy=IsolationPolicy(max_retries=0)),
        breaker=CircuitBreaker(threshold=2, open_seconds=30),
        usable=lambda: True,
    )
    media.provide(LIVE_TV, plex, guarded)
    await login(client, "zoe")

    closed = await client.get("/api/v1/media/live")
    assert closed.json() == {"enabled": False, "reason": "disabled", "channels": [], "qualities": []}
    refused = await client.post("/api/v1/media/live/C6/start", json={})
    assert refused.status_code == 403 and refused.json()["code"] == "media.live_disabled"

    await media.configure("media.livetv.enabled", True)
    guide = (await client.get("/api/v1/media/live")).json()
    assert guide["enabled"] is True and "original" in guide["qualities"]
    assert [(c["number"], c["name"]) for c in guide["channels"]] == [("1", "Kids TV"), ("6", "RetroToon")]
    retro = guide["channels"][1]
    assert [a["title"] for a in retro["airings"]] == ["Spirit", "Tintin"]  # on air first, the ended one gone
    assert guide["channels"][0]["airings"] == []

    logo = await client.get("/api/v1/media/live/image", params={"ref": retro["logo"]})
    assert logo.status_code == 200 and logo.headers["content-type"] == "image/png"
    assert (await client.get("/api/v1/media/live/image", params={"ref": "b" * 24})).status_code == 404
    assert (await client.get("/api/v1/media/live/image", params={"ref": "../x"})).status_code == 422

    started = await client.post("/api/v1/media/live/C6/start", json={"quality": "4m"})
    assert started.status_code == 200, started.text
    stream = started.json()
    assert live.started == [("C6", "4m")] and stream["video"] == "transcode"
    base = f"/api/v1/media/player/{stream['ticket']}"
    index = await client.get(f"{base}/{stream['playlist']}")
    assert index.status_code == 200 and index.text.startswith("#EXTM3U")
    assert streaming.calls[-1][0] is None  # relayed as the server's own account
    assert (
        await client.post(f"{base}/timeline", json={"state": "paused", "position_s": 0})
    ).status_code == 204
    assert streaming.calls[-1][:2] == (None, "report")
    assert (await client.post(f"{base}/stop")).status_code == 204
    assert streaming.calls[-1][:2] == (None, "stop")

    assert (await client.post("/api/v1/media/live/C9/start", json={})).status_code == 404
    assert (await client.post("/api/v1/media/live/..%2Fx/start", json={})).status_code in (404, 422)
    live.busy = True
    busy = await client.post("/api/v1/media/live/C1/start", json={})
    assert busy.status_code == 409 and busy.json()["code"] == "media.live_busy"

    live.busy = False

    # the administrator hides a channel: members are not offered it, nor can they tune it
    await media.configure("media.livetv.hiddenChannels", ["C1"])
    shown = (await client.get("/api/v1/media/live")).json()["channels"]
    assert [c["key"] for c in shown] == ["C6"]
    hidden = await client.post("/api/v1/media/live/C1/start", json={})
    assert hidden.status_code == 404 and hidden.json()["code"] == "media.live_nothing"
    assert (await client.get("/api/v1/admin/media/live/channels")).status_code == 403  # not Zoé's to see
    await login(client, "ann")
    listed = (await client.get("/api/v1/admin/media/live/channels")).json()
    assert [(c["key"], c["shown"]) for c in listed] == [("C1", False), ("C6", True)]
    await login(client, "zoe")

    await login(client, "max")  # another member cannot use Zoé's stream
    stolen = await client.get(f"{base}/{stream['playlist']}")
    assert stolen.status_code == 404 and stolen.json()["code"] == "media.player_expired"
