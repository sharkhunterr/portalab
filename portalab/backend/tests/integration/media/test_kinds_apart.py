"""#612 — TMDB and TVDB number films, series, seasons and episodes apart (607 is the film *Men in Black* and
the series *The Powerpuff Girls*): a series never lands on the film sharing its number, and the titles that
took one before are untangled — the series gets its own page back, its seasons, its plays."""

from uuid import UUID, uuid4

import pytest
from sqlalchemy import select, text, update

from portalab.capabilities.media.testkit import library_record
from portalab.core.time import FixedClock
from portalab.modules.media.models import Activity, ExternalId, MediaObject, SourceItem
from tests.integration.media.conftest import MediaHarness

pytestmark = pytest.mark.integration

FILM = {"tmdb": "607", "imdb": "tt0119654", "tvdb": "183"}
SERIES = {"tmdb": "607", "imdb": "tt0175058", "tvdb": "76200"}


def film() -> object:
    return library_record("m607", title="Men in Black", year=1997, ids=FILM, duration_s=5880)


def series() -> list[object]:
    return [
        library_record("s607", kind="series", title="Les Super Nanas", year=1998, ids=SERIES),
        library_record("s607-1", kind="season", title="Season 1", parent="s607", position=1),
        library_record("s607-1-1", kind="episode", title="Mojo Jojo", parent="s607-1", position=1),
    ]


async def titles(media: MediaHarness) -> dict[str, tuple[UUID, str, UUID | None]]:
    async with media.database.session() as session:
        rows = await session.execute(
            select(MediaObject.title, MediaObject.id, MediaObject.kind, MediaObject.parent_id).where(
                MediaObject.status == "active"
            )
        )
        return {title: (object_id, kind, parent) for title, object_id, kind, parent in rows}


async def ids_of(media: MediaHarness, object_id: UUID) -> set[tuple[str, str, str]]:
    async with media.database.session() as session:
        rows = await session.execute(
            select(ExternalId.scheme, ExternalId.value, ExternalId.kind).where(
                ExternalId.object_id == object_id
            )
        )
        return {tuple(row) for row in rows}  # type: ignore[misc]


async def test_a_film_and_a_series_sharing_a_number_stay_apart(media: MediaHarness) -> None:
    plex = media.service(1, "plex")
    await media.module.library.upsert([film()], plex)  # type: ignore[list-item]
    await media.module.library.upsert(series(), plex)  # type: ignore[arg-type]
    found = await titles(media)
    men, nanas = found["Men in Black"], found["Les Super Nanas"]
    assert men[0] != nanas[0] and (men[1], nanas[1]) == ("movie", "series")
    assert ("tmdb", "607", "movie") in await ids_of(media, men[0])
    assert ("tmdb", "607", "series") in await ids_of(media, nanas[0])
    assert found["Season 1"][2] == nanas[0]  # the season under its series, not the film
    # another library's copy of each joins its own title through the shared number
    jelly = media.service(2, "jellyfin")
    await media.module.library.upsert(
        [
            library_record("jm", title="Men in Black", ids={"tmdb": "607"}),
            library_record("js", kind="series", title="The Powerpuff Girls", ids={"tmdb": "607"}),
        ],  # type: ignore[list-item]
        jelly,
    )
    async with media.database.session() as session:
        joined = dict(
            (
                await session.execute(
                    select(SourceItem.external_id, SourceItem.object_id).where(
                        SourceItem.service_id == jelly.service_id
                    )
                )
            ).all()
        )
    assert joined == {"jm": men[0], "js": nanas[0]}


async def test_a_tangled_film_gives_its_series_back(media: MediaHarness, clock: FixedClock) -> None:
    plex = media.service(1, "plex")
    await media.module.library.upsert([film()], plex)  # type: ignore[list-item]
    await media.module.library.upsert(series(), plex)  # type: ignore[arg-type]
    before = await titles(media)
    men, nanas, season = before["Men in Black"][0], before["Les Super Nanas"][0], before["Season 1"][0]
    episode = before["Mojo Jojo"][0]
    # the state before #612: the series' item on the film, its ids and its season too, its own title gone
    async with media.database.unit_of_work() as uow:
        s = uow.session
        await s.execute(update(SourceItem).where(SourceItem.object_id == nanas).values(object_id=men))
        await s.execute(text("DELETE FROM media.external_ids WHERE object_id = :o"), {"o": nanas})
        await s.execute(
            text(
                "INSERT INTO media.external_ids (scheme, value, kind, object_id)"
                " VALUES ('tvdb', '76200', 'movie', :o), ('imdb', 'tt0175058', 'movie', :o)"
            ),
            {"o": men},
        )
        await s.execute(text("DELETE FROM media.field_candidates WHERE object_id = :o"), {"o": nanas})
        await s.execute(update(MediaObject).where(MediaObject.id == season).values(parent_id=men))
        await s.execute(text("DELETE FROM media.objects WHERE id = :o"), {"o": nanas})
        await s.execute(  # the series' poster, stored for the film
            text(
                "INSERT INTO media.images (id, object_id, role, blob_key, content_hash, source_ref,"
                " source_item_id, created_at) SELECT gen_random_uuid(), :o, 'poster', 'media/x', 'x',"
                " 'series-poster', id, now() FROM media.source_items WHERE external_id = 's607'"
            ),
            {"o": men},
        )
        s.add(
            Activity(
                service_id=plex.service_id,
                ref=str(uuid4()),
                family="plex",
                priority=20,
                counted=True,
                external_user_id="1",
                kind="episode",
                title="Mojo Jojo",
                object_id=episode,
                work_id=men,  # counted for the film
                item_external_id="s607-1-1",
                ids={},
                started_at=clock.now(),
                watched_s=1300.0,
                duration_s=1300.0,
                progress=1.0,
                received_at=clock.now(),
            )
        )
    untangler = media.module.untangler
    async with media.database.session() as session:
        assert set(await untangler.tangled(session)) == {men, season}  # the season sits under the film

    assert await untangler.run() == 2  # the film untangled, and its stray poster gone
    assert await untangler.run() == 0  # nothing left: the periodic job costs a query

    after = await titles(media)
    assert after["Men in Black"][0] == men and after["Men in Black"][1] == "movie"
    back = after["Les Super Nanas"]
    assert back[1] == "series" and back[0] != men
    assert after["Season 1"][2] == back[0]  # the season follows its series again
    assert await ids_of(media, men) == {(s, v, "movie") for s, v in FILM.items()}
    assert {(s, v, "series") for s, v in SERIES.items()} <= await ids_of(media, back[0])
    async with media.database.session() as session:
        play = (await session.execute(select(Activity.object_id, Activity.work_id))).one()
        dirty = (await session.execute(text("SELECT count(*) FROM media.activity_dirty_days"))).scalar()
    assert tuple(play) == (episode, back[0]) and dirty  # the play counts for the series, its day rebuilt
    async with media.database.session() as session:  # the film's own poster is fetched again
        assert not await session.scalar(text("SELECT count(*) FROM media.images"))


async def test_a_film_that_took_an_episode_leaves_its_season(media: MediaHarness) -> None:
    plex = media.service(1, "plex")
    await media.module.library.upsert([film()], plex)  # type: ignore[list-item]
    await media.module.library.upsert(series(), plex)  # type: ignore[arg-type]
    before = await titles(media)
    men, season, episode = before["Men in Black"][0], before["Season 1"][0], before["Mojo Jojo"][0]
    # before #612: the episode's item on the film (a TVDB episode number = the film's), the film under the
    # episode's season, at its place
    async with media.database.unit_of_work() as uow:
        s = uow.session
        await s.execute(update(SourceItem).where(SourceItem.object_id == episode).values(object_id=men))
        await s.execute(text("DELETE FROM media.field_candidates WHERE object_id = :o"), {"o": episode})
        await s.execute(text("DELETE FROM media.external_ids WHERE object_id = :o"), {"o": episode})
        await s.execute(text("DELETE FROM media.objects WHERE id = :o"), {"o": episode})
        await s.execute(update(MediaObject).where(MediaObject.id == men).values(parent_id=season, position=1))

    assert await media.module.untangler.run() == 1
    assert await media.module.untangler.run() == 0
    after = await titles(media)
    assert after["Men in Black"] == (men, "movie", None)
    assert after["Mojo Jojo"][1:] == ("episode", season)
    async with media.database.session() as session:
        assert await session.scalar(select(MediaObject.position).where(MediaObject.id == men)) is None


async def test_a_title_under_a_parent_it_cannot_have_is_set_free(media: MediaHarness) -> None:
    plex = media.service(1, "plex")
    await media.module.library.upsert([film()], plex)  # type: ignore[list-item]
    await media.module.library.upsert(series(), plex)  # type: ignore[arg-type]
    before = await titles(media)
    men, nanas = before["Men in Black"][0], before["Les Super Nanas"][0]
    async with media.database.unit_of_work() as uow:  # no stranger left, only the film's wrong parent
        await uow.session.execute(update(MediaObject).where(MediaObject.id == men).values(parent_id=nanas))
    assert await media.module.untangler.run() == 1
    assert (await titles(media))["Men in Black"][2] is None
    assert (await titles(media))["Season 1"][2] == nanas  # a season stays under its series
