"""#272: a poster changed at the source (its reference carries its version) is fetched again, and the
browser, asking by the image's tag, gets the new one — or a 304 while it is the same."""

import io

import httpx
from fastapi import FastAPI
from PIL import Image as PILImage
from sqlalchemy import delete, func, select, update

from portalab.capabilities.media.testkit import PNG_1PX, library_record
from portalab.modules.media.models import MediaObject
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users


def red_png() -> bytes:
    out = io.BytesIO()
    PILImage.new("RGB", (2, 3), (178, 7, 16)).save(out, format="PNG")
    return out.getvalue()


async def test_a_changed_poster_is_fetched_again(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "alex")
    one = media.service(1)
    library = media.library(one)
    library.images["843668:1"], library.images["843668:2"] = PNG_1PX, red_png()
    await media.module.library.upsert(
        [library_record("843668", title="Ce soir je dors chez toi", image="843668:1")], one
    )
    async with media.database.session() as session:
        object_id = (await session.execute(select(MediaObject.id))).scalar_one()
    assert await media.module.images.fetch(object_id)
    assert not await media.module.images.fetch(object_id)  # the same version: nothing to fetch

    await login(client, "alex")
    image_id = (await client.get(f"/api/v1/media/{object_id}")).json()["image_id"]
    first = await client.get(f"/api/v1/media/images/{image_id}")
    assert first.status_code == 200 and first.headers["etag"]
    assert "max-age=3600" in first.headers["cache-control"]
    same = await client.get(
        f"/api/v1/media/images/{image_id}", headers={"If-None-Match": first.headers["etag"]}
    )
    assert same.status_code == 304 and not same.content

    # the poster changed at the source: a new version, fetched again under the same address
    await media.module.library.upsert(
        [library_record("843668", title="Ce soir je dors chez toi", image="843668:2")], one
    )
    assert await media.module.images.fetch(object_id)
    assert (await client.get(f"/api/v1/media/{object_id}")).json()["image_id"] == image_id
    fresh = await client.get(
        f"/api/v1/media/images/{image_id}", headers={"If-None-Match": first.headers["etag"]}
    )
    assert fresh.status_code == 200 and fresh.headers["etag"] != first.headers["etag"]
    with PILImage.open(io.BytesIO(fresh.content)) as poster:
        assert poster.size == (2, 3)


async def test_a_missing_cover_is_tried_again_once_a_day(media: MediaHarness) -> None:
    """Issue 487: the covers left missing (their source has none) are queued again once a day each, the ones
    not tried yet today first — they were asked for again every hour or two, forever."""
    from portalab.core.jobs.models import Job

    one = media.service(1)
    await media.module.library.upsert(
        [library_record(str(n), title=f"Livre {n}", image=f"{n}:1") for n in (101, 102, 103)], one
    )
    images = media.module.images
    # issue 576: a cover still waiting for its first fetch is not queued again
    assert await images.backfill(limit=2) == 0
    async with media.database.unit_of_work() as uow:  # the first fetches ran and failed (no cover there)
        await uow.session.execute(
            update(Job).where(Job.kind == "media.fetch_image").values(status="succeeded")
        )
    assert await images.backfill(limit=2) == 2
    assert await images.backfill(limit=2) == 1  # the one not tried today, not the same two again
    assert await images.backfill(limit=2) == 0
    async with media.database.session() as session:
        keys = (
            await session.execute(select(Job.dedup_key).where(Job.dedup_key.like("%:backfill:%")))
        ).scalars()
        assert len(set(keys)) == 3


async def test_a_restore_without_the_images_is_caught_up(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """Issue 576: covers whose file is gone are forgotten and fetched again — works first, most recent first,
    in a short spacing; a cover asked for while its file is gone is a 404 (placeholder), fetched again."""
    from portalab.core.jobs.models import Job
    from portalab.modules.media.models import Image, MediaObject

    await users(app, media, "alex")
    one = media.service(1)
    library = media.library(one)
    for n in (201, 202, 203):  # three different pictures: three files
        out = io.BytesIO()
        PILImage.new("RGB", (2, 3), (n - 200, 0, 0)).save(out, format="PNG")
        library.images[f"{n}:1"] = out.getvalue()
    await media.module.library.upsert(
        [library_record(str(n), title=f"Film {n}", image=f"{n}:1") for n in (201, 202, 203)], one
    )
    images = media.module.images
    async with media.database.session() as session:
        objects = (await session.execute(select(MediaObject.id))).scalars().all()
    for object_id in objects:
        assert await images.fetch(object_id)
    async with media.database.unit_of_work() as uow:
        await uow.session.execute(delete(Job))
        keys = (await uow.session.execute(select(Image.id, Image.blob_key))).all()
    lost_id, lost_key = keys[0]
    assert await media.module.images.blobs.delete(lost_key)  # type: ignore[union-attr]
    await login(client, "alex")
    missing = await client.get(f"/api/v1/media/images/{lost_id}")
    assert missing.status_code == 404
    async with media.database.session() as session:
        assert await session.get(Image, lost_id) is None
        waiting = (
            (await session.execute(select(Job.kind).where(Job.kind == "media.fetch_image"))).scalars().all()
        )
    assert waiting == ["media.fetch_image"]  # fetched again

    async with media.database.unit_of_work() as uow:
        await uow.session.execute(delete(Job))
    for _, key in keys[1:]:
        await media.module.images.blobs.delete(key)  # type: ignore[union-attr]
    assert await images.catch_up() == 3
    async with media.database.session() as session:
        assert (await session.execute(select(func.count()).select_from(Image))).scalar_one() == 0
        runs = sorted(
            (await session.execute(select(Job.run_at).where(Job.kind == "media.fetch_image"))).scalars()
        )
    assert (runs[-1] - runs[0]).total_seconds() < 1.0  # a short spacing, not 3 s each
    assert await images.catch_up() == 0  # nothing queued twice


async def test_the_administrator_starts_a_covers_catch_up(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """Issue 576: one button queues the catch-up (once per ten minutes); members cannot."""
    from portalab.core.jobs.models import Job

    await users(app, media, "alex", admin="boss")
    await login(client, "alex")
    assert (await client.post("/api/v1/admin/media/images/catch-up")).status_code == 403
    await login(client, "boss")
    first = await client.post("/api/v1/admin/media/images/catch-up")
    assert first.status_code == 202 and first.json() == {"queued": True}
    assert (await client.post("/api/v1/admin/media/images/catch-up")).json() == {"queued": False}
    async with media.database.session() as session:
        kinds = (await session.execute(select(Job.kind).where(Job.kind == "media.images_catch_up"))).scalars()
        assert list(kinds) == ["media.images_catch_up"]
