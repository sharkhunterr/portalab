"""Issue 667 — Plex's ``media.extra_files``: a trailer's file relayed as it is. The file a browser plays,
720p at most; Plex's own trailers followed to its supplier only, without the server's token."""

from collections.abc import Callable
from typing import Any
from uuid import UUID

import httpx
import pytest

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import EXTRA_FILES, MediaExtraFiles
from portalab.capabilities.results import ProviderNotFound
from portalab.connectors.plex import PlexConnector, trailers
from portalab.connectors.plex.trailers import browser_file, followed


def media(bitrate: int, path: str, **more: Any) -> dict[str, Any]:
    found = {"container": "mp4", "videoCodec": "h264", "audioCodec": "aac", "bitrate": bitrate}
    return {**found, "Part": [{"key": path}], **more}


def document(*versions: dict[str, Any]) -> dict[str, Any]:
    return {"MediaContainer": {"Metadata": [{"Media": list(versions)}]}}


def test_the_file_a_browser_plays() -> None:
    three = document(media(5000, "/hd"), media(2500, "/720"), media(750, "/sd"))
    assert browser_file(three) == "/720"
    assert browser_file(document(media(8000, "/a"), media(6000, "/b"))) == "/b"  # the lightest
    assert browser_file(document(media(900, "/x", container="mkv"))) is None
    assert browser_file(document(media(900, "/x", videoCodec="hevc"))) is None
    assert browser_file(document(media(900, "/x", audioCodec="ac3"))) is None
    # never an address of another host
    for path in ("//elsewhere.example/x", "https://elsewhere.example/x", ""):
        assert browser_file(document(media(900, path))) is None
    assert browser_file({}) is None and browser_file(None) is None


def test_the_redirects_followed() -> None:
    assert followed("https://video.internetvideoarchive.net/x", None)
    assert followed("https://d1.cloudfront.net/x", "video.internetvideoarchive.net")
    # the CDN on the server's own word, another host, plain http, a name that only looks like it
    for address, came_from in (
        ("https://d1.cloudfront.net/x", None),
        ("https://d1.cloudfront.net/x", "d2.cloudfront.net"),
        ("https://169.254.169.254/x", "internetvideoarchive.net"),
        ("http://internetvideoarchive.net/x", None),
        ("https://evilinternetvideoarchive.net/x", None),
        ("https://internetvideoarchive.net.evil.example/x", None),
        ("https://internetvideoarchive.net@evil.example/x", None),
        ("", None),
    ):
        assert not followed(address, came_from), address


def _provider(answer: Callable[[httpx.Request], httpx.Response]) -> Any:
    http = ConnectorHttpClient("http://plex:32400", transport=httpx.MockTransport(answer), retries=0)
    service = ServiceHandle(
        service_id=UUID(int=1), name="Plex", config={}, secrets={"token": "secret"}, http=http
    )
    provider = PlexConnector().provider(EXTRA_FILES, service)
    assert isinstance(provider, MediaExtraFiles)
    return provider


async def test_a_file_beside_the_film_is_relayed_by_parts() -> None:
    def answer(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/library/metadata/51":
            return httpx.Response(200, json=document(media(2500, "/library/parts/9/1/trailer.mp4")))
        assert request.url.path == "/library/parts/9/1/trailer.mp4"
        assert request.headers["range"] == "bytes=0-3" and request.headers["x-plex-token"] == "secret"
        return httpx.Response(
            206, content=b"abcd", headers={"content-range": "bytes 0-3/10", "content-type": "text/html"}
        )

    async with _provider(answer).extra_file("51", "bytes=0-3") as body:
        assert (body.status, body.content_range, body.length) == (206, "bytes 0-3/10", 4)
        assert body.content_type == "video/mp4"  # whatever the file claims to be
        assert b"".join([c async for c in body.chunks]) == b"abcd"


@pytest.mark.parametrize("last", ["d1.cloudfront.net", "169.254.169.254"])
async def test_a_trailer_plex_keeps(monkeypatch: pytest.MonkeyPatch, last: str) -> None:
    asked: list[httpx.Request] = []

    def server(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/library/metadata/51":
            return httpx.Response(200, json=document(media(2500, "/services/iva/assets/7/video.mp4?fmt=4")))
        assert request.url.params["fmt"] == "4"
        return httpx.Response(302, headers={"location": "https://video.internetvideoarchive.net/v?sig=1"})

    def outside(request: httpx.Request) -> httpx.Response:
        asked.append(request)
        if request.url.host == "video.internetvideoarchive.net":
            return httpx.Response(302, headers={"location": f"https://{last}/v.mp4"})
        return httpx.Response(200, content=b"film")

    real = ConnectorHttpClient
    provider = _provider(server)
    monkeypatch.setattr(
        trailers,
        "ConnectorHttpClient",
        lambda url, **more: real(url, transport=httpx.MockTransport(outside), **more),
    )
    if last != "d1.cloudfront.net":
        with pytest.raises(ProviderNotFound):
            async with provider.extra_file("51", None):
                pass
        assert [r.url.host for r in asked] == ["video.internetvideoarchive.net"]  # the other one never called
    else:
        async with provider.extra_file("51", None) as body:
            assert b"".join([c async for c in body.chunks]) == b"film"
        assert [r.url.host for r in asked] == ["video.internetvideoarchive.net", last]
        # its place is kept: the next part is asked there at once
        async with provider.extra_file("51", "bytes=2-") as body:
            assert body.status == 200
        assert [r.url.host for r in asked][2:] == [last] and asked[-1].headers["range"] == "bytes=2-"
    for request in asked:  # the server's token stays with the server
        assert "x-plex-token" not in request.headers and "secret" not in str(request.headers)
