"""Issue 667: a trailer's file as Plex holds it — a file kept beside the film, or one of Plex's own trailers,
which the server sends to Plex's supplier —, relayed as it is: nothing converted, no session on the server.
"""

import time
from collections import OrderedDict
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from typing import Any
from urllib.parse import urlsplit

from portalab.capabilities.connector_http import (
    ConnectorHttpClient,
    ConnectorHttpError,
    RedirectRefused,
    StreamedResponse,
)
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import StreamBody
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderNotFound
from portalab.connectors.http_base import HttpConnector, safe_id
from portalab.core.logging import get_logger

log = get_logger("portalab.connectors.plex")

# Plex's own trailers: the server sends to its supplier (Internet Video Archive), which sends to its CDN —
# their subdomains included. Anyone may have a name on that CDN: it is only followed from the supplier's.
SUPPLIER = ("internetvideoarchive.net", "internetvideoarchive.com")
CDN = ("cloudfront.net",)
KEPT_S = 5 * 60  # where a trailer is, once found: a browser asks for it several times
KEPT = 200
HOPS = 3  # from one of these hosts to another, at most
LIGHT_KBPS = 3000  # behind a page, 720p is plenty: the best file up to that, else the lightest


def _among(name: str | None, known: tuple[str, ...]) -> bool:
    host = (name or "").lower()
    return any(host == k or host.endswith(f".{k}") for k in known)


def followed(address: str, came_from: str | None) -> bool:
    """Whether a trailer's redirect is followed: to Plex's supplier, or from it to its CDN — in https."""
    target = urlsplit(address)
    if target.scheme != "https":
        return False
    return _among(target.hostname, SUPPLIER) or (_among(came_from, SUPPLIER) and _among(target.hostname, CDN))


def browser_file(document: Any) -> str | None:
    """The path of an item's file any browser plays as it is (mp4, H.264, AAC or silent)."""
    container = document.get("MediaContainer") if isinstance(document, Mapping) else None
    items = container.get("Metadata") if isinstance(container, Mapping) else None
    found: list[tuple[int, str]] = []
    for media in (items[0].get("Media") or []) if items else []:
        parts = media.get("Part") or []
        path = str(parts[0].get("key") or "") if len(parts) == 1 else ""
        plays = media.get("videoCodec") == "h264" and media.get("audioCodec") in ("aac", None)
        if media.get("container") == "mp4" and plays and path.startswith("/") and not path.startswith("//"):
            found.append((int(media.get("bitrate") or 0), path))
    light = [f for f in found if f[0] <= LIGHT_KBPS]
    if light:
        return max(light)[1]
    return min(found)[1] if found else None


def _body(response: StreamedResponse) -> StreamBody:
    status = response.status_code
    if status in (401, 403):
        raise ProviderAuthError("the video was refused")
    if status in (404, 410):
        raise ProviderNotFound("the video is gone")
    if status == 416:
        raise InvalidPayload("range not satisfiable")
    if status not in (200, 206):
        raise ConnectionError(f"the video answered HTTP {status}")
    length = response.headers.get("content-length") or ""
    return StreamBody(
        status=status,
        content_type="video/mp4",  # told by us: what a file claims to be never reaches a browser
        length=int(length) if length.isdigit() else None,
        chunks=response.chunks,
        content_range=response.headers.get("content-range"),
    )


def _outside(address: str) -> ConnectorHttpClient:
    """The client of another host than the server: Plex's token never leaves for it."""
    return ConnectorHttpClient(f"https://{urlsplit(address).netloc}", timeout_seconds=15)


class PlexTrailers:
    def __init__(self, connector: HttpConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.found: OrderedDict[str, tuple[float, str]] = OrderedDict()

    @asynccontextmanager
    async def extra_file(self, ref: str, byte_range: str | None) -> AsyncIterator[StreamBody]:
        connector, service = self.connector, self.service
        plain = {"Accept-Encoding": "identity", **({"Range": byte_range} if byte_range else {})}
        until, known = self.found.get(ref, (0.0, ""))
        if until > time.monotonic():
            try:
                async with _outside(known).stream("GET", known, headers=plain, read_timeout=60) as response:
                    if response.status_code in (200, 206):
                        yield _body(response)
                        return
            except ConnectorHttpError as exc:
                self.found.pop(ref, None)
                raise ConnectionError("the trailers' host did not answer") from exc
            self.found.pop(ref, None)  # it moved: found again below
        path = browser_file(await connector.get_json(service, f"/library/metadata/{safe_id(ref)}"))
        if path is None:
            raise ProviderNotFound("no file a browser plays")
        elsewhere = ""
        try:
            async with connector._http(service).stream(
                "GET", path, headers={**connector.auth_headers(service), **plain}, read_timeout=60
            ) as response:
                yield _body(response)
                return
        except RedirectRefused as exc:
            elsewhere = exc.location
        except ConnectorHttpError as exc:
            raise ConnectionError("the server did not give the video") from exc
        came_from: str | None = None
        for _ in range(HOPS):
            target = urlsplit(elsewhere)
            if not followed(elsewhere, came_from):
                # never followed blindly: what a server answers does not choose whom the portal calls
                log.warning(
                    "a trailer led to an unknown host",
                    extra={"fields": {"host": str(target.hostname)[:120]}},
                )
                raise ProviderNotFound("the trailer is kept on an unknown host")
            try:
                async with _outside(elsewhere).stream(
                    "GET", elsewhere, headers=plain, read_timeout=60
                ) as response:
                    body = _body(response)
                    self.found[ref] = (time.monotonic() + KEPT_S, elsewhere)
                    while len(self.found) > KEPT:
                        self.found.popitem(last=False)
                    yield body
                    return
            except RedirectRefused as exc:
                elsewhere, came_from = exc.location, target.hostname
            except ConnectorHttpError as exc:
                raise ConnectionError("the trailers' host did not answer") from exc
        raise ConnectionError("the trailer leads nowhere")
