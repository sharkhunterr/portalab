"""Issue 549 — « Discover »'s lists: a database's trending, popular, timeless and seasonal works of each kind,
crossed with the library — its titles first (its cards: watch, read or play now), found by their ids (a book
also by its title in the member's language, by one of its authors), the others with their poster and sheet
to ask for them; every kind in turn for « all »; a list kept a while; the season's theme; a household
profile with restrictions told the library's titles only."""

from collections.abc import Sequence
from typing import Any
from uuid import UUID

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.isolation import IsolationPolicy, ProviderGuard
from portalab.capabilities.media import CHARTS, ChartEntry, ChartsProvider
from portalab.capabilities.media.testkit import library_record
from portalab.core.authz_port import Principal
from portalab.modules.connectors.breaker.breaker import CircuitBreaker
from portalab.modules.connectors.services.providers import guarded_provider
from portalab.modules.media.discovery.charts import season
from portalab.modules.media.models import MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


class _Films:
    def __init__(self) -> None:
        self.asked: list[tuple[str, str, str, str | None]] = []

    def kinds(self) -> Sequence[str]:
        return ("movie", "series")

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        self.asked.append((kind, name, language, theme))
        if kind != "movie":
            return []
        if name == "theme":
            return [ChartEntry("movie", "Le Grinch", {"tmdb": "8871"}, 2000, "/grinch.jpg")]
        return [
            ChartEntry("movie", "Avengers : Doomsday", {"tmdb": "1003596"}, 2026, "/doom.jpg"),
            ChartEntry("movie", "Interstellar", {"tmdb": "157336"}, 2014, "/inter.jpg"),
            ChartEntry("movie", "Clayface", {"tmdb": "1400940"}, 2026, None),
        ]


class _Books:
    def kinds(self) -> Sequence[str]:
        return ("book",)

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        return [
            ChartEntry(
                "book",
                "Un chant de Noël",
                {"hardcover": "999596"},
                1843,
                "/edition/1/carol.jpg",
                ("Charles Dickens",),
                ("A Christmas Carol",),
            ),
            ChartEntry(
                "book", "Dune", {"hardcover": "312460"}, 1965, "/edition/2/dune.jpg", ("Frank Herbert",)
            ),
        ]


def _guarded(inner: Any) -> Any:
    return guarded_provider(
        inner,
        ChartsProvider,
        capability=CHARTS,
        guard=ProviderGuard(source_system="test", policy=IsolationPolicy(max_retries=0)),
        breaker=CircuitBreaker(threshold=2, open_seconds=30),
        usable=lambda: True,
    )


async def _library(media: MediaHarness) -> tuple[_Films, str, str]:
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("m1", title="Interstellar", year=2014, ids={"tmdb": "157336"}),
            library_record("m2", title="Le Grinch", year=2000, ids={"tmdb": "8871"}),
            # found by its title in French, by its author — the library has no Hardcover id for it
            library_record("b1", kind="book", title="Un chant de Noël", authors=["Charles Dickens"]),
            # the same title by someone else is not that book
            library_record("b2", kind="book", title="Dune", authors=["Someone Else"]),
        ],
        one,
    )
    films, books = _Films(), _Books()
    tmdb, hardcover = media.service(7, "tmdb"), media.service(8, "hardcover")
    media.provide(CHARTS, tmdb, _guarded(films))
    media.provide(CHARTS, hardcover, _guarded(books))
    return films, str(tmdb.service_id), str(hardcover.service_id)


async def _id(media: MediaHarness, title: str, kind: str = "movie") -> str:
    async with media.database.session() as session:
        found: UUID = (
            await session.execute(
                select(MediaObject.id).where(MediaObject.title == title, MediaObject.kind == kind)
            )
        ).scalar_one()
    return str(found)


async def test_the_library_s_titles_first_then_those_to_ask_for(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    films, tmdb, _ = await _library(media)
    await users(app, media, "zoe")
    await login(client, "zoe")
    answer = await client.get("/api/v1/media/charts/trending", params={"kind": "movie"})
    assert answer.status_code == 200, answer.text
    items = answer.json()["items"]
    assert [i["title"] for i in items] == ["Interstellar", "Avengers : Doomsday", "Clayface"]
    assert items[0]["card"]["id"] == await _id(media, "Interstellar") and items[0]["route"] is None
    assert items[1]["card"] is None and items[1]["route"] == "/media/discover/movie/1003596"
    assert items[1]["poster"] == "/api/v1/media/metadata-images?ref=%2Fdoom.jpg&size=w342"
    assert items[2]["poster"] is None
    # kept: asked once
    await client.get("/api/v1/media/charts/trending", params={"kind": "movie"})
    assert [a for a in films.asked if a[:2] == ("movie", "trending")] == [("movie", "trending", "en", None)]
    assert tmdb


async def test_books_found_by_their_title_and_author(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    _, _, hardcover = await _library(media)
    await users(app, media, "zoe")
    await login(client, "zoe")
    items = (await client.get("/api/v1/media/charts/popular", params={"kind": "book"})).json()["items"]
    assert [(i["title"], i["card"] is not None) for i in items] == [
        ("Un chant de Noël", True),
        ("Dune", False),
    ]
    assert items[0]["card"]["id"] == await _id(media, "Un chant de Noël", "book")
    assert items[1]["route"] == f"/media/book?service={hardcover}&ref=312460"
    assert items[1]["creators"] == ["Frank Herbert"]
    # the library has no audiobook of them: an audiobook list tells the library's only
    audio = (await client.get("/api/v1/media/charts/popular", params={"kind": "audiobook"})).json()
    assert audio["items"] == []


async def test_every_kind_in_turn_and_the_season(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    films, _, _ = await _library(media)
    await users(app, media, "zoe")
    await login(client, "zoe")
    mixed = (await client.get("/api/v1/media/charts/trending")).json()["items"]
    # the library's titles first, a kind each in turn
    assert [(i["kind"], i["card"] is not None) for i in mixed][:2] == [("movie", True), ("book", True)]
    themed = (
        await client.get("/api/v1/media/charts/theme", params={"theme": "christmas", "kind": "movie"})
    ).json()
    assert themed["theme"] == "christmas" and [i["title"] for i in themed["items"]] == ["Le Grinch"]
    assert ("movie", "theme", "en", "christmas") in films.asked
    assert (await client.get("/api/v1/media/charts/theme", params={"theme": "easter"})).status_code == 422
    assert (await client.get("/api/v1/media/charts/latest")).status_code == 422
    # issue 659: several kinds at once, each once; never an unknown one
    some = (await client.get("/api/v1/media/charts/trending", params={"kind": "book,movie,book"})).json()
    assert {i["kind"] for i in some["items"]} <= {"movie", "book"} and some["items"]
    for wrong in ("movie,", "movie,comic", "all,movie"):
        answer = await client.get("/api/v1/media/charts/trending", params={"kind": wrong})
        assert answer.status_code == 422, wrong
    overview = (await client.get("/api/v1/media/charts")).json()
    assert set(overview["kinds"]) == {"movie", "series", "book", "audiobook"}


def test_the_seasons() -> None:
    from datetime import date

    assert season(date(2026, 12, 6)) == "christmas"
    assert season(date(2026, 11, 19)) is None
    assert season(date(2026, 10, 31)) == "halloween"
    assert season(date(2026, 2, 14)) == "valentine"
    assert season(date(2026, 7, 14)) == "summer"
    assert season(date(2026, 4, 1)) is None


async def test_a_restricted_profile_is_told_the_library_s_titles_only(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await _library(media)
    people = await users(app, media, "zoe")
    created = await app.state.household_module.service.create(
        Principal(user_id=people["zoe"]), display_name="Léa", kind="child", color=None, pin=None
    )
    await login(client, "zoe")
    switched = await client.post("/api/v1/household/switch", json={"user_id": str(created["id"])})
    assert switched.status_code == 200
    items = (await client.get("/api/v1/media/charts/trending", params={"kind": "movie"})).json()["items"]
    # the films to ask for are not told; the library's — unrated, kept from a child — neither
    assert [i["title"] for i in items if i["card"] is None] == []
    assert "Avengers : Doomsday" not in [i["title"] for i in items]
