"""Issue 667 — a title's trailer behind its page in the phone app: the administrator's setting is the default,
each member's own switch wins, both ways, and stays theirs."""

import httpx
from fastapi import FastAPI
from sqlalchemy import text

from portalab.capabilities.media import EXTRA_FILES, EXTRAS, ExtraVideo, MediaExtras
from portalab.capabilities.media.testkit import FakeExtraFiles, FakeExtras, library_record
from portalab.core.authz_port import Principal
from portalab.modules.administration.config.service import Change
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

KEY = "media.apps.backgroundTrailers"


async def _value(client: httpx.AsyncClient) -> bool:
    preferences = (await client.get("/api/v1/me/preferences")).json()["preferences"]
    return bool(next(p["value"] for p in preferences if p["key"] == KEY))


async def test_the_members_switch_wins_over_the_administrators_default(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    async def default(value: bool) -> None:
        await media.ev.full.administration.config.apply(
            [Change(KEY, value)], Principal(channel="system"), admin_change=True
        )

    await users(app, media, "lea", "tom")
    await login(client, "lea")
    assert await _value(client) is False  # off by default: no browser reaches YouTube by itself

    assert (await client.put("/api/v1/me/preferences", json={KEY: True})).status_code == 200
    assert await _value(client) is True  # on for her, whatever the default
    await default(True)
    assert (await client.put("/api/v1/me/preferences", json={KEY: False})).status_code == 200
    assert await _value(client) is False  # … and off

    await login(client, "tom")
    assert await _value(client) is True  # he chose nothing: the administrator's


async def test_where_the_trailers_come_from(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """The administrator's choice: YouTube (the default), the media server's own first, or those only — its
    file is relayed as it is, for that title's trailers alone."""
    await users(app, media, "lea")
    plex = media.service(3, "plex")
    await media.module.library.upsert([library_record("m1", title="Film", year=2020)], plex)
    async with media.database.session() as session:
        found = await session.execute(text("SELECT id FROM media.objects WHERE title = 'Film'"))
        base = f"/api/v1/media/{found.scalar_one()}/extras"
    told = MediaExtras(
        videos=[
            ExtraVideo(site="service", key="c1", name="Trailer", kind="trailer", duration_s=120),
            ExtraVideo(site="service", key="c2", name="Making of", kind="featurette"),
            ExtraVideo(site="service", key="c3", name="The whole film", kind="trailer", duration_s=7200),
            ExtraVideo(site="youtube", key="aaaaaaaaaaa", kind="trailer"),
        ]
    )
    media.provide(EXTRAS, plex, FakeExtras(told=told))
    files = media.provide(EXTRA_FILES, plex, FakeExtraFiles())
    assert (await client.get(f"{base}/videos/0/stream")).status_code == 401
    await login(client, "lea")

    async def source(value: str) -> list[dict[str, str | None]]:
        await media.ev.full.administration.config.apply(
            [Change("media.apps.trailerSource", value)], Principal(channel="system"), admin_change=True
        )
        background: list[dict[str, str | None]] = (await client.get(base)).json()["background"]
        return background

    videos = (await client.get(base)).json()["videos"]
    held = next(v["index"] for v in videos if v["name"] == "Trailer")
    tube = {"youtube": "aaaaaaaaaaa", "stream": None}
    file = {"youtube": None, "stream": f"{base}/videos/{held}/stream"}
    assert (await client.get(base)).json()["background"] == [tube]
    assert (await client.get(f"{base}/videos/{held}/stream")).status_code == 404  # not chosen: not given
    assert await source("plex_youtube") == [file, tube]
    assert await source("plex") == [file]

    whole = await client.get(f"{base}/videos/{held}/stream")
    assert whole.status_code == 200 and whole.content == b"0123456789"
    assert whole.headers["content-type"] == "video/mp4"
    part = await client.get(f"{base}/videos/{held}/stream", headers={"Range": "bytes=0-3"})
    assert part.status_code == 206 and part.headers["content-range"] == "bytes 0-3/10"
    assert files.calls == [("c1", None), ("c1", "bytes=0-3")]
    # another extra, a film told as a trailer, a YouTube video, an odd range: refused
    for index in (v["index"] for v in videos if v["index"] != held):
        assert (await client.get(f"{base}/videos/{index}/stream")).status_code == 404
    odd = await client.get(f"{base}/videos/{held}/stream", headers={"Range": "bytes=0-3\tx"})
    assert odd.status_code == 422
    assert len(files.calls) == 2
