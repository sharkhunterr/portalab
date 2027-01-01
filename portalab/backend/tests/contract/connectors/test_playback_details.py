"""Issue 679 — how a play is streamed: what Plex and Jellyfin tell of the plays under way, what Tautulli kept
of the past ones, and where an address is — never asked for a home address, never of a third party."""

from datetime import UTC, date, datetime
from typing import Any

import httpx
import pytest

from portalab.capabilities.media.playing import PLAYBACK_DETAILS, PLAYED_DETAILS, Place, ip_of, is_public
from portalab.connectors.jellyfin import JellyfinConnector
from portalab.connectors.plex import PlexConnector
from portalab.connectors.plex import details as plex_details
from portalab.connectors.tautulli import TautulliConnector
from portalab.connectors.tautulli.details import runs_of
from tests.contract.connectors.builtin_fixtures import handle_for

OUTSIDE = "81.2.69.142"


@pytest.fixture(autouse=True)
def _fresh() -> None:
    plex_details._items.clear()


def plex(*sessions: dict[str, Any]) -> dict[str, Any]:
    return {"/status/sessions": {"MediaContainer": {"Metadata": list(sessions)}}}


CONVERTED = {
    "sessionKey": "7",
    "ratingKey": "101",
    "type": "movie",
    "Media": [
        {
            "id": "55",
            "selected": True,
            "bitrate": 8200,
            "container": "mp4",
            "Part": [
                {
                    "selected": True,
                    "Stream": [
                        {"streamType": 1, "codec": "h264", "width": 1920, "height": 800, "id": "1"},
                        {"streamType": 2, "codec": "aac", "channels": 2, "selected": True, "id": "2"},
                        {"streamType": 3, "codec": "pgs", "language": "Français", "selected": True},
                    ],
                }
            ],
        }
    ],
    "Player": {"address": OUTSIDE, "local": False, "product": "Plex for Android (TV)", "secure": True},
    "Session": {"id": "abc", "bandwidth": 9600, "location": "wan"},
    "TranscodeSession": {
        "videoDecision": "transcode",
        "audioDecision": "transcode",
        "subtitleDecision": "burn",
        "sourceVideoCodec": "hevc",
        "transcodeHwDecoding": "vaapi",
        "transcodeHwDecodingTitle": "Intel (VAAPI)",
        "transcodeHwEncoding": "vaapi",
        "transcodeHwEncodingTitle": "Intel (VAAPI)",
        "speed": 4.23,
        "throttled": True,
    },
}
FILE = {
    "MediaContainer": {
        "Metadata": [
            {
                "Media": [
                    {"id": 54, "bitrate": 1, "Part": [{"Stream": [{"streamType": 1, "codec": "mpeg4"}]}]},
                    {
                        "id": 55,
                        "bitrate": 62000,
                        "Part": [
                            {
                                "Stream": [
                                    {
                                        "streamType": 1,
                                        "codec": "hevc",
                                        "width": 3840,
                                        "height": 1600,
                                        "colorTrc": "smpte2084",
                                    },
                                    {"streamType": 2, "codec": "truehd", "channels": 8, "id": 2},
                                ]
                            }
                        ],
                    },
                ]
            }
        ]
    }
}


async def test_plex_tells_what_is_converted_from_what_by_what() -> None:
    seen: list[httpx.Request] = []
    routes = {**plex(CONVERTED), "/library/metadata/101": FILE}
    provider = PlexConnector().provider(PLAYBACK_DETAILS, handle_for("plex", routes=routes, seen=seen))
    [play] = await provider.details()
    assert (play.session_key, play.method) == ("7", "transcode")
    assert (play.video, play.audio, play.subtitles) == ("transcode", "transcode", "burn")
    # what is sent, and the file's own: the same version of the title
    assert (play.video_sent.codec, play.video_sent.resolution) == ("h264", "1080p")
    assert (play.video_file.codec, play.video_file.resolution) == ("hevc", "2160p")
    assert play.video_file.dynamic_range == "HDR10"
    assert (play.audio_sent.codec, play.audio_file.codec, play.audio_file.channels) == ("aac", "truehd", "8")
    assert (play.bitrate, play.file_bitrate, play.bandwidth) == (8200, 62000, 9600)
    assert (play.decoder, play.encoder) == ("Intel (VAAPI)", "Intel (VAAPI)")
    assert (play.speed, play.throttled, play.secure) == (4.2, True, True)
    assert (play.network, play.address) == ("remote", OUTSIDE)
    assert OUTSIDE not in repr(play)  # nor in any log
    await provider.details()  # the file is read once
    assert [r.url.path for r in seen].count("/library/metadata/101") == 1


async def test_plex_plays_a_file_as_it_is_or_repackaged() -> None:
    media = [
        {
            "id": "1",
            "bitrate": 5000,
            "Part": [
                {"decision": "directplay", "Stream": [{"streamType": 1, "codec": "hevc", "width": 3840}]}
            ],
        }
    ]
    home = {"address": "::ffff:192.168.1.20", "local": True, "remotePublicAddress": OUTSIDE}
    direct = {"sessionKey": "1", "Media": media, "Player": home}
    copied = {
        "sessionKey": "2",
        "Media": media,
        "Player": {"address": "10.9.9.9", "relayed": True, "remotePublicAddress": OUTSIDE},
        "TranscodeSession": {"videoDecision": "copy", "audioDecision": "copy"},
    }
    portal = {"sessionKey": "3", "Player": {"product": "Portalab", "address": "192.168.1.87", "local": True}}
    cpu = {
        "sessionKey": "4",
        "Media": media,
        "Player": {"address": "192.168.0.1", "local": False, "remotePublicAddress": OUTSIDE},
        "TranscodeSession": {"videoDecision": "transcode", "sourceVideoCodec": "vc1"},
    }
    connector = PlexConnector()
    provider = connector.provider(
        PLAYBACK_DETAILS, handle_for("plex", routes=plex(direct, copied, portal, cpu))
    )
    one, two, three, four = await provider.details()
    assert (one.method, one.video, one.video_sent.resolution, one.video_file) == (
        "direct",
        "direct",
        "2160p",
        None,
    )
    assert (one.network, one.address) == ("local", "192.168.1.20")
    assert (two.method, two.network, two.address) == ("copy", "relay", OUTSIDE)
    assert three.network == "portal"  # relayed by the portal: the address is its own
    # converted by the processor; behind a proxy the public address is the viewer's
    assert (four.method, four.decoder, four.encoder, four.address) == ("transcode", None, None, OUTSIDE)
    assert four.video_file.codec == "vc1"  # the title could not be read: what the session says of it


async def test_plex_places_a_public_address_only(monkeypatch: pytest.MonkeyPatch) -> None:
    import defusedxml.ElementTree as ET  # type: ignore[import-untyped]

    asked: list[str] = []

    async def plex_tv(service: Any, path: str, client_id: str) -> Any:
        asked.append(path)
        return ET.fromstring(
            '<location city="Lyon" country="France" subdivisions="Rhône" code="FR"'
            ' coordinates="45.748, 4.846"/>'
        )

    monkeypatch.setattr("portalab.connectors.plex.streaming.plex_tv", plex_tv)
    provider = PlexConnector().provider(PLAYBACK_DETAILS, handle_for("plex"))
    assert await provider.place(OUTSIDE) == Place("Lyon", "Rhône", "France", "FR", 45.7, 4.8)
    assert asked == [f"/api/v2/geoip?ip_address={OUTSIDE}"]
    for home in ("192.168.1.20", "::1", "100.64.0.1", "x&y=1"):
        assert await provider.place(home) is None
    assert len(asked) == 1


async def test_jellyfin_tells_the_conversion_and_places_nothing() -> None:
    streams = [
        {"Type": "Video", "Codec": "hevc", "Width": 3840, "Height": 2160, "VideoRangeType": "HDR10"},
        {"Type": "Audio", "Codec": "dts", "Index": 1, "Channels": 6, "IsDefault": True},
        {"Type": "Audio", "Codec": "eac3", "Index": 2, "Channels": 6, "Language": "fre"},
        {"Type": "Subtitle", "Codec": "srt", "Index": 3, "Language": "fre"},
    ]
    item = {"Id": "m1", "Name": "Dune", "Container": "mkv", "MediaStreams": streams}
    converted = {
        "Id": "a",
        "Client": "Jellyfin Web",
        "RemoteEndPoint": f"{OUTSIDE}:51234",
        "NowPlayingItem": item,
        "PlayState": {"PlayMethod": "Transcode", "AudioStreamIndex": 2},
        "TranscodingInfo": {
            "VideoCodec": "h264",
            "AudioCodec": "eac3",
            "Container": "ts",
            "IsVideoDirect": False,
            "IsAudioDirect": True,
            "Bitrate": 8_000_000,
            "Width": 1920,
            "Height": 1080,
            "HardwareAccelerationType": "qsv",
        },
    }
    direct = {
        "Id": "b",
        "RemoteEndPoint": "192.168.1.9",
        "NowPlayingItem": item,
        "PlayState": {"PlayMethod": "DirectPlay", "SubtitleStreamIndex": 3},
    }
    routes = {"/Sessions": [converted, direct, {"Id": "idle"}]}
    provider = JellyfinConnector().provider(PLAYBACK_DETAILS, handle_for("jellyfin", routes=routes))
    one, two = await provider.details()
    assert (one.method, one.video, one.audio, one.subtitles) == ("transcode", "transcode", "copy", None)
    assert (one.video_sent.codec, one.video_sent.resolution, one.video_file.resolution) == (
        "h264",
        "1080p",
        "2160p",
    )
    assert (one.audio_sent.codec, one.audio_sent.language, one.audio_file) == ("eac3", "fre", None)
    assert (one.encoder, one.bitrate, one.network, one.address) == ("QSV", 8000, "remote", OUTSIDE)
    assert (two.method, two.subtitles, two.subtitles_file.codec) == ("direct", "direct", "srt")
    assert (two.network, two.audio_sent.codec) == ("local", "dts")
    assert await provider.place(OUTSIDE) is None


async def test_tautulli_tells_the_past_plays() -> None:
    seen: list[httpx.Request] = []
    stream = {
        "bitrate": 62000,
        "video_codec": "hevc",
        "video_width": 3840,
        "video_dynamic_range": "HDR",
        "audio_codec": "truehd",
        "audio_channels": 8,
        "stream_bitrate": 8000,
        "stream_container": "mp4",
        "stream_container_decision": "transcode",
        "stream_video_decision": "transcode",
        "stream_video_codec": "h264",
        "stream_video_full_resolution": "1080p",
        "stream_video_dynamic_range": "SDR",
        "stream_audio_decision": "copy",
        "stream_audio_codec": "truehd",
        "stream_audio_channels": 8,
        "subtitles": 1,
        "stream_subtitle_decision": "burn",
        "subtitle_codec": "pgs",
        "transcode_hw_decoding": 1,
        "transcode_hw_encoding": "",
    }
    lines = [
        {
            "id": 900,
            "ip_address": OUTSIDE,
            "location": "wan",
            "relayed": 0,
            "secure": 1,
            "product": "Plex Web",
        },
        {"id": 901, "ip_address": "10.0.0.2", "location": "lan"},
        {"id": 7, "ip_address": "10.0.0.3", "location": "lan"},  # not asked for
    ]

    def answer(request: httpx.Request) -> Any:
        params = request.url.params
        if params["cmd"] == "get_stream_data":
            if params["row_id"] == "902":
                return {"response": {"result": "error", "message": "gone"}}
            data: Any = stream if params["row_id"] == "900" else {}
        elif params["cmd"] == "get_geoip_lookup":
            data = {"city": "Lyon", "region": "Rhône", "country": "France", "postal_code": "69001"}
        else:
            data = {"data": lines}
        return {"response": {"result": "success", "data": data}}

    provider = TautulliConnector().provider(
        PLAYED_DETAILS, handle_for("tautulli", routes={"/api/v2": answer}, seen=seen)
    )
    at = datetime(2026, 12, 25, 23, 30, tzinfo=UTC)
    told = await provider.played({"900": at, "901": at, "902": at, "portal:x": at})
    assert set(told) == {"900", "901"}
    play = told["900"]
    assert (play.method, play.video, play.audio, play.subtitles) == ("transcode", "transcode", "copy", "burn")
    assert (play.video_file.resolution, play.video_sent.resolution) == ("2160p", "1080p")
    assert (play.decoder, play.encoder) == ("GPU", None)
    assert (play.bitrate, play.file_bitrate) == (8000, 62000)
    assert (play.network, play.address, play.secure, play.app) == ("remote", OUTSIDE, True, "Plex Web")
    assert (told["901"].network, told["901"].method) == ("local", "direct")
    [history] = [r.url.params for r in seen if r.url.params["cmd"] == "get_history"]
    assert (history["after"], history["before"]) == ("2026-12-24", "2026-12-26")
    assert await provider.place(OUTSIDE) == Place("Lyon", "Rhône", "France")
    asked = len(seen)
    assert await provider.place("10.0.0.2") is None and await provider.played({}) == {}
    assert len(seen) == asked


def test_addresses_and_days() -> None:
    assert ip_of("[2001:db8::1]:8096") == "2001:db8::1" and ip_of("fe80::1%eth0") == "fe80::1"
    assert ip_of("10.0.0.2:51000") == "10.0.0.2" and ip_of("::ffff:10.0.0.2") == "10.0.0.2"
    assert ip_of("nas.lan") is None and ip_of(None) is None
    assert is_public(OUTSIDE) and not is_public("10.0.0.2") and not is_public(None)
    days = {date(2026, 1, 1), date(2026, 1, 2), date(2026, 3, 1)}
    assert runs_of(days) == [(date(2026, 1, 1), date(2026, 1, 2)), (date(2026, 3, 1), date(2026, 3, 1))]
