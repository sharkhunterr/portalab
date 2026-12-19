"""Issue 652 — the « Serveur » statistics: the libraries themselves (titles by kind and genre, what came in
over the period against the one before, the release years) and how much of them the member and the
community played."""

from datetime import timedelta
from uuid import UUID, uuid4

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media.testkit import library_record
from portalab.core.time import FixedClock
from portalab.modules.media.models import Activity, MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


async def test_the_libraries_told_by_kind_genre_additions_years_and_plays(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe", "max")
    now = clock.now()
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record(
                "m1", title="Dune", year=2021, genres=["Science-Fiction"], at=now - timedelta(days=3)
            ),
            library_record(
                "m2",
                title="Alien",
                year=1979,
                genres=["Science-Fiction", "Horreur"],
                at=now - timedelta(days=40),
            ),
            library_record("m3", title="Heat", year=1995, genres=["Crime"], at=now - timedelta(days=45)),
            library_record("m4", title="Gone", year=1999, at=now - timedelta(days=2), available=False),
            library_record("s1", kind="series", title="Andor", year=2022, at=now - timedelta(days=5)),
            library_record(
                "se1", kind="season", title="Season 1", parent="s1", position=1, at=now - timedelta(days=5)
            ),
            library_record("b1", kind="book", title="Dune", year=1965, at=now - timedelta(days=100)),
            library_record(
                "g1",
                kind="game",
                title="Zelda",
                year=1991,
                platform="Super Nintendo",
                genres=["Super Nintendo", "Aventure"],
                at=now - timedelta(days=1),
            ),
        ],
        one,
    )
    async with media.database.session() as session:
        ids = {
            title + kind: oid
            for oid, title, kind in (
                await session.execute(select(MediaObject.id, MediaObject.title, MediaObject.kind))
            ).all()
        }

    def play(user: UUID | None, work: str, kind: str = "movie") -> Activity:
        return Activity(
            service_id=one.service_id,
            ref=str(uuid4()),
            family="plex",
            priority=10,
            counted=True,
            external_user_id="1",
            kind=kind,
            title=work,
            ids={},
            started_at=now - timedelta(days=1),
            watched_s=600.0,
            received_at=now,
            user_id=user,
            work_id=ids[work + kind],
        )

    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                play(people["zoe"], "Dune"),
                play(people["zoe"], "Dune"),  # twice: one title played
                play(people["max"], "Alien"),
                play(None, "Heat"),  # nobody known: no member's
                play(people["max"], "Zelda", "game"),
            ]
        )

    await login(client, "zoe")
    answer = await client.get("/api/v1/media/insights/library", params={"period": "30d"})
    assert answer.status_code == 200, answer.text
    body = answer.json()
    # available works only: « Gone » is not, a season is no work of its own
    assert body["totals"]["titles"] == 6
    assert {k["kind"]: (k["titles"], k["added"]) for k in body["by_kind"]} == {
        "movie": (3, 1),
        "series": (1, 1),
        "book": (1, 0),
        "game": (1, 1),
    }
    assert (
        body["totals"]["added"] == 3 and body["totals"]["added_before"] == 2
    )  # Alien and Heat, the month before
    assert body["genres"][0] == {"name": "Science-Fiction", "titles": 2, "added": 1}
    assert "Super Nintendo" not in [g["name"] for g in body["genres"]]  # a console is no genre
    assert body["platforms"] == [{"name": "Super Nintendo", "titles": 1}]
    assert {y["year"]: y["titles"] for y in body["years"]} == {
        1965: 1,
        1979: 1,
        1991: 1,
        1995: 1,
        2021: 1,
        2022: 1,
    }
    assert body["added"]["unit"] == "day" and len(body["added"]["points"]) == 30
    assert sum(p["titles"] for p in body["added"]["points"]) == 3
    assert [r["title"] for r in body["recent"]] == ["Zelda", "Dune", "Andor"]
    coverage = {row["kind"]: row for row in body["coverage"]}
    assert coverage["movie"] == {"kind": "movie", "titles": 3, "me": 1, "household": None, "community": 2}
    assert coverage["game"]["me"] == 0 and coverage["game"]["community"] == 1
    assert body["totals"]["played"] == 3

    games = (await client.get("/api/v1/media/insights/library", params={"category": "games"})).json()
    assert games["totals"]["titles"] == 1 and [k["kind"] for k in games["by_kind"]] == ["game"]
    live = (await client.get("/api/v1/media/insights/library", params={"category": "live"})).json()
    assert live["totals"]["titles"] == 0 and live["by_kind"] == []
    ever = (await client.get("/api/v1/media/insights/library", params={"period": "all"})).json()
    assert ever["totals"]["added"] == 6 and ever["totals"]["added_before"] is None
    bad = await client.get("/api/v1/media/insights/library", params={"category": "../x"})
    assert bad.status_code == 422
