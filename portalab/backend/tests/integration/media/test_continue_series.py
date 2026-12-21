"""Issue 659 — « continue » holds a series once: of its episodes begun and not finished, the one touched
last, told as its series (its name, its poster, « S01E02 »), its own id kept so that it is the one resumed."""

from datetime import UTC, datetime, timedelta

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media.testkit import library_record
from portalab.modules.media.models import MediaObject, UserProgress
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


async def test_a_series_once_in_continue(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "alex")
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("m1", kind="movie", title="Heat", year=1995),
            library_record("s1", kind="series", title="Dark", year=2017),
            library_record("se1", kind="season", title="Season 1", parent="s1", position=1),
            library_record("e1", kind="episode", title="Secrets", parent="se1", position=1),
            library_record("e2", kind="episode", title="Lies", parent="se1", position=2),
            library_record("e3", kind="episode", title="Past and Present", parent="se1", position=3),
        ],
        one,
    )
    now = datetime(2026, 12, 1, 20, tzinfo=UTC)
    async with media.database.unit_of_work() as uow:
        ids = {t: i for t, i in (await uow.session.execute(select(MediaObject.title, MediaObject.id))).all()}
        # three episodes begun, the second touched last; the film in between
        for title, hours in (("Secrets", 4), ("Heat", 2), ("Past and Present", 3), ("Lies", 1)):
            uow.session.add(
                UserProgress(
                    user_id=people["alex"],
                    object_id=ids[title],
                    resume_position_s=600.0,
                    percent=0.3,
                    state="in_progress",
                    last_occurred_at=now - timedelta(hours=hours),
                )
            )
    await login(client, "alex")

    answer = await client.get("/api/v1/media/discovery/continue")
    assert answer.status_code == 200, answer.text
    items = answer.json()["items"]
    assert [(i["title"], i["episode"]) for i in items] == [("Dark", "S01E02"), ("Heat", None)]
    assert items[0]["id"] == str(ids["Lies"])  # the episode is what one resumes
    assert items[0]["year"] == 2017

    series = (await client.get("/api/v1/media/discovery/continue?kind=series")).json()["items"]
    assert [(i["title"], i["episode"]) for i in series] == [("Dark", "S01E02")]
