"""A title not in the library yet, as Seerr tells it: the titles like it — TMDB's recommendations, else its
similar titles."""

from typing import Any
from uuid import UUID

import httpx

from portalab.capabilities.connector_http import ConnectorHttpClient
from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import REQUEST_DISCOVERY
from portalab.connectors.seerr import SeerrConnector


def _discovery(server: Any) -> Any:
    http = ConnectorHttpClient("http://seerr.lan:5055", transport=httpx.MockTransport(server), retries=0)
    handle = ServiceHandle(
        service_id=UUID(int=4), name="Seerr", config={}, secrets={"api_key": "k"}, http=http
    )
    return SeerrConnector().provider(REQUEST_DISCOVERY, handle)


async def test_titles_like_it_come_from_the_recommendations_else_the_similar_ones() -> None:
    asked: list[str] = []

    def server(request: httpx.Request) -> httpx.Response:
        asked.append(request.url.path)
        if request.url.path.endswith("/recommendations"):
            return httpx.Response(200, json={"results": []})
        return httpx.Response(
            200,
            json={"results": [{"id": 13, "mediaType": "tv", "name": "Bluey", "firstAirDate": "2018-10-01"}]},
        )

    titles = await _discovery(server).related("series", "99", "fr")
    assert asked == ["/api/v1/tv/99/recommendations", "/api/v1/tv/99/similar"]
    assert [(t.tmdb_id, t.kind, t.title, t.year) for t in titles] == [("13", "series", "Bluey", 2018)]
