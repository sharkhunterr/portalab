"""``ImageService`` (T013; R11): images are fetched **through the connector's provider** (never hot-linked),
validated (size, format, dimensions, decompression bombs) and re-encoded by Pillow (metadata stripped),
stored in the blob store and served by Media's own endpoint — no source URL or token reaches a client.
A failed fetch leaves the placeholder; it never breaks the catalog."""

import asyncio
import io
import warnings
from datetime import timedelta
from typing import Any
from uuid import UUID

from PIL import Image as PILImage
from PIL import UnidentifiedImageError
from sqlalchemy import String, case, cast, delete, func, literal, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.media import LIBRARY, SourceUnavailable, unwrap
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.blobstore import BlobNotFound, BlobStore
from portalab.core.db import Database
from portalab.core.jobs.models import Job
from portalab.core.jobs.queue import BULK_QUEUE, enqueue
from portalab.core.time import Clock, utc_now
from portalab.modules.media.common import payload_hash
from portalab.modules.media.identity.resolver import MediaNotFound
from portalab.modules.media.models import Image, MediaObject, SourceItem
from portalab.modules.media.observability import log, metrics

JOB = "media.fetch_image"
PER_SOURCE = 2
RETRY_LATER = timedelta(minutes=10)
BACKFILL_SPACING = timedelta(seconds=3)
# issue 576: a catch-up after a restore relies on the per-source lanes, not on a 3 s spacing (26 000 covers
# took ~22 h); queued in batches, each committed, what the portal shows first
CATCH_UP_SPACING = timedelta(milliseconds=250)
CATCH_UP_BATCH = 500
VERIFY_BATCH = 2_000
PENDING = ("queued", "running", "failed")
WORKS = ("movie", "series", "book", "audiobook", "album", "game")
MAX_BYTES = 8 * 1024 * 1024
MAX_SIDE = 8000
OUTPUT_SIDE = 1000
FORMATS = frozenset({"PNG", "JPEG", "WEBP", "GIF"})
CONTENT_TYPE = "image/jpeg"


class InvalidImage(ValueError):
    pass


def normalize_image(data: bytes, side: int | None = None) -> bytes:
    """An untrusted picture decoded and saved afresh as a JPEG at most ``side`` pixels wide or high."""
    if not data or len(data) > MAX_BYTES:
        raise InvalidImage("size")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", PILImage.DecompressionBombWarning)
            with PILImage.open(io.BytesIO(data)) as probe:
                image_format, (width, height) = probe.format, probe.size
                probe.verify()
            if image_format not in FORMATS or not (1 <= width <= MAX_SIDE and 1 <= height <= MAX_SIDE):
                raise InvalidImage("format")
            with PILImage.open(io.BytesIO(data)) as image:
                image.seek(0)
                frame = image.convert("RGB")
    except InvalidImage:
        raise
    except (UnidentifiedImageError, OSError, ValueError, SyntaxError, PILImage.DecompressionBombError) as exc:
        raise InvalidImage("undecodable") from exc
    except PILImage.DecompressionBombWarning as exc:
        raise InvalidImage("bomb") from exc
    frame.thumbnail((side or OUTPUT_SIDE, side or OUTPUT_SIDE))
    output = io.BytesIO()
    frame.save(output, format="JPEG", quality=85, optimize=True)  # fresh file: no EXIF/ICC/comments
    return output.getvalue()


class ImageService:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        blobs: BlobStore | None,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.blobs = blobs
        self.clock = clock
        self._gates: dict[UUID, asyncio.Semaphore] = {}

    def _gate(self, service_id: UUID) -> asyncio.Semaphore:
        """027: a few covers at a time per source — a whole library at once would trip its guard."""
        return self._gates.setdefault(service_id, asyncio.Semaphore(PER_SOURCE))

    async def later(self, object_id: UUID) -> None:
        """027: the source is busy or out: try this cover again in a while — without spending the job's
        attempts, so a long outage does not leave placeholders for good."""
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await enqueue(
                uow.session,
                kind=JOB,
                queue=BULK_QUEUE,
                payload={"object": str(object_id)},
                dedup_key=f"{JOB}:{object_id}:later:{now.strftime('%Y%m%d%H')}{now.minute // 10}",
                run_at=now + RETRY_LATER,
                clock=self.clock,
            )

    async def _postpone(self, object_id: UUID, exc: Exception) -> bool:
        """A busy or unreachable source: the cover is tried again later instead of leaving the placeholder
        for good — and without hammering the source meanwhile."""
        metrics.increment("media.images.retried")
        log.info("media image fetch postponed", extra={"reason": type(exc).__name__})
        await self.later(object_id)
        return False

    async def schedule(self, session: AsyncSession, object_id: UUID) -> None:
        row = await session.get(MediaObject, object_id)
        ref = (row.effective or {}).get("image") if row is not None else None
        if ref:
            await enqueue(
                session,
                kind=JOB,
                queue=BULK_QUEUE,
                payload={"object": str(object_id)},
                dedup_key=f"{JOB}:{object_id}:{payload_hash({'ref': ref})[:16]}",
                clock=self.clock,
            )

    def _provider(self, service_id: UUID) -> Any | None:
        try:
            providers = self.capabilities.system_providers(LIBRARY)
        except Exception:
            return None
        for registration in providers:
            if registration.instance_ref == str(service_id):
                return registration.provider
        return None

    async def fetch(self, object_id: UUID) -> bool:
        """Fetch the effective image of one object through its source's provider (job handler body)."""
        if self.blobs is None:
            return False
        async with self.database.session() as session:
            row = await session.get(MediaObject, object_id)
            if row is None:
                return False
            ref = (row.effective or {}).get("image")
            source = (row.field_provenance or {}).get("image")
            if not ref or not source:
                return False
            # one source may hold the same title twice (a film in two libraries, 4K and HD…): take the
            # item whose payload carries this image reference, preferring active ones
            candidates = list(
                (
                    await session.execute(
                        select(SourceItem)
                        .where(SourceItem.object_id == object_id, SourceItem.source_system == source)
                        .order_by(SourceItem.active.desc(), SourceItem.last_seen_at.desc())
                    )
                ).scalars()
            )
            item = next((c for c in candidates if (c.payload or {}).get("image") == ref), None) or (
                candidates[0] if candidates else None
            )
            existing = (
                await session.execute(
                    select(Image).where(Image.object_id == object_id, Image.role == "poster")
                )
            ).scalar_one_or_none()
        if item is None:
            return False
        # issue 576: a row whose file is gone (a backup restored without the images) is fetched again
        if existing is not None and existing.source_ref == ref and await self.blobs.exists(existing.blob_key):
            return False
        provider = self._provider(item.service_id)
        if provider is None:
            # the source service is not provided in this process (yet): retried by the job queue
            raise LookupError("the image source is not available in this process")
        try:
            async with self._gate(item.service_id):
                raw = unwrap(await asyncio.wait_for(provider.fetch_image(ref), timeout=20))
            data = normalize_image(bytes(raw))
        except SourceUnavailable as exc:
            if exc.state != "not_found":
                return await self._postpone(object_id, exc)
            metrics.increment("media.images.failed")  # the source has no such image: final
            log.info("media image not fetched", extra={"reason": "not_found"})
            return False
        except InvalidImage as exc:  # the source's image itself is unusable: final
            metrics.increment("media.images.failed")
            log.info("media image not fetched", extra={"reason": type(exc).__name__})
            return False
        except (TimeoutError, ConnectionError, OSError) as exc:
            return await self._postpone(object_id, exc)
        stored = await self.blobs.put("media", data, content_type=CONTENT_TYPE)
        values = {
            "blob_key": stored.key,
            "content_hash": payload_hash({"sha": stored.key}),
            "source_ref": ref,
            "source_item_id": item.id,
            "created_at": utc_now(self.clock),
        }
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(Image)
                .values(object_id=object_id, role="poster", **values)
                .on_conflict_do_update(constraint="uq_images_object_role", set_=values)
            )
        metrics.increment("media.images.stored")
        return True

    async def forget_missing(self) -> int:
        """Issue 576: the stored covers whose file is gone (a backup restored without the images, a disk
        cleaned) are forgotten, so the catch-up fetches them again. Answers how many."""
        if self.blobs is None:
            return 0
        forgotten = 0
        last: UUID | None = None
        while True:
            async with self.database.session() as session:
                query = select(Image.id, Image.blob_key).order_by(Image.id).limit(VERIFY_BATCH)
                if last is not None:
                    query = query.where(Image.id > last)
                rows = (await session.execute(query)).all()
            if not rows:
                return forgotten
            last = rows[-1][0]
            gone = [image_id for image_id, key in rows if not await self.blobs.exists(key)]
            if gone:
                async with self.database.unit_of_work() as uow:
                    await uow.session.execute(delete(Image).where(Image.id.in_(gone)))
                forgotten += len(gone)

    async def catch_up(self) -> int:
        """Issue 576 (after 569): every cover missing — forgotten files first — queued again, what the portal
        shows first (works by most recent, then seasons, then episodes and tracks), in committed batches with
        a short spacing; a title already waiting for its cover is left alone. Answers how many were queued."""
        forgotten = await self.forget_missing()
        queued = 0
        while True:
            batch = await self.backfill(
                limit=CATCH_UP_BATCH, spacing=CATCH_UP_SPACING, start=queued, tag="catchup"
            )
            queued += batch
            if batch < CATCH_UP_BATCH:
                break
        log.info("media images catch-up", extra={"fields": {"forgotten": forgotten, "queued": queued}})
        return queued

    async def missing(self) -> int:
        """Issue 576: titles with a cover reference and no stored cover (what a catch-up has left to do)."""
        async with self.database.session() as session:
            return int(
                await session.scalar(
                    select(func.count())
                    .select_from(MediaObject)
                    .outerjoin(Image, (Image.object_id == MediaObject.id) & (Image.role == "poster"))
                    .where(
                        Image.id.is_(None),
                        MediaObject.status == "active",
                        MediaObject.effective["image"].astext.is_not(None),
                    )
                )
                or 0
            )

    async def heal(self, image_id: UUID) -> None:
        """Issue 576: a cover asked for whose file is gone — forgotten and fetched again (the placeholder
        shows meanwhile)."""
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(Image, image_id)
            if row is None:
                return
            object_id = row.object_id
            await uow.session.delete(row)
            await self.schedule(uow.session, object_id)

    async def backfill(
        self,
        limit: int = 300,
        *,
        spacing: timedelta = BACKFILL_SPACING,
        start: int = 0,
        tag: str = "backfill",
    ) -> int:
        """027: titles with an image reference but no stored image (a failed fetch) are queued again — issue
        487: once a day each (a cover its source does not have was asked for again every hour or two), the
        ones not tried yet today first."""
        now = utc_now(self.clock)
        day = now.strftime("%Y%m%d")
        tried_today = (
            select(literal(1))
            .where(
                Job.queue == BULK_QUEUE,
                Job.dedup_key == func.concat(f"{JOB}:", cast(MediaObject.id, String), f":{tag}:{day}"),
            )
            .exists()
        )
        waiting = (  # issue 576: a cover already waiting (queued any day, or retrying) is not queued twice
            select(literal(1))
            .where(
                Job.kind == JOB,
                Job.status.in_(PENDING),
                Job.payload["object"].astext == cast(MediaObject.id, String),
            )
            .exists()
        )
        shown_first = case((MediaObject.kind.in_(WORKS), 0), (MediaObject.kind == "season", 1), else_=2)
        async with self.database.unit_of_work() as uow:
            missing = (
                (
                    await uow.session.execute(
                        select(MediaObject.id)
                        .outerjoin(Image, (Image.object_id == MediaObject.id) & (Image.role == "poster"))
                        .where(
                            Image.id.is_(None),
                            MediaObject.status == "active",
                            MediaObject.effective["image"].astext.is_not(None),
                            ~tried_today,
                            ~waiting,
                        )
                        .order_by(
                            shown_first,
                            func.coalesce(MediaObject.available_at, MediaObject.created_at).desc(),
                            MediaObject.id,
                        )
                        .limit(limit)
                    )
                )
                .scalars()
                .all()
            )
            for index, object_id in enumerate(missing):
                await enqueue(
                    uow.session,
                    kind=JOB,
                    queue=BULK_QUEUE,
                    payload={"object": str(object_id)},
                    dedup_key=f"{JOB}:{object_id}:{tag}:{day}",
                    # spread out: the source is not hammered (other work runs in its own lanes)
                    run_at=now + spacing * (start + index),
                    clock=self.clock,
                )
        return len(missing)

    async def run(self, payload: dict[str, object]) -> None:
        await self.fetch(UUID(str(payload["object"])))

    async def content(self, image_id: UUID, known: str | None = None) -> tuple[str, bytes | None]:
        """The image and its tag (its content); no bytes when the browser already holds that one — #272: a
        poster fetched again keeps its address, the tag tells it apart."""
        async with self.database.session() as session:
            row = await session.get(Image, image_id)
        if row is None or self.blobs is None:
            raise MediaNotFound("This image does not exist.")
        tag = f'"{row.content_hash[:32]}"'
        if known == tag:
            return tag, None
        try:
            return tag, await self.blobs.get(row.blob_key)
        except BlobNotFound:
            await self.heal(image_id)  # issue 576: fetched again; the placeholder shows meanwhile
            raise MediaNotFound("This image is being fetched again.") from None

    async def for_object(self, session: AsyncSession, object_id: UUID) -> UUID | None:
        return (
            await session.execute(
                select(Image.id).where(Image.object_id == object_id, Image.role == "poster")
            )
        ).scalar_one_or_none()
