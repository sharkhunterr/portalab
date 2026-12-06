"""Issue 553 — Plex's ``media.livetv``: the DVR's enabled channels with their names and logos, the guide's
airings (films and episodes) mapped, a channel tuned then played by the universal transcoder as the server's
own account, a busy tuner said as such, the guide's pictures fetched only from the tuner's own host, and a
live stream kept alive without any resume point."""

from datetime import UTC, datetime
from uuid import UUID

import httpx
import pytest

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import LiveTunerBusy, StreamOptions
from portalab.capabilities.results import ProviderNotFound
from portalab.connectors.plex import PlexConnector
from portalab.connectors.plex.livetv import _DVRS, _IMAGES

NOW = 1_800_000_000
DVRS = {
    "MediaContainer": {
        "Dvr": [
            {
                "key": "2",
                "epgIdentifier": "tv.plex.providers.epg.xmltv:2",
                "Device": [
                    {
                        "key": "1",
                        "uri": "http://tuner.lan:8000",
                        "ChannelMapping": [
                            {"channelKey": "C6.54.tunarr.com", "deviceIdentifier": "6", "enabled": "1"},
                            {"channelKey": "C1.49.tunarr.com", "deviceIdentifier": "1", "enabled": "1"},
                            {"channelKey": "C9.99.tunarr.com", "deviceIdentifier": "9", "enabled": "0"},
                        ],
                    }
                ],
            }
        ]
    }
}
GRID = {
    "MediaContainer": {
        "Metadata": [
            {
                "type": "movie",
                "title": "Spirit",
                "year": 2002,
                "thumb": "http://tuner.lan:8000/api/programs/p1/thumb",
                "Media": [
                    {
                        "channelIdentifier": "C6.54.tunarr.com",
                        "channelThumb": "http://tuner.lan:8000/images/logo6.png",
                        "beginsAt": NOW - 600,
                        "endsAt": NOW + 3600,
                    }
                ],
            },
            {
                "type": "episode",
                "title": "Le Crabe aux pinces d'or",
                "grandparentTitle": "Tintin",
                "parentIndex": 1,
                "index": 3,
                "grandparentThumb": "http://elsewhere.example/poster.jpg",
                "Media": [{"channelIdentifier": "C1.49.tunarr.com", "beginsAt": NOW, "endsAt": NOW + 1320}],
            },
            {
                "type": "movie",
                "title": "Hidden",
                "Media": [{"channelIdentifier": "C9.99.tunarr.com", "beginsAt": NOW, "endsAt": NOW + 60}],
            },
        ]
    }
}


class _Server:
    def __init__(self) -> None:
        self.requests: list[httpx.Request] = []
        self.busy = False

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        path = request.url.path
        if request.url.host == "tuner.lan":
            if path == "/images/logo6.png":
                return httpx.Response(
                    200, content=b"\x89PNG\r\n\x1a\nlogo", headers={"content-type": "image/png"}
                )
            return httpx.Response(404)
        assert request.headers["X-Plex-Token"] == "owner"  # the server's own account, always
        if path == "/livetv/dvrs":
            return httpx.Response(200, json=DVRS)
        if path == "/media/grabbers/devices/1/channels":
            channels = [{"identifier": "6", "name": "RetroToon"}, {"identifier": "1", "name": "Kids TV"}]
            return httpx.Response(200, json={"MediaContainer": {"DeviceChannel": channels}})
        if path == "/tv.plex.providers.epg.xmltv:2/grid":
            return httpx.Response(200, json=GRID)
        if path.endswith("/tune"):
            if self.busy:
                return httpx.Response(200, json={"MediaContainer": {"message": "Could not tune channel."}})
            grab = {"Metadata": {"key": "/livetv/sessions/8b598dcc-7f3e-400a-aa86-9238bb2989ab"}}
            return httpx.Response(
                200, json={"MediaContainer": {"MediaSubscription": [{"MediaGrabOperation": [grab]}]}}
            )
        if path.endswith("/decision"):
            media = {
                "width": 1280,
                "height": 720,
                "videoCodec": "h264",
                "audioCodec": "aac",
                "Part": [{"Stream": [{"streamType": 1, "decision": "transcode"}, {"streamType": 2}]}],
            }
            return httpx.Response(200, json={"MediaContainer": {"Metadata": [{"Media": [media]}]}})
        if path.endswith("/start.m3u8"):
            session = request.url.params["session"]
            return httpx.Response(
                200, text=f"#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1\nsession/{session}/base/index.m3u8\n"
            )
        return httpx.Response(200)


@pytest.fixture
def server() -> _Server:
    _DVRS.clear()
    _IMAGES.clear()
    return _Server()


def _handle(server: _Server) -> ServiceHandle:
    http = ConnectorHttpClient("http://plex.lan:32400", transport=httpx.MockTransport(server), retries=0)
    return ServiceHandle(
        service_id=UUID(int=5), name="Plex", config={}, secrets={"token": "owner"}, http=http
    )


def _live(server: _Server):  # type: ignore[no-untyped-def]
    return PlexConnector().provider("media.livetv", _handle(server))


async def test_channels_and_guide(server: _Server, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("portalab.connectors.plex.livetv.time.time", lambda: NOW)
    live = _live(server)
    channels = await live.channels()
    assert [(c.key, c.number, c.name) for c in channels] == [
        ("C1.49.tunarr.com", "1", "Kids TV"),
        ("C6.54.tunarr.com", "6", "RetroToon"),
    ]  # by number; a disabled mapping is left out
    assert channels[1].logo and channels[0].logo is None
    assert await live.tuner().image(channels[1].logo) == b"\x89PNG\r\n\x1a\nlogo"

    airings = await live.airings(datetime.fromtimestamp(NOW, UTC), datetime.fromtimestamp(NOW + 3600, UTC))
    assert [(a.channel, a.title, a.kind, a.series, a.label) for a in airings] == [
        ("C1.49.tunarr.com", "Le Crabe aux pinces d'or", "episode", "Tintin", "S01E03"),
        ("C6.54.tunarr.com", "Spirit", "movie", None, None),
    ]
    tintin, spirit = airings
    assert tintin.image is None  # a poster on another host than the tuner is never fetched
    assert spirit.image and spirit.year == 2002
    grid = [r for r in server.requests if r.url.path.endswith("/grid")][-1]  # the airings' own
    assert grid.url.params["beginsAt<"] == str(NOW + 3600) and grid.url.params["endsAt>"] == str(NOW)


async def test_tune_then_transcode(server: _Server) -> None:
    started = await _live(server).tuner().start("C6.54.tunarr.com", StreamOptions(quality="4m"), "sess1")
    assert started.playlist == "session/sess1/base/index.m3u8"
    assert (started.video, started.subtitles, started.height) == ("transcode", "none", 720)
    tune = next(r for r in server.requests if r.url.path.endswith("/tune"))
    assert tune.method == "POST" and tune.url.path == "/livetv/dvrs/2/channels/C6.54.tunarr.com/tune"
    decision = next(r for r in server.requests if r.url.path.endswith("/decision"))
    assert decision.url.params["path"] == "/livetv/sessions/8b598dcc-7f3e-400a-aa86-9238bb2989ab"
    assert decision.url.params["maxVideoBitrate"] == "4000"


async def test_busy_tuner_unknown_channel_and_foreign_pictures(server: _Server) -> None:
    live = _live(server)
    server.busy = True
    with pytest.raises(LiveTunerBusy):
        await live.tuner().start("C6.54.tunarr.com", StreamOptions(), "sess2")
    for channel in ("C9.99.tunarr.com", "../../library", "C7.00.tunarr.com"):
        with pytest.raises(ProviderNotFound):
            await live.tuner().start(channel, StreamOptions(), "sess3")
    with pytest.raises(ProviderNotFound):
        await live.tuner().image("0" * 24)  # a ref the guide never gave
    assert not any(r.url.host == "elsewhere.example" for r in server.requests)


async def test_a_live_stream_is_kept_alive_without_resume_point(server: _Server) -> None:
    channel = PlexConnector().provider("media.streaming", _handle(server)).channel(None)
    await channel.report("live:C6.54.tunarr.com", "sess4", "paused", 0.0, None)
    paths = [r.url.path for r in server.requests]
    assert paths == ["/video/:/transcode/universal/ping"]
