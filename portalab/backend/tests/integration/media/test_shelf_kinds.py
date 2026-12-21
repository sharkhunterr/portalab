"""Issue 659 — the app's media filters: a shelf of several kinds at once (« films and series »), each kind
named once or more, a malformed list refused."""

import httpx
from fastapi import FastAPI

from portalab.capabilities.media.testkit import library_record
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


async def test_a_shelf_of_several_kinds(app: FastAPI, client: httpx.AsyncClient, media: MediaHarness) -> None:
    await users(app, media, "alex")
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("m1", kind="movie", title="Heat", year=1995),
            library_record("s1", kind="series", title="Dark", year=2017),
            library_record("b1", kind="book", title="Dune", year=1965),
        ],
        one,
    )
    await login(client, "alex")

    async def kinds(query: str) -> list[str]:
        answer = await client.get(f"/api/v1/media/discovery/new{query}")
        assert answer.status_code == 200, answer.text
        return sorted(i["kind"] for i in answer.json()["items"])

    assert await kinds("") == ["book", "movie", "series"]
    assert await kinds("?kind=movie") == ["movie"]
    assert await kinds("?kind=movie,series") == ["movie", "series"]
    assert await kinds("?kind=series,movie,series") == ["movie", "series"]
    for wrong in ("movie,", ",movie", "movie;book", "MOVIE", ",".join(["movie"] * 9)):
        assert (await client.get(f"/api/v1/media/discovery/new?kind={wrong}")).status_code == 422, wrong


async def test_the_catalog_of_several_kinds(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "alex")
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("m1", kind="movie", title="Heat", year=1995),
            library_record("s1", kind="series", title="Dark", year=2017),
            library_record("b1", kind="book", title="Dune", year=1965),
        ],
        one,
    )
    await login(client, "alex")

    async def kinds(query: str) -> list[str]:
        answer = await client.get(f"/api/v1/media{query}")
        assert answer.status_code == 200, answer.text
        return sorted(i["kind"] for i in answer.json()["items"])

    assert await kinds("?kind=movie,series") == ["movie", "series"]
    assert await kinds("?kind=book") == ["book"]
    assert (await client.get("/api/v1/media?kind=movie;book")).status_code == 422
