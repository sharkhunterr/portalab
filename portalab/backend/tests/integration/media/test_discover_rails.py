"""Issue 629 — « Discover »'s rails made for the member, through the API: a followed person's titles not seen
yet, what is popular here (two members at least), none of it someone else's; and a list's rail with what the
member saw last, the streaming platforms of the moment and their lists."""

from collections.abc import Sequence
from datetime import timedelta
from uuid import UUID, uuid4

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media import CHARTS, ChartEntry
from portalab.capabilities.media.testkit import library_record
from portalab.core.time import FixedClock
from portalab.modules.media.models import Activity, MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.media.test_charts import _guarded

NOLAN = ("Inception", "Interstellar", "Tenet", "Dunkerque", "Le Prestige")


async def _library(media: MediaHarness) -> dict[str, UUID]:
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            *(
                library_record(f"n{n}", title=title, year=2000 + n, genres=["Science-Fiction"],
                               directors=["Christopher Nolan"], ids={"tmdb": str(100 + n)})
                for n, title in enumerate(NOLAN)
            ),
            library_record("r1", title="Love Actually", year=2003, genres=["Romance"], ids={"tmdb": "200"}),
        ],
        one,
    )  # fmt: skip
    async with media.database.session() as session:
        return {t: i for t, i in (await session.execute(select(MediaObject.title, MediaObject.id))).all()}


async def _watched(media: MediaHarness, clock: FixedClock, user: UUID, work: UUID) -> None:
    async with media.database.unit_of_work() as uow:
        uow.session.add(
            Activity(
                service_id=media.service(2, "tautulli").service_id,
                ref=str(uuid4()),
                family="plex",
                priority=20,
                counted=True,
                external_user_id=str(user),
                user_id=user,
                kind="movie",
                title="",
                object_id=work,
                work_id=work,
                ids={},
                started_at=clock.now() - timedelta(days=3),
                watched_s=7000.0,
                duration_s=7200.0,
                progress=1.0,
                received_at=clock.now(),
            )
        )


async def test_my_rails_from_what_i_follow_and_what_is_watched_here(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe", "alex")
    ids = await _library(media)
    await media.module.feed.follow(people["zoe"], "person", "Christopher Nolan")
    for title in ("Inception", "Interstellar", "Tenet"):
        await _watched(media, clock, people["alex"], ids[title])
    for title in ("Inception", "Interstellar", "Tenet"):
        await _watched(media, clock, people["zoe"], ids[title])

    await login(client, "zoe")
    rails = (await client.get("/api/v1/me/media/discover/rails")).json()["items"]
    by_type = {r["type"]: r for r in rails}
    # two Nolan films not seen yet: too few for the rail of a person I follow
    assert "person" not in by_type
    here = by_type["server"]
    assert here["slot"] == "middle"
    assert {c["title"] for c in here["items"]} == {"Inception", "Interstellar", "Tenet"}
    # science fiction is what is watched here now — but two of it left to see is too few for me
    assert "hot" not in by_type

    # léo saw nothing and follows Christopher Nolan: his five films — his own rail, nobody else's
    leo = (await users(app, media, "leo"))["leo"]
    await media.module.feed.follow(leo, "person", "Christopher Nolan")
    await login(client, "leo")
    mine = (await client.get("/api/v1/me/media/discover/rails", params={"kind": "movie"})).json()["items"]
    nolan = next(r for r in mine if r["type"] == "person")
    assert nolan["name"] == "Christopher Nolan" and nolan["slot"] == "top"
    assert {c["title"] for c in nolan["items"]} == set(NOLAN)
    hot = next(r for r in mine if r["type"] == "hot")
    assert hot["name"] == "scifi" and {c["title"] for c in hot["items"]} == set(NOLAN)
    await login(client, "alex")
    alex = (await client.get("/api/v1/me/media/discover/rails")).json()["items"]
    assert "person" not in {r["type"] for r in alex}
    assert (await client.get("/api/v1/me/media/discover/rails", params={"kind": "book"})).json()[
        "items"
    ] == []
    assert (await client.get("/api/v1/me/media/discover/rails", params={"kind": "nope"})).status_code == 422


class _Platforms:
    def __init__(self) -> None:
        self.asked: list[tuple[str, str, str | None]] = []

    def kinds(self) -> Sequence[str]:
        return ("movie", "series")

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        self.asked.append((kind, name, theme))
        if kind != "movie":
            return []
        return [ChartEntry("movie", title, {"tmdb": str(100 + n)}) for n, title in enumerate(NOLAN)]


async def test_a_list_s_rail_tells_what_i_saw_last_and_the_platforms_lists(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe")
    ids = await _library(media)
    platforms = _Platforms()
    media.provide(CHARTS, media.service(7, "tmdb"), _guarded(platforms))
    await _watched(media, clock, people["zoe"], ids["Inception"])
    await login(client, "zoe")
    rail = (await client.get("/api/v1/media/charts/popular", params={"kind": "movie"})).json()["items"]
    assert len(rail) == 5 and rail[-1]["title"] == "Inception"  # what I saw, last
    # a ranking keeps its order
    ranked = (await client.get("/api/v1/media/charts/trending", params={"kind": "movie"})).json()["items"]
    assert [i["title"] for i in ranked] == list(NOLAN)
    overview = (await client.get("/api/v1/media/charts")).json()
    assert overview["country"] == "US" and len(overview["platforms"]) == 2
    theme = f"{overview['platforms'][0]}:US"
    told = (
        await client.get("/api/v1/media/charts/provider", params={"kind": "movie", "theme": theme})
    ).json()
    assert told["theme"] == theme and len(told["items"]) == 5
    assert ("movie", "provider", theme) in platforms.asked
    for wrong in ("netflix", "netflix:us", "christmas", "a" * 20 + ":US"):
        answer = await client.get("/api/v1/media/charts/provider", params={"theme": wrong})
        assert answer.status_code == 422 or answer.json()["items"] == []
    assert (await client.get("/api/v1/media/charts/provider", params={"theme": "hulu:US"})).json()[
        "items"
    ] == []
