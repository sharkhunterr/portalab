"""Issue 666 — the journey of a series here in part: partially available, with what is missing and the dates
of what is to come; a season of it tells its own."""

from datetime import timedelta
from typing import Any

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media import ACQUISITION, SourceAcquisition, SourceEpisode
from portalab.capabilities.media.testkit import library_record
from portalab.core.time import FixedClock
from portalab.modules.media.models import MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


class _Sonarr:
    def __init__(self, episodes: tuple[SourceEpisode, ...]) -> None:
        self.episodes = episodes

    async def status(self, kind: str, ids: dict[str, str]) -> SourceAcquisition | None:
        return SourceAcquisition(
            service_name="Sonarr",
            tracked=True,
            monitored=True,
            has_file=True,
            status="continuing",
            files=1,
            expected=2,
            episodes=self.episodes,
        )

    async def search(self, kind: str, ids: dict[str, str]) -> list[Any]:
        return []


async def test_a_series_partially_available(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    await users(app, media, "zoe")
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("s1", kind="series", title="Dark", year=2017, ids={"tvdb": "334824"}),
            library_record("se1", kind="season", title="Dark S1", parent="s1", position=1),
            library_record("e1", kind="episode", title="Secrets", parent="se1", position=1),
            library_record("e2", kind="episode", title="Lies", parent="se1", position=2),
            library_record("se2", kind="season", title="Dark S2", parent="s1", position=2),
            library_record("f1", kind="episode", title="Beginnings", parent="se2", position=1),
            library_record("f2", kind="episode", title="Away", parent="se2", position=2, available=False),
        ],
        one,
    )
    now = clock.now()
    sonarr = _Sonarr(
        (
            SourceEpisode(1, 1, "Secrets", now - timedelta(days=90), True),
            SourceEpisode(1, 2, "Lies", now - timedelta(days=80)),  # not downloaded by Sonarr, yet here
            SourceEpisode(2, 1, "Beginnings", now - timedelta(days=9), True),
            SourceEpisode(2, 2, "Away", now - timedelta(days=2)),
            SourceEpisode(2, 3, "Ghosts", now + timedelta(days=5)),
        )
    )
    media.provide(ACQUISITION, media.service(4, "sonarr"), sonarr)
    async with media.database.session() as session:
        ids = {t: i for t, i in (await session.execute(select(MediaObject.title, MediaObject.id))).all()}
    await login(client, "zoe")

    async def journey(title: str) -> dict[str, Any]:
        answer = await client.get(f"/api/v1/media/{ids[title]}/journey")
        assert answer.status_code == 200, answer.text
        return dict(answer.json())

    body = await journey("Dark")
    found = body["episodes"]
    assert (found["here"], found["total"], found["partial"], found["missing_count"]) == (3, 5, True, 1)
    assert [(e["season"], e["episode"], e["title"]) for e in found["missing"]] == [(2, 2, "Away")]
    [ghosts] = found["coming"]
    assert ghosts["title"] == "Ghosts" and ghosts["at"].startswith(
        (now + timedelta(days=5)).date().isoformat()
    )
    step = body["steps"][-1]
    assert (step["key"], step["detail"], step["files"], step["expected"]) == ("available", "partial", 3, 5)

    first, second = (await journey("Dark S1"))["episodes"], (await journey("Dark S2"))["episodes"]
    assert (first["here"], first["total"], first["partial"]) == (2, 2, False)
    assert (second["here"], second["total"], second["partial"]) == (1, 3, True)
    assert (await journey("Secrets"))["episodes"] is None  # an episode is here, or not

    sonarr.episodes = ()  # Sonarr did not tell its episodes: the journey as before
    plain = await journey("Dark")
    assert plain["episodes"] is None and "detail" not in plain["steps"][-1]
    assert plain["steps"][-1]["expected"] == 2
