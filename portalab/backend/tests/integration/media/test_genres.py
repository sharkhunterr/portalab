"""Issue 620 — « Discover »'s genres: one vocabulary over every kind (« Comédie », « Comedy » and « Humour »
one genre; « Science-Fiction & Fantastique » two; a game's platform none), each with its count, its kinds and
a few posters of every kind in turn; the library filtered on one of them; a list seen whole (« See all »)."""

from uuid import uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media.testkit import library_record
from portalab.core.authz_port import Principal
from portalab.modules.media.discovery.genres import keys_of
from portalab.modules.media.models import Image, MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.media.test_charts import _library as _charted
from tests.integration.privacy.conftest import NOW

pytestmark = pytest.mark.integration


def test_a_library_s_genre_names_read_as_the_genres() -> None:
    assert keys_of("Comédie") == keys_of("Comedy") == keys_of("Humour") == {"comedy"}
    assert keys_of("Science-Fiction & Fantastique") == {"scifi", "fantasy"}
    assert keys_of("Action & Adventure") == {"action", "adventure"}
    assert keys_of("Shoot'em Up / Vertical") == {"shooter"}
    assert keys_of("Racing, Driving") == {"racing"}
    assert keys_of("Role-playing (RPG)") == {"rpg"}
    assert keys_of("Atari 2600") == keys_of("Nintendo Entertainment System") == set()


async def _library(media: MediaHarness) -> dict[str, str]:
    one = media.service(1)
    media.library(one)
    game = {"kind": "game"}
    await media.module.library.upsert(
        [
            library_record("m1", title="Le Dîner de cons", year=1998, genres=["Comédie"]),
            library_record("m2", title="Airplane!", year=1980, genres=["Comedy"]),
            library_record(
                "m3", title="Alien", year=1979, genres=["Science-Fiction & Fantastique", "Horreur"]
            ),
            library_record("s1", kind="series", title="Kaamelott", genres=["Comédie", "Histoire"]),
            library_record(
                "b1", kind="book", title="Astérix le Gaulois", genres=["Humour", "Bande Dessinée"]
            ),
            library_record("g1", title="Pitfall!", genres=["Atari 2600", "Platform"], **game),
            library_record(
                "g2", title="Super Mario Bros.", genres=["Nintendo Entertainment System", "Platform"], **game
            ),
            library_record("g3", title="Sonic", genres=["Sega Mega Drive/Genesis", "Platformer"], **game),
            library_record("g4", title="R-Type", genres=["Atari 2600", "Shoot'em Up / Horizontal"], **game),
        ],
        one,
    )
    async with media.database.unit_of_work() as uow:
        ids = {o.title: o.id for o in (await uow.session.execute(select(MediaObject))).scalars()}
        for title in (
            "Le Dîner de cons",
            "Airplane!",
            "Kaamelott",
            "Astérix le Gaulois",
            "Pitfall!",
            "Sonic",
        ):
            uow.session.add(
                Image(
                    object_id=ids[title],
                    role="poster",
                    blob_key=str(uuid4()),
                    content_hash="x" * 64,
                    source_ref=title,
                    created_at=NOW,
                )
            )
    return {title: str(i) for title, i in ids.items()}


async def test_the_genres_over_every_kind_with_their_posters(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    ids = await _library(media)
    await users(app, media, "zoe")
    await login(client, "zoe")
    answer = await client.get("/api/v1/media/genres")
    assert answer.status_code == 200, answer.text
    tiles = {tile["key"]: tile for tile in answer.json()["items"]}
    # three titles at least make a genre: a platform (« Atari 2600 ») is none, nor one film's science fiction
    assert set(tiles) == {"comedy", "platform"}
    comedy = tiles["comedy"]
    assert comedy["count"] == 4 and comedy["kinds"] == {"movie": 2, "series": 1, "book": 1}
    # its posters a kind after the other, the most numerous kind first; a title without a poster never shown
    kinds = [s["kind"] for s in comedy["shown"]]
    assert kinds[0] == "movie" and set(kinds[:3]) == {"movie", "series", "book"}
    assert {s["id"] for s in comedy["shown"]} <= {
        ids["Le Dîner de cons"],
        ids["Airplane!"],
        ids["Kaamelott"],
        ids["Astérix le Gaulois"],
    }
    assert all(s["image_id"] for s in comedy["shown"])
    assert {s["title"] for s in tiles["platform"]["shown"]} == {"Pitfall!", "Sonic"}
    # the films and series weigh as much as the many games: comedy first
    assert answer.json()["items"][0]["key"] == "comedy"
    # one kind's
    games = (await client.get("/api/v1/media/genres", params={"kind": "game"})).json()["items"]
    assert [g["key"] for g in games] == ["platform"] and games[0]["count"] == 3
    assert (await client.get("/api/v1/media/genres", params={"kind": "music"})).status_code == 422


async def test_the_library_filtered_on_a_genre(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await _library(media)
    await users(app, media, "zoe")
    await login(client, "zoe")

    async def titles(**params: str) -> set[str]:
        page = (await client.get("/api/v1/media", params={"limit": "50", **params})).json()
        return {item["title"] for item in page["items"]}

    assert await titles(genre="comedy") == {
        "Le Dîner de cons",
        "Airplane!",
        "Kaamelott",
        "Astérix le Gaulois",
    }
    assert await titles(genre="comedy", kind="movie") == {"Le Dîner de cons", "Airplane!"}
    assert await titles(genre="platform") == {"Pitfall!", "Super Mario Bros.", "Sonic"}
    # the library's own word, as before
    assert await titles(genre="Comédie") == {"Le Dîner de cons", "Kaamelott"}
    assert await titles(genre="Atari 2600") == {"Pitfall!", "R-Type"}


async def test_a_profile_sees_the_genres_of_what_it_may_see(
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
    # the unrated films and series are kept from a child: no comedy of four titles, no poster of them
    tiles = (await client.get("/api/v1/media/genres")).json()["items"]
    shown = {s["title"] for tile in tiles for s in tile["shown"]}
    assert not shown & {"Le Dîner de cons", "Airplane!", "Kaamelott"}


async def test_a_list_seen_whole(app: FastAPI, client: httpx.AsyncClient, media: MediaHarness) -> None:
    await _charted(media)
    await users(app, media, "zoe")
    await login(client, "zoe")
    rail = (await client.get("/api/v1/media/charts/trending", params={"kind": "movie", "limit": 2})).json()
    assert [i["title"] for i in rail["items"]] == ["Interstellar", "Avengers : Doomsday"]
    whole = await client.get("/api/v1/media/charts/trending", params={"kind": "all", "limit": 60})
    assert whole.status_code == 200 and len(whole.json()["items"]) == 5
    too_many = await client.get("/api/v1/media/charts/trending", params={"kind": "movie", "limit": 61})
    assert too_many.status_code == 422
