"""Issue 579: the media at a glance for the administration — titles per kind (available, with a cover),
the ids each kind carries, what each service brings, the covers still to fetch, what arrived lately; for
media managers only."""

import httpx
from fastapi import FastAPI

from portalab.capabilities.media.testkit import library_record
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


async def test_the_media_at_a_glance(app: FastAPI, media: MediaHarness, client: httpx.AsyncClient) -> None:
    await users(app, media, "zoe", admin="sam")
    plex = media.service(1)
    media.library(plex)
    await media.module.library.upsert(
        [
            library_record("m1", title="Alien", year=1979, ids={"tmdb": "348", "imdb": "tt0078748"}),
            library_record("m2", title="Dune", year=2021, ids={"tmdb": "438631"}),
            library_record("s1", kind="series", title="Andor", ids={"tvdb": "393189"}),
        ],
        plex,
    )
    await login(client, "zoe")
    assert (await client.get("/api/v1/admin/media/overview")).status_code == 403
    await login(client, "sam")
    answer = await client.get("/api/v1/admin/media/overview")
    assert answer.status_code == 200
    body = answer.json()
    kinds = {k["kind"]: k for k in body["kinds"]}
    assert kinds["movie"]["total"] == 2 and kinds["series"]["total"] == 1
    coverage = {(c["kind"], c["scheme"]): c["count"] for c in body["coverage"]}
    assert coverage[("movie", "tmdb")] == 2 and coverage[("movie", "imdb")] == 1
    assert coverage[("series", "tvdb")] == 1
    [source] = body["sources"]
    assert source["service_id"] == str(plex.service_id) and source["titles"] == 3
    assert source["kinds"] == {"movie": 2, "series": 1}
    assert body["recent"] == {"day": 3, "week": 3, "month": 3}
    assert set(body["images"]) == {"stored", "with_image", "queued", "running"}
    assert body["enrichment"] == []
