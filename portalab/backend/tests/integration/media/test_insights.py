"""027 — Telemetra-style statistics: the raw history of each service is backfilled page by page then followed
incrementally, tied to the catalog (episodes count for their series), attributed to members through their
linked accounts (even linked afterwards), de-duplicated when Tautulli reports the plays Plex reports too,
aggregated per day, and served — mine, or the server's anonymously — with erasure on account deletion."""

from datetime import datetime, timedelta
from typing import Any

import httpx
from fastapi import FastAPI
from sqlalchemy import select, text

from portalab.capabilities.connector_sdk import SourceRecord
from portalab.capabilities.media import (
    ACCOUNTS,
    ACTIVITY_HISTORY,
    CALENDAR,
    METADATA,
    ActivityPage,
    MetadataPerson,
    MetadataRecord,
    ServiceAccount,
    SourceActivity,
    SourceRelease,
)
from portalab.capabilities.media.testkit import PNG_1PX, library_record
from portalab.capabilities.record_sink import SinkResult
from portalab.core.time import FixedClock
from portalab.modules.media.insights.stats import window
from portalab.modules.media.models import Activity, ActivityCursor, MediaObject, UserLink
from portalab.modules.media.participant import MediaParticipant
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


class _History:
    """A paged history (two plays per page), recording what the portal asked for."""

    def __init__(self, plays: list[SourceActivity]) -> None:
        self.plays = plays
        self.calls: list[tuple[Any, Any]] = []

    async def history(self, *, since: Any, cursor: str | None) -> ActivityPage:
        self.calls.append((since, cursor))
        rows = [p for p in self.plays if since is None or p.started_at >= since]
        start = int(cursor or 0)
        page = rows[start : start + 2]
        return ActivityPage(
            items=page,
            cursor=str(start + 2) if start + 2 < len(rows) else None,
            total=len(rows),
            position=start + len(page),
        )


class _Accounts:
    async def list_accounts(self) -> list[ServiceAccount]:
        return [ServiceAccount("1234", "zoe", "Zoé")]


def play(
    ref: str, at: Any, *, kind: str = "movie", item: str | None = "101", priority: int, **kw: Any
) -> SourceActivity:
    return SourceActivity(
        ref=ref,
        external_user_id=kw.pop("user", "1"),
        kind=kind,
        title=kw.pop("title", "Dune"),
        started_at=at,
        watched_s=kw.pop("watched", 5400.0),
        duration_s=kw.pop("duration", 9360.0),
        progress=kw.pop("progress", 0.95),
        item_external_id=item,
        family="plex",
        priority=priority,
        **kw,
    )


async def test_history_is_ingested_deduplicated_attributed_and_served(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    people = await users(app, media, "zoe", admin="boss")
    now = clock.now()
    plex, tautulli = media.service(1, "plex"), media.service(2, "tautulli")
    media.library(plex)
    await media.module.library.upsert(
        [
            library_record(
                "101", title="Dune", ids={"tmdb": "438631"}, year=2021, genres=["Sci-Fi"], duration_s=9360.0
            ),
            library_record("s1", kind="series", title="Andor", year=2022),
            library_record("se1", kind="season", title="Season 1", parent="s1", position=1),
            library_record("e1", kind="episode", title="Kassa", parent="se1", position=1),
        ],
        plex,
    )
    async with media.database.unit_of_work() as uow:  # Zoé's Plex account is already linked
        uow.session.add(
            UserLink(
                user_id=people["zoe"],
                service_id=plex.service_id,
                external_user_id="1",
                verified=True,
                created_at=now,
            )
        )
    plex_history = media.provide(
        ACTIVITY_HISTORY,
        plex,
        _History(
            [
                play("p1", now - timedelta(days=10), priority=10),
                play("p9", now - timedelta(days=12), priority=10, watched=0.0, duration=None, progress=None),
                play("p2", now - timedelta(days=2), priority=10),
                play(
                    "p3",
                    now - timedelta(days=1, hours=1),
                    priority=10,
                    kind="episode",
                    item="e1",
                    title="Kassa",
                ),
                # #24: a play Tautulli missed (it was down) — Plex alone knows it
                play(
                    "p4",
                    now - timedelta(days=1, hours=12),
                    priority=10,
                    item="102",
                    title="Arrival",
                    user="777",
                ),
            ]
        ),
    )
    tautulli_history = media.provide(
        ACTIVITY_HISTORY,
        tautulli,
        _History(
            [
                play(
                    "t1", now - timedelta(days=2), priority=20, user="1234", device="TV", platform="Android"
                ),
                play(
                    "t2",
                    now - timedelta(days=1),
                    priority=20,
                    user="1234",
                    kind="episode",
                    item="e1",
                    title="Kassa",
                    parent_title="Andor",
                ),
                play(
                    "t3",
                    now - timedelta(hours=5),
                    priority=20,
                    user="1234",
                    kind="live",
                    item=None,
                    title="Journal",
                ),
            ]
        ),
    )
    media.provide(ACCOUNTS, tautulli, _Accounts())

    assert await media.module.ingestor.run() == 8
    # 027: « sync now » of a history service from the services page reads its whole history over again
    reports: list[tuple[int, int | None]] = []

    async def report(done: int, total: int | None) -> None:
        reports.append((done, total))

    assert await media.module.ingestor.drive(media.service(77), "manual", report) == SinkResult()
    await media.module.ingestor.drive(tautulli, "resync_full", report)
    async with media.database.session() as session:
        cursor = await session.get(ActivityCursor, tautulli.service_id)
    assert reports and cursor is not None and cursor.mode == "incremental"
    while await media.module.aggregator.run():
        pass
    async with media.database.session() as session:
        rows = {a.ref: a for a in (await session.execute(select(Activity))).scalars()}
        cursors = {c.service_id: c for c in (await session.execute(select(ActivityCursor))).scalars()}
        dune = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Dune"))
        andor = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Andor"))
    # backfilled over pages, then incremental
    assert [c[1] for c in plex_history.calls] == [None, "2", "4"] and cursors[
        plex.service_id
    ].mode == "incremental"
    assert cursors[tautulli.service_id].backfilled_at is not None
    # Plex's rows of the plays Tautulli also recorded stop counting (#24: per play, not from a date on)
    assert rows["p1"].counted and not rows["p2"].counted and not rows["p3"].counted
    assert rows["p4"].counted  # Tautulli missed it: Plex's row still counts
    assert rows["t1"].counted and rows["t1"].object_id == dune == rows["p1"].work_id
    assert rows["t2"].work_id == andor  # an episode counts for its series (resolved through the Plex library)
    # Plex plays were attributed at once; Tautulli's wait for the account to be linked
    assert rows["p1"].user_id == people["zoe"] and rows["t1"].user_id is None
    # Plex's history gives no length: the catalog's duration is used for the time spent
    assert rows["p9"].watched_s == 9360.0 and rows["p9"].duration_s == 9360.0

    await login(client, "boss")
    linked = await client.put(
        f"/api/v1/admin/media/accounts/{tautulli.service_id}",
        json={"external_user_id": "1234", "user_id": str(people["zoe"])},
    )
    assert linked.status_code == 200
    while await media.module.aggregator.run():
        pass
    server = (await client.get("/api/v1/media/insights", params={"scope": "all", "period": "30d"})).json()
    assert (
        server["manager"] and server["totals"]["plays"] == 6 and server["totals"]["members"] == 1
    )  # with Arrival (#24)
    assert server["members"][0]["name"] == "zoe" and server["unattributed"] == 1  # the « 777 » account
    # issue 484: the activity chart by member — by name for a media manager, the unlinked plays apart
    by_member = server["timeline"]["members"]
    assert [(m["key"], m["name"]) for m in by_member] == [(str(people["zoe"]), "zoe"), ("unattributed", None)]
    split = [p["members"] for p in server["timeline"]["points"] if p.get("members")]
    assert sum(v["plays"] for day in split for v in day.values()) == 6
    ran = await client.post("/api/v1/admin/media/insights/run", json={"what": "metadata"})
    assert ran.status_code == 202 and ran.json() == {"state": "scheduled"}
    assert (await client.post("/api/v1/admin/media/insights/run", json={"what": "x"})).status_code == 422
    sources = (await client.get("/api/v1/admin/media/insights/sources")).json()
    assert {s["mode"] for s in sources["sources"]} == {"incremental"}
    # live progress: nothing runs now; the last run went to the end of each history
    assert not any(s["progress"]["running"] for s in sources["sources"])
    assert sorted((s["progress"]["done"], s["progress"]["total"]) for s in sources["sources"]) == [
        (3, 3),
        (5, 5),
    ]
    assert sources["metadata"]["eligible"] == 2 and sources["metadata"]["progress"]["running"] is False

    await login(client, "zoe")
    mine = (await client.get("/api/v1/media/insights", params={"period": "30d", "tz": "Europe/Paris"})).json()
    totals = mine["totals"]
    assert totals["plays"] == 5 and totals["works"] == 3 and totals["seconds"] == 4 * 5400 + 9360
    assert mine["top_works"][0]["id"] == str(dune) and mine["top_works"][0]["plays"] == 3
    assert {w["title"] for w in mine["top_works"]} == {"Dune", "Andor", "Journal"}
    assert mine["genres"][0]["name"] == "Sci-Fi" and mine["platforms"][0]["name"] == "Android"
    assert mine["records"]["best_streak"] >= 1 and len(mine["timeline"]["points"]) == 30
    assert sum(cell["plays"] for cell in mine["heatmap"]) == 5
    movies = (await client.get("/api/v1/media/insights", params={"category": "movies"})).json()
    assert movies["totals"]["plays"] == 3 and movies["requests"] is None
    anonymous = (await client.get("/api/v1/media/insights", params={"scope": "all"})).json()
    assert anonymous["members"] is None and anonymous["recent"] is None and anonymous["platforms"] is None
    # issue 484: for a member, the server by member is « you » and the others, no one told apart
    assert [(m["key"], m["name"], m["me"]) for m in anonymous["timeline"]["members"]] == [
        ("me", None, True),
        ("unattributed", None, False),
    ]
    assert "members" not in mine["timeline"]  # their own figures: nothing to split
    assert (await client.get("/api/v1/media/insights", params={"tz": "Mars/Base"})).status_code == 422
    assert (await client.get("/api/v1/admin/media/insights/sources")).status_code == 403
    assert (
        await client.post("/api/v1/admin/media/insights/run", json={"what": "history"})
    ).status_code == 403

    # incremental: only what is new since the latest play (with an overlap) is asked for
    tautulli_history.plays.append(play("t4", now + timedelta(minutes=1), priority=20, user="1234"))
    assert await media.module.ingestor.run() >= 1
    assert tautulli_history.calls[-1][0] is not None

    await MediaParticipant(media.database).erase(people["zoe"], "final")
    async with media.database.session() as session:
        left = (await session.execute(select(Activity).where(Activity.user_id == people["zoe"]))).all()
    assert left == []


def test_periods() -> None:
    from datetime import UTC, datetime

    now = datetime(2026, 10, 4, 15, tzinfo=UTC)
    assert window("7d", now).start == datetime(2026, 9, 28, tzinfo=UTC)
    assert window("2025", now).start == datetime(2025, 1, 1, tzinfo=UTC)
    assert window("all", now).start is None and window("all", now).previous() is None
    previous = window("30d", now).previous()
    assert previous is not None and previous.end == window("30d", now).start


class _Tmdb:
    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, str], str]] = []

    async def saga(self, collection_id: str, language: str) -> None:
        return None

    async def lookup(
        self, kind: str, ids: Any, title: str, year: Any, language: str
    ) -> MetadataRecord | None:
        self.asked.append((kind, dict(ids), language))
        if title != "Dune":
            return None
        return MetadataRecord(
            ids={"tmdb": "438631"},
            title="Dune",
            tagline="Beyond fear, destiny awaits.",
            genres=["Science-Fiction"],
            budget=165_000_000,
            revenue=402_027_830,
            collection={"id": "726871", "name": "Dune - Saga", "poster": None, "backdrop": None},
            backdrop="/backdrop.jpg",
            poster="/poster.jpg",
            people=[MetadataPerson("Timothée Chalamet", "Paul", image="/tc.jpg")],
        )

    async def fetch_image(self, ref: str, size: str) -> bytes:
        return b"\xff\xd8jpeg" + ref.encode()

    async def role_images(self, person_id: str) -> list[Any]:
        return []


class _Calendar:
    async def upcoming(self, start: Any, end: Any) -> list[SourceRelease]:
        return [
            SourceRelease(
                "movie:3", "movie", "Dune", start + timedelta(days=3), "digital", ids={"tmdb": "438631"}
            ),
            SourceRelease("movie:4", "movie", "Far Away", end + timedelta(days=30), "cinema"),
        ]


async def test_metadata_enrichment_and_upcoming(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    await users(app, media, "zoe")
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record("101", title="Dune", ids={"tmdb": "438631"}, year=2021),
            library_record("102", title="Nowhere", year=1999),
        ],
        one,
    )
    tmdb = media.provide(METADATA, media.service(9, "tmdb"), _Tmdb())
    media.provide(CALENDAR, media.service(3, "radarr"), _Calendar())
    assert await media.module.enricher.run() == 2
    assert await media.module.enricher.run() == 0  # nothing due until the retry delay
    # 027: « sync now » from the services page — nothing due; a resync looks every title up again
    reports: list[tuple[int, int | None]] = []

    async def report(done: int, total: int | None) -> None:
        reports.append((done, total))

    service = media.service(9, "tmdb")
    assert await media.module.enricher.drive(service, "manual", report) == SinkResult()
    clock.advance(timedelta(minutes=1))
    resync = await media.module.enricher.drive(service, "resync_partial", report)
    assert (resync.modified, resync.ignored) == (1, 1) and reports[-1] == (2, 2)
    async with media.database.unit_of_work() as uow:  # details kept before the alternative artwork
        await uow.session.execute(text("UPDATE media.object_metadata SET data = data - '_v'"))
    assert [o.title for o in await media.module.enricher.due()] == ["Dune"]  # looked up again
    assert {(kind, ids.get("tmdb")) for kind, ids, _ in tmdb.asked} == {("movie", "438631"), ("movie", None)}
    async with media.database.session() as session:
        dune = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Dune"))
        nowhere = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Nowhere"))

    await login(client, "zoe")
    details = (await client.get(f"/api/v1/media/{dune}/metadata")).json()
    assert details["budget"] == 165_000_000 and details["collection"]["name"] == "Dune - Saga"
    assert details["people"][0]["name"] == "Timothée Chalamet" and details["backdrop"] == "/backdrop.jpg"
    assert (await client.get(f"/api/v1/media/{nowhere}/metadata")).status_code == 404
    image = await client.get(
        "/api/v1/media/metadata-images", params={"ref": "/backdrop.jpg", "size": "w1280"}
    )
    assert image.status_code == 200 and image.content.endswith(b"/backdrop.jpg")
    assert "immutable" in image.headers["cache-control"]
    bad = await client.get("/api/v1/media/metadata-images", params={"ref": "https://evil.example/x.jpg"})
    assert bad.status_code == 422
    upcoming = (await client.get("/api/v1/media/upcoming", params={"days": 14})).json()["items"]
    assert [(u["title"], u["type"], u["object_id"]) for u in upcoming] == [("Dune", "digital", str(dune))]


async def test_dashboard_widgets(app: FastAPI, media: MediaHarness, clock: FixedClock) -> None:
    from portalab.capabilities.i18n import LocaleContext
    from portalab.core.authz_port import Principal

    people = await users(app, media, "zoe")
    one = media.service(1)
    media.library(one).images["p"] = PNG_1PX
    await media.module.library.upsert(
        [library_record("101", title="Dune", ids={"tmdb": "438631"}, year=2021, image="p")], one
    )
    async with media.database.session() as session:
        dune = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Dune"))
    assert dune is not None and await media.module.images.fetch(dune)
    media.provide(CALENDAR, media.service(3, "radarr"), _Calendar())
    media.provide(
        ACTIVITY_HISTORY,
        media.service(2),
        _History([play("x", clock.now(), priority=10, ids={"tmdb": "438631"})]),
    )
    async with media.database.unit_of_work() as uow:
        uow.session.add(
            UserLink(
                user_id=people["zoe"],
                service_id=media.service(2).service_id,
                external_user_id="1",
                verified=True,
                created_at=clock.now(),
            )
        )
    await media.module.ingestor.run()
    await media.module.aggregator.run()
    zoe, ctx = Principal(user_id=people["zoe"]), LocaleContext()
    keys = {w.definition.key for w in media.widgets.widgets()}
    assert {"media.stats", "media.recently_added", "media.upcoming", "media.top"} <= keys
    added = await _widget(media, "media.recently_added").load(zoe, {}, ctx)
    assert added.state == "available" and added.data["items"][0]["image_id"]
    stats = await _widget(media, "media.stats").load(zoe, {"scope": "me"}, ctx)
    assert stats.data["totals"]["plays"] == 1 and stats.data["top"][0]["route"] == f"/media/{dune}"
    shaped = await _widget(media, "media.stats").load(
        zoe, {"chart": "donut", "metric": "plays", "category": "movies", "period": "90d"}, ctx
    )
    assert (shaped.data["chart"], shaped.data["metric"], shaped.data["category"]) == (
        "donut",
        "plays",
        "movies",
    )
    assert shaped.data["period"] == "90d" and shaped.data["timeline"][-1]["plays"] >= 0
    odd = await _widget(media, "media.stats").load(zoe, {"chart": "pie3d", "period": "10y"}, ctx)
    assert odd.data["chart"] == "bars" and odd.data["period"] == "30d"  # unknown choices fall back
    top = await _widget(media, "media.top").load(zoe, {}, ctx)
    assert top.data["items"][0]["title"] == "Dune"
    upcoming = await _widget(media, "media.upcoming").load(zoe, {}, ctx)
    assert upcoming.data["items"][0]["type"] == "digital"
    requested = await _widget(media, "media.recently_requested").load(zoe, {}, ctx)
    assert requested.state == "no-data"
    # a request the library does not have gets the metadata provider's poster
    media.provide(METADATA, media.service(9, "tmdb"), _Tmdb())
    seerr = media.service(8, "seerr")
    await media.module.request_sink.upsert(
        [
            SourceRecord(
                source_system="seerr",
                external_id="r1",
                kind="request",
                payload={"title": "Dune", "kind": "movie", "ids": {}, "state": "pending"},
                observed_at=clock.now(),
            )
        ],
        seerr,
    )
    requested = await _widget(media, "media.recently_requested").load(zoe, {}, ctx)
    card = requested.data["items"][0]
    assert card["image_id"] is None and card["poster_ref"] == "/poster.jpg" and card["state"] == "pending"


def _widget(media: MediaHarness, key: str) -> Any:
    registered = media.widgets.get(key)
    assert registered is not None
    return registered.provider


async def test_media_home_journal_and_posters_of_titles_outside_the_library(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    """027 — the media home's own rows come from the services' history: what I am in the middle of (not
    finished, live TV left out) and what I opened lately (a series once); Statistics gives a title the
    library does not hold — live TV's show — the metadata provider's poster."""
    from portalab.capabilities.i18n import LocaleContext
    from portalab.core.authz_port import Principal

    people = await users(app, media, "zoe")
    now = clock.now()
    history = media.service(2, "tautulli")
    media.provide(METADATA, media.service(9, "tmdb"), _Tmdb())
    media.provide(
        ACTIVITY_HISTORY,
        history,
        _History(
            [
                play("a", now - timedelta(hours=9), priority=20, title="Arrival", progress=0.4, item=None),
                play(
                    "b",
                    now - timedelta(hours=8),
                    priority=20,
                    kind="episode",
                    item=None,
                    title="Kassa",
                    parent_title="Andor",
                    progress=0.97,
                ),
                play(
                    "c",
                    now - timedelta(hours=7),
                    priority=20,
                    kind="episode",
                    item=None,
                    title="Aldhani",
                    parent_title="Andor",
                    progress=0.96,
                ),
                play(
                    "d",
                    now - timedelta(hours=6),
                    priority=20,
                    kind="live",
                    item=None,
                    title="Morituri",
                    parent_title="Dune",
                    progress=None,
                ),
            ]
        ),
    )
    async with media.database.unit_of_work() as uow:
        uow.session.add(
            UserLink(
                user_id=people["zoe"],
                service_id=history.service_id,
                external_user_id="1",
                verified=True,
                created_at=now,
            )
        )
    await media.module.ingestor.run()
    while await media.module.aggregator.run():
        pass

    await login(client, "zoe")
    journal = (await client.get("/api/v1/me/media/journal")).json()
    assert [(i["title"], i["progress"]) for i in journal["continue"]] == [("Arrival", 0.4)]
    assert journal["continue"][0]["route"] is None  # not in the library: nothing to open
    assert [(i["kind"], i["title"]) for i in journal["recent"]] == [
        ("episode", "Andor"),
        ("movie", "Arrival"),
    ]
    continuing = await _widget(media, "media.continue").load(
        Principal(user_id=people["zoe"]), {}, LocaleContext()
    )
    assert [i["title"] for i in continuing.data["items"]] == ["Arrival"]

    stats = (await client.get("/api/v1/media/insights", params={"period": "30d"})).json()
    live = next(w for w in stats["top_works"] if w["kind"] == "live")
    assert live["title"] == "Dune" and live["poster_ref"] == "/poster.jpg"  # grouped by the show
    latest = stats["recent"][0]
    assert (
        latest["kind"] == "live"
        and latest["parent_title"] == "Dune"
        and latest["poster_ref"] == "/poster.jpg"
    )


async def test_recently_added_and_recent_releases(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness, clock: FixedClock
) -> None:
    """027 — « Recently added » follows the services' own dates (a new episode brings its series up, once);
    « Recent releases » the release or air date, never one still to come."""
    from datetime import UTC, datetime

    from portalab.capabilities.i18n import LocaleContext
    from portalab.core.authz_port import Principal

    people = await users(app, media, "zoe")
    one = media.service(1)
    media.library(one)

    def at(day: int) -> datetime:
        return datetime(2026, 9, day, 12, tzinfo=UTC)

    await media.module.library.upsert(
        [
            library_record("m1", title="Old film", at=at(1), released="2026-09-20"),
            library_record("m2", title="New film", at=at(20), released="2021-05-01"),
            library_record("s1", kind="series", title="Andor", at=at(2)),
            library_record("se1", kind="season", title="Season 2", parent="s1", position=2, at=at(2)),
            library_record(
                "e1", kind="episode", title="One", parent="se1", position=1, at=at(25), released="2026-09-24"
            ),
            library_record(
                "e2", kind="episode", title="Two", parent="se1", position=2, at=at(24), released="2026-09-23"
            ),
            library_record("m3", title="Coming", at=at(10), released="2027-01-01"),
            library_record("b1", kind="book", title="Dune", at=at(3), released="1965-08-01"),
            library_record("g1", kind="game", title="Zelda", at=at(4)),
        ],
        one,
    )
    await login(client, "zoe")
    # issue 435: one kind's shelf — its own works only, however many episodes came after them
    books = (await client.get("/api/v1/media/discovery/new", params={"kind": "book"})).json()["items"]
    assert [i["title"] for i in books] == ["Dune"]
    games = (await client.get("/api/v1/media/discovery/new", params={"kind": "game"})).json()["items"]
    assert [i["title"] for i in games] == ["Zelda"]
    shows = (await client.get("/api/v1/media/discovery/released", params={"kind": "series"})).json()
    assert [i["title"] for i in shows["items"]] == ["Andor"]
    bad = await client.get("/api/v1/media/discovery/new", params={"kind": "../x"})
    assert bad.status_code == 422
    added = [
        i
        for i in (await client.get("/api/v1/media/discovery/new")).json()["items"]
        if i["kind"] in ("movie", "series")
    ]
    assert [(i["title"], i["episode"]) for i in added] == [
        ("Andor", "S02E01"),
        ("New film", None),
        ("Coming", None),
        ("Old film", None),
    ]
    released = (await client.get("/api/v1/media/discovery/released")).json()["items"]
    assert [(i["title"], i["at"]) for i in released] == [
        ("Andor", "2026-09-24"),
        ("Old film", "2026-09-20"),
        ("New film", "2021-05-01"),
        ("Dune", "1965-08-01"),
    ]  # « Coming » is not out yet
    zoe, ctx = Principal(user_id=people["zoe"]), LocaleContext()
    films = await _widget(media, "media.recent_releases").load(zoe, {"kind": "movie"}, ctx)
    assert [i["title"] for i in films.data["items"]] == ["Old film", "New film"]
    assert films.data["mode"] == "released"


async def test_a_richest_source_that_stopped_receiving_plays_is_flagged(
    media: MediaHarness, clock: FixedClock
) -> None:
    """#24: Tautulli silent for two days while Plex goes on: flagged behind, from its latest play."""
    from uuid import uuid4

    now = clock.now()
    plex, tautulli = media.service(1, "plex"), media.service(2, "tautulli")
    async with media.database.unit_of_work() as uow:
        for service, priority, at in (
            (tautulli, 20, now - timedelta(days=2)),
            (plex, 10, now - timedelta(days=2, minutes=5)),
            (plex, 10, now - timedelta(hours=1)),
        ):
            uow.session.add(
                Activity(
                    service_id=service.service_id,
                    ref=str(uuid4()),
                    family="plex",
                    priority=priority,
                    counted=True,
                    external_user_id="1",
                    kind="movie",
                    title="Dune",
                    ids={},
                    started_at=at,
                    watched_s=10.0,
                    received_at=now,
                )
            )
    assert await media.module.ingestor.behind() == {tautulli.service_id: now - timedelta(days=2)}
    await media.module.ingestor.dedup("plex")
    async with media.database.session() as session:
        counted = sorted((a.priority, a.counted) for a in (await session.execute(select(Activity))).scalars())
    assert counted == [(10, False), (10, True), (20, True)]  # the play Tautulli has, and the one it missed


async def test_titles_marked_watched_in_bulk_are_no_plays(media: MediaHarness, clock: FixedClock) -> None:
    """#119: Plex dates every title marked watched, with no length of its own — three hundred films « seen »
    in a minute. Such dated-only entries minutes from one another are set aside (no time, no play); one
    standing alone, songs, and plays with a length of their own keep counting. With Tautulli recording
    around it, a dated entry it did not see is no play either."""
    from uuid import uuid4

    now = clock.now()
    plex = media.service(1, "plex")

    def row(title: str, at: datetime, kind: str = "movie", stopped: datetime | None = None) -> Activity:
        return Activity(
            service_id=plex.service_id,
            ref=str(uuid4()),
            family="plex",
            priority=10,
            counted=True,
            external_user_id="1",
            kind=kind,
            title=title,
            ids={},
            started_at=at,
            stopped_at=stopped or at,  # a date only, as Plex's history gives it
            watched_s=7200.0,
            received_at=now,
        )

    start = now - timedelta(days=300)
    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                *(row(f"Marked {i}", start + timedelta(seconds=5 * i)) for i in range(4)),
                row("Watched alone", start + timedelta(hours=6)),
                row("Watched next", start + timedelta(hours=9)),
                row("Song 1", start + timedelta(days=1), kind="track"),
                row("Song 2", start + timedelta(days=1, minutes=3), kind="track"),
                row("Long play", start + timedelta(days=2), stopped=start + timedelta(days=2, hours=2)),
                row("Next to it", start + timedelta(days=2, minutes=1)),
                # Tautulli was recording that evening and saw another film, not this one: marked, not watched
                row("Marked one", start + timedelta(days=5)),
                row(
                    "Tautulli's",
                    start + timedelta(days=5, hours=3),
                    stopped=start + timedelta(days=5, hours=5),
                ),
            ]
        )
        richer = (
            await uow.session.execute(select(Activity).where(Activity.title == "Tautulli's"))
        ).scalar_one()
        richer.priority, richer.service_id = 20, media.service(2, "tautulli").service_id
    await media.module.ingestor.dedup("plex")
    async with media.database.session() as session:
        counted = {a.title: a.counted for a in (await session.execute(select(Activity))).scalars()}
    assert [counted[f"Marked {i}"] for i in range(4)] == [False] * 4
    assert counted["Watched alone"] and counted["Watched next"]
    assert counted["Song 1"] and counted["Song 2"]
    assert counted["Long play"] and counted["Next to it"]  # a single dated entry beside a real play
    assert counted["Marked one"] is False and counted["Tautulli's"]
    # no richer source around it (Tautulli not running yet): the lone dated entries keep counting
    assert counted["Watched alone"]


async def test_a_card_tells_what_its_title_is(media: MediaHarness) -> None:
    """#262 — « continue » says beside a poster what the title is: a book its author, rating and pages; an
    episode the genres and rating of its series."""
    from sqlalchemy import select as pick

    from portalab.modules.media.providers.insight_widgets import details

    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record(
                "b1",
                kind="book",
                title="Obsession",
                year=2005,
                authors=["W. Haden Blackman"],
                rating=7.9,
                pages=120,
            ),
            library_record(
                "s1", kind="series", title="Hannibal", year=2013, genres=["Drama", "Crime"], rating=8.3
            ),
            library_record("se1", kind="season", title="Season 2", parent="s1", position=2),
            library_record(
                "e1", kind="episode", title="Ko No Mono", parent="se1", position=11, duration_s=2600
            ),
        ],
        one,
    )
    async with media.database.session() as session:
        found = (await session.execute(pick(MediaObject.title, MediaObject.id))).all()
    ids = {title: object_id for title, object_id in found}

    told = await details(media.database, [ids["Obsession"], ids["Ko No Mono"]])
    book, episode = told[ids["Obsession"]], told[ids["Ko No Mono"]]
    assert (book["author"], book["rating"], book["pages"], book["year"]) == (
        "W. Haden Blackman",
        7.9,
        120,
        2005,
    )
    assert (episode["genres"], episode["rating"], episode["year"], episode["duration_s"]) == (
        ["Drama", "Crime"],
        8.3,
        2013,
        2600,
    )


async def test_a_play_the_portal_recorded_is_not_its_accounts_too(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Issue 440: a profile plays a game in the portal; its time told back to RomM returns in the shared
    account's history as its master's play. The portal's row is the play — of the profile: the echo is set
    aside, and leaves its master's « continue » and « recent ». The master's own plays keep counting."""
    from uuid import uuid4

    from portalab.modules.media.insights.continuing import in_progress, recently

    people = await users(app, media, "master", "arthur")
    romm = media.service(1, "romm")
    media.library(romm)
    await media.module.library.upsert(
        [
            library_record("g1", kind="game", title="Flight of the Falcon", year=2003),
            library_record("g2", kind="game", title="Golden Sun", year=2001),
        ],
        romm,
    )
    async with media.database.session() as session:
        ids = dict((await session.execute(select(MediaObject.title, MediaObject.id))).tuples().all())
    now = clock.now()

    def row(user: str, title: str, ref: str, start: datetime, stop: datetime, **extra: Any) -> Activity:
        return Activity(
            service_id=romm.service_id,
            ref=ref,
            priority=10,
            counted=True,
            external_user_id="1",
            user_id=people[user],
            kind="game",
            title=title,
            object_id=ids[title],
            ids={},
            started_at=start,
            stopped_at=stop,
            watched_s=(stop - start).total_seconds(),
            received_at=now,
            **extra,
        )

    sitting = now - timedelta(hours=2)
    async with media.database.unit_of_work() as uow:
        uow.session.add_all(
            [
                # Arthur's sitting in the portal, then its echo in the master's RomM account
                row(
                    "arthur",
                    "Flight of the Falcon",
                    f"portal:{uuid4()}",
                    sitting,
                    sitting + timedelta(minutes=3),
                ),
                row(
                    "master",
                    "Flight of the Falcon",
                    "played:1976:today",
                    sitting + timedelta(minutes=1),
                    sitting + timedelta(minutes=3),
                    family="romm",
                ),
                # the master's own game, on RomM itself, the same evening
                row(
                    "master",
                    "Golden Sun",
                    "session:7",
                    sitting - timedelta(minutes=50),
                    sitting - timedelta(minutes=10),
                    family="romm",
                ),
            ]
        )
    await media.module.ingestor.dedup("romm")
    async with media.database.session() as session:
        counted = {a.ref: a.counted for a in (await session.execute(select(Activity))).scalars()}
    assert counted["played:1976:today"] is False
    assert counted["session:7"] is True
    assert all(v for k, v in counted.items() if k.startswith("portal:"))

    going = [item["title"] for item in await in_progress(media.database, people["master"], now)]
    lately = [item["title"] for item in await recently(media.database, people["master"], now)]
    assert going == ["Golden Sun"] and lately == ["Golden Sun"]
    theirs = [item["title"] for item in await in_progress(media.database, people["arthur"], now)]
    assert theirs == ["Flight of the Falcon"]
    # a server's own « Continue » card paused long ago comes after tonight's sitting; an undated one last
    paused = {"id": None, "kind": "movie", "title": "Aliens", "at": (now - timedelta(days=100)).isoformat()}
    undated = {"id": None, "kind": "movie", "title": "Mutiny", "at": None}
    merged = await in_progress(media.database, people["master"], now, live=[undated, paused])
    assert [item["title"] for item in merged] == ["Golden Sun", "Aliens", "Mutiny"]
    assert [
        item["title"]
        for item in await in_progress(media.database, people["master"], now, limit=1, live=[paused])
    ] == ["Golden Sun"]


class _Episodes:
    async def upcoming(self, start: Any, end: Any) -> list[SourceRelease]:
        return [
            SourceRelease(
                f"episode:{n}",
                "episode",
                f"Chapter {n}",
                start + timedelta(days=3 + 7 * n),
                "air",
                parent_title="Harry Potter",
                season=1,
                episode=n,
                ids={"tvdb": "4242"},
            )
            for n in (1, 2)
        ]


async def test_a_coming_episode_tells_its_series_and_shows_its_poster(
    app: FastAPI, media: MediaHarness, clock: FixedClock
) -> None:
    """Issue 502: the calendar's coming episodes, as the search finds them, tell their kind (a series),
    their day and show their series' poster — not a bare « Harry Potter S01E01 »."""
    from portalab.capabilities.i18n import LocaleContext
    from portalab.capabilities.search import ParsedQuery
    from portalab.core.authz_port import Principal
    from portalab.modules.calendar.search import CalendarSearchProvider
    from portalab.modules.media.insights.calendar_source import MediaReleaseCalendarSource

    people = await users(app, media, "zoe")
    one = media.service(1)
    media.library(one).images["p"] = PNG_1PX
    await media.module.library.upsert(
        [
            library_record(
                "7", kind="series", title="Harry Potter", ids={"tvdb": "4242"}, image="p", genres=["Fantasy"]
            )
        ],
        one,
    )
    media.provide(CALENDAR, media.service(4, "sonarr"), _Episodes())
    source = MediaReleaseCalendarSource(media.module.upcoming)
    now = clock.now()
    seen = await source.items(
        now - timedelta(days=1), now + timedelta(days=30), Principal(user_id=people["zoe"]), LocaleContext()
    )
    assert [(i.title, i.category) for i in seen.items] == [
        ("Harry Potter S01E01", "series"),
        ("Harry Potter S01E02", "series"),
    ]
    async with media.database.session() as session:
        series = await session.scalar(select(MediaObject.id).where(MediaObject.title == "Harry Potter"))
    assert seen.items[0].image is None  # no poster downloaded yet: the release is still told
    assert series is not None and await media.module.images.fetch(series)
    seen = await source.items(
        now - timedelta(days=1), now + timedelta(days=30), Principal(user_id=people["zoe"]), LocaleContext()
    )
    first = seen.items[0]
    assert (first.episode, first.genres) == ("S01E01", ("Fantasy",))  # issue 548: as badges
    assert first.url_ref == f"/media/{series}"
    assert first.image is not None and first.image.startswith("/api/v1/media/images/")
    assert (await source.item(first.source_id, Principal(user_id=people["zoe"]))) == first
    provider = CalendarSearchProvider(None, None, None)  # type: ignore[arg-type]
    found = provider._item(first, ParsedQuery(text="harry", normalized="harry", terms=("harry",)))
    assert found.facets["category"] == "series" and found.facets["image"] == first.image
    assert first.date is not None and found.facets["when"] == first.date.isoformat()
