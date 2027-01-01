"""Issue 682 — from where and with what the members watch: the places without any address stored, the member's
own devices, « À surveiller » with and without Tracearr, the disk their requests take and a member next to
the others."""

from collections.abc import Mapping, Sequence
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import select, text

from portalab.capabilities.health import INFRA_HOST, HostReport, Usage
from portalab.capabilities.media import ACTIVITY_HISTORY, ActivityPage, SourceActivity
from portalab.capabilities.media.playing import PLAYBACK_DETAILS, PLAYED_DETAILS, Place, PlayDetails
from portalab.capabilities.media.testkit import library_record
from portalab.capabilities.media.watch import WATCH_ALERTS, AccountTrust, WatchAlert, WatchFact
from portalab.core.authz_port import Principal
from portalab.modules.media.attention import DevicesAttention
from portalab.modules.media.models import (
    Activity,
    AddressPlace,
    MediaObject,
    MediaRequest,
    OriginCursor,
    PlayOrigin,
)
from portalab.modules.media.participant import MediaParticipant
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.media.test_board import activity
from tests.integration.privacy.conftest import NOW

pytestmark = pytest.mark.integration

A, ME, STATS = "/api/v1/admin/media", "/api/v1/me/media", "/api/v1/media/insights"
LYON, MADRID, HOME = "81.2.69.142", "81.2.69.160", "192.168.1.20"
GB = 1024**3


class FakeTautulli:
    """A history that tells each play's address, and where the addresses are."""

    def __init__(self, *plays: SourceActivity) -> None:
        self.plays = list(plays)
        self.placed: list[str] = []
        self.pages = 0

    async def history(self, *, since: datetime | None, cursor: str | None) -> ActivityPage:
        self.pages += 1
        return ActivityPage(items=[p for p in self.plays if since is None or p.started_at >= since])

    async def played(self, plays: Mapping[str, datetime]) -> dict[str, PlayDetails]:
        return {}

    async def place(self, address: str) -> Place | None:
        self.placed.append(address)
        return {
            LYON: Place("Lyon", "Rhône", "France", "FR", 45.7, 4.8),
            MADRID: Place("Madrid", None, "Spain", "ES", 40.4, -3.7),
        }.get(address)


def play(ref: str, hours: float, address: str | None, device: str = "TV", user: str = "42") -> SourceActivity:
    return SourceActivity(
        ref=ref,
        external_user_id=user,
        kind="movie",
        title=f"Film {ref}",
        started_at=NOW - timedelta(hours=hours),
        stopped_at=NOW - timedelta(hours=hours - 1),
        watched_s=3600,
        device=device,
        platform="Android",
        stream="transcode" if device == "Phone" else "direct",
        family="plex",
        priority=20,
        network="local" if address == HOME else "remote",
        address=address,
    )


class Tracearr:
    down = False
    quiet = False

    async def alerts(self, since: datetime) -> Sequence[WatchAlert]:
        if self.down:
            raise ConnectionError("down")
        if self.quiet:
            return []
        facts = (WatchFact("concurrent_streams", "3", "2"),)
        return [
            WatchAlert("v1", "Too many streams", "high", NOW, "Attic", "42", "alice", "Heat", facts),
            WatchAlert("v0", "Too many streams", "high", NOW - timedelta(days=2), "Attic", "42", "alice"),
            WatchAlert("v2", "Sharing", "low", NOW - timedelta(days=1), None, "77", "bob"),
        ]

    async def trust(self) -> Sequence[AccountTrust]:
        return [AccountTrust(("42", "guid"), 62, 2), AccountTrust(("77",), 10, 5)]


async def linked(media: MediaHarness, user: UUID, account: str = "42") -> None:
    link = await media.module.links.claim(user, media.service(1, "tautulli").service_id, account)
    await media.module.links.verify(None, link.id, None)


async def test_places_and_devices_without_an_address(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, caplog: pytest.LogCaptureFixture
) -> None:
    people = await users(app, media, "alex", "sam", admin="root")
    await linked(media, people["alex"])
    service = media.service(1, "tautulli")
    tautulli = FakeTautulli(
        play("1", 24 * 60, HOME),
        play("2", 30, LYON),
        play("3", 28, LYON, "Phone"),
        play("4", 20, MADRID, "Phone"),
        play("5", 5, "81.2.69.200"),  # nobody knows where
        play("6", 4, LYON, "Box", user="stranger"),
        replace(play("7", 3, LYON, "Firefox"), network="portal"),  # in the portal's own player
    )
    media.provide(ACTIVITY_HISTORY, service, tautulli)
    media.provide(PLAYED_DETAILS, service, tautulli)
    media.module.origins.pace = 0
    await media.module.ingestor.run()
    await media.module.origins.past()
    assert sorted(set(tautulli.placed)) == [LYON, MADRID, "81.2.69.200"]  # each once, never a home address

    await login(client, "alex")
    alone = (await client.get(f"{ME}/devices")).json()
    assert not any(d["ask"] or d["watched"] for d in alone)  # no Tracearr: nothing to recognise
    assert (await client.put(f"{ME}/devices/{alone[0]['key']}", json={"verdict": "mine"})).status_code == 404
    tool = media.provide(WATCH_ALERTS, media.service(3, "tracearr"), Tracearr())
    tool.quiet = True
    found = (await client.get(f"{STATS}/map", params={"period": "90d"})).json()
    assert [(p["city"], p["plays"], p["code"]) for p in found["places"]] == [
        ("Lyon", 2, "FR"),
        ("Madrid", 1, "ES"),
    ]
    assert (found["home"], found["unknown"], found["portal"], found["countries"]) == (1, 1, 1, 2)
    assert all(p["members"] is None for p in found["places"])
    devices = {d["name"]: d for d in (await client.get(f"{ME}/devices")).json()}
    assert set(devices) == {"TV", "Phone"}  # not the stranger's
    phone = devices["Phone"]
    assert (phone["city"], phone["converted"], phone["ask"]) == ("Madrid", 1.0, True)
    assert phone["title"] == "Film 4"
    assert devices["TV"]["ask"] is False  # came with the account

    # a badge until it is answered
    badge = DevicesAttention(media.module.connections)
    member = Principal(user_id=people["alex"], channel="session")
    assert await badge.counts(member) == {"media.accounts": 1}

    # an administrator sees everyone, and who
    assert (await client.get(f"{A}/map")).status_code == 403
    assert (await client.get(f"{A}/watch")).status_code == 403
    assert (await client.get(f"{A}/watch/members")).status_code == 403
    assert (await client.get(f"{A}/watch/group:{'0' * 24}/alerts")).status_code == 403
    assert (await client.get(f"{A}/members/{people['sam']}/connections")).status_code == 403
    await login(client, "root")
    everyone = (await client.get(f"{A}/map", params={"period": "90d"})).json()
    lyon = everyone["places"][0]
    assert [(m["member"], m["plays"]) for m in lyon["members"]] == [("alex", 2), (None, 1)]

    # an address is in no table and in no log
    async with media.database.session() as session:
        assert len(list(await session.scalars(select(PlayOrigin)))) == 7
        for table in ("play_origins", "address_places", "activity"):
            stored = (await session.execute(text(f"SELECT t::text FROM media.{table} t"))).scalars().all()
            assert "81.2.69" not in " ".join(stored) and HOME not in " ".join(stored)
    assert "81.2.69" not in caplog.text

    # the member says the phone is not theirs: shown to the team until settled
    await login(client, "alex")
    answer = f"{ME}/devices/{phone['key']}"
    assert (await client.put(f"{ME}/devices/{'0' * 24}", json={"verdict": "mine"})).status_code == 404
    assert (await client.put(answer, json={"verdict": "not_mine"})).status_code == 204
    devices = {d["name"]: d for d in (await client.get(f"{ME}/devices")).json()}
    assert (devices["Phone"]["verdict"], devices["Phone"]["ask"]) == ("not_mine", False)
    assert await badge.counts(member) == {"media.accounts": 0}
    await login(client, "root")
    watch = (await client.get(f"{A}/watch")).json()
    [denied] = [i for i in watch["items"] if i["kind"] == "device"]
    assert (denied["member"], denied["device"], denied["places"]) == ("alex", "Phone", ["Madrid"])
    card = (await client.get(f"{A}/members/{people['alex']}/connections")).json()
    assert len(card["devices"]) == 2 and card["alerts"] == [denied]
    assert (await client.post(f"{A}/watch/settle", json={"key": denied["key"]})).status_code == 204
    assert (await client.post(f"{A}/watch/settle", json={"key": "x'; --"})).status_code == 422
    after = (await client.get(f"{A}/watch")).json()["items"]
    assert all(i["kind"] != "device" for i in after)

    # erased with the account: the plays' origins, then the places nobody watches from
    participant = MediaParticipant(media.database)
    exported = [r.data for r in await participant.export(people["alex"]) if r.category == "media.activity"]
    assert {r["city"] for r in exported} == {"Lyon", "Madrid", None}
    await participant.erase(people["alex"], "final")
    await media.module.origins.sweep()
    async with media.database.session() as session:
        assert [o.ref for o in await session.scalars(select(PlayOrigin))] == ["6"]
        assert list(await session.scalars(select(AddressPlace.city))) == ["Lyon"]


async def test_the_plays_ingested_before_are_placed_once(media: MediaHarness) -> None:
    service = media.service(1, "tautulli")
    tautulli = FakeTautulli(play("1", 900, LYON), play("2", 30, MADRID))
    media.provide(ACTIVITY_HISTORY, service, tautulli)
    media.module.origins.pace = 0
    media.module.ingestor.origins = None
    await media.module.ingestor.run()  # before the feature
    media.provide(PLAYED_DETAILS, service, tautulli)
    await media.module.origins.past()
    pages = tautulli.pages
    await media.module.origins.past()
    assert tautulli.pages == pages  # read once
    async with media.database.session() as session:
        assert len(list(await session.scalars(select(PlayOrigin)))) == 2
        assert (await session.scalars(select(OriginCursor))).one().done_at is not None


async def test_places_are_asked_gently_and_taken_up_again(media: MediaHarness) -> None:
    """plex.tv refuses many at once: the page is read again later, without asking what is known."""
    service = media.service(1, "tautulli")
    addresses = [f"81.2.69.{n}" for n in range(1, 17)]

    class Busy(FakeTautulli):
        allowance = 3

        async def place(self, address: str) -> Place | None:
            self.placed.append(address)
            self.allowance -= 1
            return Place("Lyon", None, "France", "FR", 45.7, 4.8) if self.allowance >= 0 else None

    tautulli = Busy(*(play(str(n), 30 + n, address) for n, address in enumerate(addresses)))
    media.provide(ACTIVITY_HISTORY, service, tautulli)
    media.module.ingestor.origins = None
    await media.module.ingestor.run()
    media.provide(PLAYED_DETAILS, service, tautulli)
    media.module.origins.pace = 0

    async def places() -> int:
        async with media.database.session() as session:
            return len(list(await session.scalars(select(AddressPlace))))

    await media.module.origins.past()
    assert (await places(), len(tautulli.placed)) == (3, 11)  # three told, eight refusals: it waits
    tautulli.allowance = 100
    await media.module.origins.past()
    assert (await places(), len(tautulli.placed)) == (16, 24)  # the thirteen left, nothing asked twice


async def test_a_live_session_of_a_server_without_a_history(media: MediaHarness) -> None:
    jellyfin = media.service(2, "jellyfin")
    server = media.playback(jellyfin)
    server.play("7", external_user_id="guid", kind="movie", title="Heat", position_s=5, duration_s=100)

    class Details:
        async def details(self) -> list[PlayDetails]:
            return [PlayDetails("7", "direct", network="remote", address=LYON)]

        async def place(self, address: str) -> None:
            return None  # Jellyfin does not know, and no one else is asked

    media.provide(PLAYBACK_DETAILS, jellyfin, Details())
    await media.module.poller.tick()
    await media.module.origins.live()
    await media.module.origins.live()
    async with media.database.session() as session:
        [origin] = await session.scalars(select(PlayOrigin))
        assert origin.network == "remote" and origin.spot and origin.ref.endswith(":7")
        assert not list(await session.scalars(select(AddressPlace)))


async def test_to_watch_with_and_without_tracearr(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "alex", admin="root")
    await linked(media, people["alex"])
    service = media.service(1, "tautulli")
    tautulli = FakeTautulli(play("1", 9, LYON), play("2", 7.5, MADRID, "Phone"))
    media.provide(ACTIVITY_HISTORY, service, tautulli)
    media.provide(PLAYED_DETAILS, service, tautulli)
    media.module.origins.pace = 0
    await media.module.ingestor.run()
    await media.module.origins.past()
    await login(client, "root")
    # the portal watches over nobody by itself
    assert (await client.get(f"{A}/watch")).json() == {"items": [], "tools": []}
    tool = media.provide(WATCH_ALERTS, media.service(3, "tracearr"), Tracearr())
    told = (await client.get(f"{A}/watch")).json()
    assert [(i["rule"], i["member"], i["account"]) for i in told["items"]] == [
        ("Too many streams", "alex", "alice"),
        ("Sharing", None, "bob"),
    ]
    assert told["items"][0]["facts"] == [{"field": "concurrent_streams", "actual": "3", "threshold": "2"}]
    assert [t["answers"] for t in told["tools"]] == [True]
    card = (await client.get(f"{A}/members/{people['alex']}/connections")).json()
    assert card["trust"] == {"score": 62, "alerts": 2} and len(card["alerts"]) == 1
    assert [i["count"] for i in told["items"]] == [2, 1]  # the same rule, the same member: one line
    group = told["items"][0]["key"]
    each = (await client.get(f"{A}/watch/{group}/alerts")).json()
    assert [(a["title"], len(a["facts"])) for a in each] == [("Heat", 1), (None, 0)]
    assert (await client.get(f"{A}/watch/rule:x/alerts")).status_code == 422
    members = (await client.get(f"{A}/watch/members")).json()
    assert members == [
        {"user_id": str(people["alex"]), "member": "alex", "score": 62, "alerts": 2, "recent": 2}
    ]
    done = await client.post(f"{A}/watch/settle", json={"key": told["items"][0]["key"]})
    assert done.status_code == 204
    assert [i["rule"] for i in (await client.get(f"{A}/watch")).json()["items"]] == ["Sharing"]
    tool.down = True
    media.module.connections._alerts.clear()
    assert (await client.get(f"{A}/watch")).json() == {
        "items": [],
        "tools": [{"name": "Tracearr", "answers": False}],
    }
    # the trust score is the administrators' alone
    await login(client, "alex")
    assert "62" not in (await client.get(f"{ME}/devices")).text


def asked(user: UUID, object_id: UUID, n: int, state: str = "available") -> MediaRequest:
    at = NOW - timedelta(days=n)
    return MediaRequest(
        id=uuid4(),
        object_id=object_id,
        external_ref={"kind": "movie", "title": "?"},
        requester_user_id=user,
        service_id=UUID(int=9),
        external_request_id=f"{n}-{user}",
        state=state,
        source_state=state,
        counted="none",
        requested_at=at,
        updated_at=at,
    )


async def test_the_disk_of_the_requests_and_the_others(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people = await users(app, media, "alex", "sam", "kim", admin="root")
    await media.module.library.upsert(
        [
            library_record("m1", kind="movie", title="Heat", year=1995, size=10 * GB),
            library_record("m2", kind="movie", title="Dune", year=2021, size=30 * GB),
            library_record("s1", kind="series", title="Dark", year=2017),
            library_record("se1", kind="season", title="Season 1", parent="s1", position=1),
            library_record("e1", kind="episode", title="Secrets", parent="se1", position=1, size=4 * GB),
            library_record("e2", kind="episode", title="Lies", parent="se1", position=2, size=2 * GB),
        ],
        media.service(1, "plex"),
    )
    same = [library_record("r1", kind="movie", title="Heat", year=1995, ids={"tmdb": "949"}, size=11 * GB)]
    await media.module.library.upsert(same, media.service(4, "radarr"))
    async with media.database.session() as session:
        rows = (await session.execute(select(MediaObject.title, MediaObject.id))).all()
    ids = {title: object_id for title, object_id in rows}
    alex, sam, kim = people["alex"], people["sam"], people["kim"]
    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                asked(alex, ids["Dune"], 3),
                asked(alex, ids["Dark"], 40),
                asked(alex, ids["Heat"], 5, "declined"),
                asked(sam, ids["Dark"], 4),
                asked(kim, ids["Dune"], 6),
                activity(alex, "Secrets", 5, kind="episode", work_id=ids["Dark"], watched_s=7200.0),
                activity(sam, "Dune", 5, work_id=ids["Dune"], watched_s=3600.0),
                activity(kim, "Dune", 6, work_id=ids["Dune"], watched_s=1800.0),
                activity(kim, "Dune", 30, work_id=ids["Dune"], watched_s=1800.0),
            ]
        )

    class Host:
        async def report(self) -> HostReport:
            return HostReport(storage=Usage(used=80.0 * GB, total=100.0 * GB))

    media.provide(INFRA_HOST, media.service(5, "unraid"), Host())
    await login(client, "alex")
    told = (await client.get(f"{STATS}/storage", params={"period": "365d"})).json()
    assert told["disk"] == {"used": 80 * GB, "total": 100 * GB}
    sizes = {k["kind"]: k["bytes"] // GB for k in told["library"]["by_kind"]}
    assert sizes["series"] == 6  # its episodes together
    mine = told["requests"]
    assert (mine["titles"], mine["bytes"] // GB, mine["unwatched"] // GB) == (2, 36, 30)
    assert [(b["title"], b["watched"]) for b in mine["biggest"]] == [("Dune", False), ("Dark", True)]
    assert [g["bytes"] // GB for g in mine["growth"]] == [6, 36]
    assert (told["standing"]["rank"], told["standing"]["members"]) == (1, 3)
    recent = (await client.get(f"{STATS}/storage", params={"period": "30d"})).json()
    assert recent["requests"]["bytes"] == 30 * GB
    all_ = (await client.get(f"{STATS}/storage", params={"scope": "all"})).json()
    assert all_["requests"]["bytes"] == 36 * GB and all_["standing"] is None

    versus = (await client.get(f"{STATS}/versus", params={"period": "30d"})).json()
    figures = {f["key"]: f for f in versus["figures"]}
    assert (figures["seconds"]["mine"], figures["seconds"]["rank"], figures["seconds"]["members"]) == (
        7200,
        1,
        3,
    )
    assert (figures["plays"]["mine"], figures["plays"]["best"], figures["plays"]["rank"]) == (1, 2, 2)
    assert figures["bytes"]["mine"] == 30 * GB
    assert "sam" not in str(versus) and str(sam) not in str(versus)
    films = (await client.get(f"{STATS}/versus", params={"category": "movies"})).json()
    assert films["figures"] == []  # two people only: one would read the other's


async def test_activity_rows_keep_their_columns(media: MediaHarness) -> None:
    """The origin is beside the play, never in it: no column of the history holds an address."""
    assert not {"address", "ip", "network"} & {c.name for c in Activity.__table__.columns}


async def test_a_size_alone_computes_nothing_again(
    media: MediaHarness, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A title whose size only changed (every one, the day sizes came) is stored without its catalog side."""
    service = media.service(1, "plex")
    await media.module.library.upsert([library_record("m1", title="Heat")], service)
    refreshed: list[Any] = []
    refresh = media.module.writer.refresh

    async def spy(session: Any, object_id: UUID, **more: Any) -> None:
        refreshed.append(object_id)
        await refresh(session, object_id, **more)

    monkeypatch.setattr(media.module.writer, "refresh", spy)
    done = await media.module.library.upsert([library_record("m1", title="Heat", size=5 * GB)], service)
    assert (done.modified, refreshed) == (1, [])
    assert set((await media.module.storage_insights.sizes()).values()) == {5 * GB}
    await media.module.library.upsert([library_record("m1", title="Heat 2", size=5 * GB)], service)
    assert len(refreshed) == 1
