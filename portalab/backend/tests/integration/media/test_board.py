"""Issue 671 — the administrators' dashboard, its media part: what plays now with who and on what, stopping
it, the whole history page by page with its filters, one play in full, what each member is in the middle of —
for media managers only."""

from datetime import timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.media import PLAYBACK_CONTROL
from portalab.capabilities.media.testkit import FakeControl, library_record
from portalab.modules.media.models import Activity, MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.privacy.conftest import NOW

pytestmark = pytest.mark.integration

A = "/api/v1/admin/media"


async def library(media: MediaHarness) -> dict[str, UUID]:
    one = media.service(1, "plex")
    await media.module.library.upsert(
        [
            library_record("m1", kind="movie", title="Heat", year=1995, duration_s=6000),
            library_record("s1", kind="series", title="Dark", year=2017),
            library_record("se1", kind="season", title="Season 1", parent="s1", position=1),
            library_record("e1", kind="episode", title="Secrets", parent="se1", position=1),
            library_record("e2", kind="episode", title="Lies", parent="se1", position=2),
        ],
        one,
    )
    async with media.database.session() as session:
        rows = (await session.execute(select(MediaObject.title, MediaObject.id))).all()
        return {title: object_id for title, object_id in rows}


def activity(user: UUID | None, title: str, hours: float, **more: Any) -> Activity:
    values: dict[str, Any] = {
        "id": uuid4(),
        "service_id": UUID(int=1),
        "ref": f"r{uuid4().hex}",
        "priority": 1,
        "counted": True,
        "external_user_id": "42",
        "user_id": user,
        "kind": "movie",
        "title": title,
        "ids": {},
        "started_at": NOW - timedelta(hours=hours),
        "watched_s": 600.0,
        "duration_s": 6000.0,
        "progress": 0.1,
        "device": "Living room",
        "platform": "Android",
        "stream": "direct",
        "quality": "1080p",
        "received_at": NOW,
    }
    return Activity(**{**values, **more})


async def test_playing_now_and_stopping_it(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "alex", admin="root")
    await library(media)
    plex = media.service(1, "plex")
    link = await media.module.links.claim(people["alex"], plex.service_id, "alex@plex")
    await media.module.links.verify(None, link.id, None)
    server = media.playback(plex)
    control = media.provide(PLAYBACK_CONTROL, plex, FakeControl(server))
    server.play(
        "7",
        external_user_id="alex@plex",
        item_external_id="e2",
        kind="episode",
        title="Dark",
        position_s=600,
        duration_s=3000,
        device="TV",
    )
    server.play("8", external_user_id="stranger", kind="movie", title="Elsewhere", duration_s=100)
    await media.module.poller.tick()

    await login(client, "alex")
    assert (await client.get(f"{A}/playing")).status_code == 403
    await login(client, "root")
    rows = {r["title"]: r for r in (await client.get(f"{A}/playing")).json()}
    dark = rows["Dark"]
    assert (dark["member"], dark["episode"], dark["subtitle"]) == ("alex", "S01E02", "Lies")
    assert (dark["device"], dark["progress"], dark["stoppable"]) == ("TV", 0.2, True)
    assert (rows["Elsewhere"]["member"], rows["Elsewhere"]["account"]) == (None, "stranger")

    stop = f"{A}/playing/stop"
    control.allowed = False  # a Plex without its Pass
    refused = await client.post(stop, json={"key": dark["key"]})
    assert refused.status_code == 409 and refused.json()["code"] == "media.play_stop_refused"
    control.allowed = True
    done = await client.post(stop, json={"key": dark["key"], "reason": "Maintenance"})
    assert done.status_code == 204, done.text
    assert control.reasons == ["Maintenance"] and "7" not in server.sessions
    gone = await client.post(stop, json={"key": dark["key"]})
    assert gone.status_code == 404 and gone.json()["code"] == "media.play_over"
    assert (await client.post(stop, json={"key": "nope"})).status_code == 404


async def test_the_history_page_by_page(app: FastAPI, client: httpx.AsyncClient, media: MediaHarness) -> None:
    people = await users(app, media, "alex", "sam", admin="root")
    ids = await library(media)
    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                activity(people["alex"], "Heat", 1, object_id=ids["Heat"], work_id=ids["Heat"]),
                activity(people["sam"], "Heat", 2, object_id=ids["Heat"], work_id=ids["Heat"]),
                activity(
                    people["alex"],
                    "Lies",
                    3,
                    kind="episode",
                    parent_title="Dark",
                    object_id=ids["Lies"],
                    work_id=ids["Dark"],
                ),
                activity(None, "100% Wolf", 4),
                activity(people["alex"], "Heat", 1, counted=False),  # the same play told by another source
                activity(people["alex"], "Long ago", 24 * 60),
            ]
        )
    await login(client, "alex")
    assert (await client.get(f"{A}/plays")).status_code == 403
    await login(client, "root")

    async def titles(**query: Any) -> list[str]:
        answer = await client.get(f"{A}/plays", params=query)
        assert answer.status_code == 200, answer.text
        return [item["title"] for item in answer.json()["items"]]

    first = (await client.get(f"{A}/plays", params={"limit": 2})).json()
    assert [(i["title"], i["member"]) for i in first["items"]] == [("Heat", "alex"), ("Heat", "sam")]
    assert first["totals"] == {"plays": 4, "seconds": 2400.0, "titles": 3, "members": 2}
    after = (await client.get(f"{A}/plays", params={"limit": 2, "cursor": first["next_cursor"]})).json()
    assert [i["title"] for i in after["items"]] == ["Lies", "100% Wolf"]
    assert after["totals"] is None and after["next_cursor"] is None
    assert after["items"][0]["episode"] == "S01E02" and after["items"][0]["parent_title"] == "Dark"

    assert await titles(user_id=str(people["sam"])) == ["Heat"]
    assert await titles(unknown=True) == ["100% Wolf"]
    assert await titles(category="series") == ["Lies"]
    assert await titles(q="dark") == ["Lies"]
    assert await titles(q="0%") == ["100% Wolf"]  # the text itself, never a pattern
    assert len(await titles(period="all")) == 5
    assert len(await titles(cursor="broken")) == 4

    last = (await client.get(f"{A}/last-plays")).json()  # one per member, the latest
    assert [(p["member"], p["title"], p["id"]) for p in last] == [
        (i["member"], i["title"], i["id"]) for i in first["items"]
    ]

    detail = (await client.get(f"{A}/plays/{first['items'][0]['id']}")).json()
    assert (detail["device"], detail["quality"], detail["stream"]) == ("Living room", "1080p", "direct")
    assert [other["member"] for other in detail["others"]] == ["sam"]
    assert (await client.get(f"{A}/plays/{uuid4()}")).status_code == 404


async def test_what_members_are_in_the_middle_of(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "alex", admin="root")
    ids = await library(media)
    dark = {"kind": "episode", "parent_title": "Dark", "work_id": ids["Dark"]}
    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                activity(people["alex"], "Secrets", 30, progress=1.0, object_id=ids["Secrets"], **dark),
                activity(people["alex"], "Lies", 2, progress=1.0, object_id=ids["Lies"], **dark),
                activity(people["alex"], "Heat", 5, progress=0.4, work_id=ids["Heat"]),
                activity(people["alex"], "Finished", 6, progress=0.99),
                activity(people["alex"], "Barely opened", 7, progress=0.01),
                activity(None, "Nobody's", 1, progress=0.5),
            ]
        )
    await login(client, "root")
    rows = (await client.get(f"{A}/under-way")).json()
    assert [(r["title"], r["kind"], r["episode"], r["plays"]) for r in rows] == [
        ("Dark", "series", "S01E02", 2),
        ("Heat", "movie", None, 1),
    ]
    assert {r["member"] for r in rows} == {"alex"}
