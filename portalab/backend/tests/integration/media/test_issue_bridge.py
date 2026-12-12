"""#619 — Media's side of the problems kept in step with Seerr: a service's title is the library title with
the same strong id and kind (a film and a series may share a TMDB number); a library title is known there by
its series when it is an episode (with the season and episode); an account is a member only once linked and
verified, both ways."""

from datetime import UTC, datetime
from uuid import uuid4

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media import ISSUE_BRIDGE
from portalab.capabilities.media.testkit import library_record
from portalab.modules.media.models import MediaObject, UserLink
from tests.integration.media.conftest import MediaHarness, users


async def test_titles_and_accounts_both_ways(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "jeremie", "thibaut")
    one = media.service(1)
    await media.module.library.upsert(
        [
            library_record("m", title="Alien", kind="movie", ids={"tmdb": "348"}),
            library_record("s", title="Alien: Earth", kind="series", ids={"tmdb": "157239", "tvdb": "999"}),
        ],
        one,
    )
    bridge = media.module.capabilities.system_providers(ISSUE_BRIDGE)[0].provider
    now = datetime(2026, 12, 1, tzinfo=UTC)
    async with media.database.unit_of_work() as uow:
        objects = {o.title: o for o in (await uow.session.execute(select(MediaObject))).scalars()}
        season = MediaObject(
            id=uuid4(),
            kind="season",
            title="Season 1",
            sort_title="season 1",
            parent_id=objects["Alien: Earth"].id,
            position=1,
            status="active",
            available=True,
            effective={},
            field_provenance={},
            first_seen_at=now,
            created_at=now,
            updated_at=now,
        )
        episode = MediaObject(
            id=uuid4(),
            kind="episode",
            title="Neverland",
            sort_title="neverland",
            parent_id=season.id,
            position=3,
            status="active",
            available=True,
            effective={},
            field_provenance={},
            first_seen_at=now,
            created_at=now,
            updated_at=now,
        )
        uow.session.add_all([season, episode])
        service = uuid4()
        uow.session.add_all(
            [
                UserLink(
                    user_id=people["jeremie"],
                    service_id=service,
                    external_user_id="7",
                    verified=True,
                    created_at=now,
                ),
                UserLink(
                    user_id=people["thibaut"],
                    service_id=service,
                    external_user_id="8",
                    verified=False,
                    created_at=now,
                ),
            ]
        )

    alien = await bridge.title_of("movie", {"tmdb": "348"})
    assert alien is not None and alien.title == "Alien" and alien.ids["portalab"] == str(objects["Alien"].id)
    assert await bridge.title_of("series", {"tmdb": "348"}) is None  # same number, another kind
    assert await bridge.title_of("movie", {"tmdb": "1"}) is None

    sheet = await bridge.ids_of(episode.id)
    assert sheet is not None and sheet.kind == "series" and sheet.title == "Alien: Earth"
    assert sheet.ids == {"tmdb": "157239", "tvdb": "999"} and (sheet.season, sheet.episode) == (1, 3)
    film = await bridge.ids_of(objects["Alien"].id)
    assert film is not None and film.ids == {"tmdb": "348"} and (film.season, film.episode) == (0, 0)
    assert await bridge.ids_of(uuid4()) is None

    assert await bridge.member_of(service, "7") == people["jeremie"]
    assert await bridge.member_of(service, "8") is None  # not verified
    assert await bridge.account_of(service, people["jeremie"]) == "7"
    assert await bridge.account_of(service, people["thibaut"]) is None
