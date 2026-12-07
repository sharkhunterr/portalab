"""Issue 571 — the metadata providers' pictures (TMDB, fanart.tv), fetched once then served from the blob
store: which picture is which lives in ``media.metadata_images`` (it lived in memory, lost at every restart:
the stored pictures were never read again and never removed). A picture unused for ``KEEP`` goes, its file
with it; files nobody points at (the ones left from before) are removed by the same sweep."""

from datetime import datetime, timedelta

from sqlalchemy import delete, func, select, update
from sqlalchemy.dialects.postgresql import insert

from portalab.core.blobstore import BlobNotFound, BlobStore
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import MetadataImage

NAMESPACE = "media-metadata"
KEEP = timedelta(days=60)  # a picture nobody looked at for two months is fetched again if wanted
TOUCH = timedelta(days=1)  # ``used_at`` moves at most once a day (no write on every view)
MEMORY = 5000

Key = tuple[str, str]


class MetadataImageCache:
    def __init__(self, database: Database, blobs: BlobStore, clock: Clock | None = None) -> None:
        self.database = database
        self.blobs = blobs
        self.clock = clock
        self._memory: dict[Key, tuple[str, datetime]] = {}  # the blob, and when its use was last written

    async def get(self, key: Key) -> bytes | None:
        """The stored picture, or ``None`` (never fetched, or its file is gone)."""
        now = utc_now(self.clock)
        known = self._memory.get(key)
        if known is None:
            async with self.database.session() as session:
                row = await session.get(MetadataImage, key)
            if row is None:
                return None
            known = (row.blob_key, row.used_at)
        blob_key, used_at = known
        if now - used_at > TOUCH:  # seen again: kept from the sweep (written once a day at most)
            await self._touch(key)
            used_at = now
        self._remember(key, blob_key, used_at)
        try:
            return await self.blobs.get(blob_key)
        except (BlobNotFound, OSError):
            self._memory.pop(key, None)
            return None

    async def put(self, key: Key, data: bytes, content_type: str) -> None:
        stored = await self.blobs.put(NAMESPACE, data, content_type=content_type)
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(MetadataImage)
                .values(ref=key[0][:500], size=key[1][:32], blob_key=stored.key, created_at=now, used_at=now)
                .on_conflict_do_update(
                    index_elements=["ref", "size"], set_={"blob_key": stored.key, "used_at": now}
                )
            )
        self._remember(key, stored.key, now)

    async def sweep(self) -> int:
        """Pictures unused for ``KEEP`` forgotten, and every file of the namespace nobody points at removed;
        answers how many files went."""
        cutoff = utc_now(self.clock) - KEEP
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(delete(MetadataImage).where(MetadataImage.used_at < cutoff))
        self._memory.clear()
        listing = getattr(self.blobs, "keys", None)
        if listing is None:  # a store that cannot list its files: the rows are swept, nothing more
            return 0
        async with self.database.session() as session:
            kept = set((await session.execute(select(MetadataImage.blob_key))).scalars())
        removed = 0
        async for blob_key in listing(NAMESPACE):
            if blob_key not in kept and await self.blobs.delete(blob_key):
                removed += 1
        return removed

    async def count(self) -> int:
        async with self.database.session() as session:
            return int(await session.scalar(select(func.count()).select_from(MetadataImage)) or 0)

    async def _touch(self, key: Key) -> None:
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                update(MetadataImage)
                .where(MetadataImage.ref == key[0], MetadataImage.size == key[1])
                .values(used_at=utc_now(self.clock))
            )

    def _remember(self, key: Key, blob_key: str, used_at: datetime) -> None:
        if len(self._memory) >= MEMORY and key not in self._memory:
            self._memory.clear()
        self._memory[key] = (blob_key, used_at)
