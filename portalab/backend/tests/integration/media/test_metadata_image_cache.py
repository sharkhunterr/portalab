"""Issue 571 — the metadata providers' pictures: fetched once, then served from the blob store after a restart
too (the link was kept in memory only); the ones unused for two months are swept with their files, and so
are the files nobody points at (left from before)."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest

from portalab.core.blobstore import FileSystemBlobStore
from portalab.core.db import Database
from portalab.modules.media.insights.image_cache import KEEP, NAMESPACE, MetadataImageCache

pytestmark = pytest.mark.integration


class Clock:
    def __init__(self, now: datetime) -> None:
        self.at = now

    def now(self) -> datetime:
        return self.at


async def test_a_picture_survives_a_restart_and_old_ones_go(database: Database, tmp_path: Path) -> None:
    blobs = FileSystemBlobStore(tmp_path / "blobs")
    clock = Clock(datetime(2026, 12, 8, 9, 0, tzinfo=UTC))
    first = MetadataImageCache(database, blobs, clock)
    await first.put(("/poster.jpg", "w500"), b"poster", "image/jpeg")
    await first.put(("artwork:/logo.png", "full"), b"logo", "image/png")

    restarted = MetadataImageCache(database, blobs, clock)  # nothing in memory: read from the database
    assert await restarted.get(("/poster.jpg", "w500")) == b"poster"
    assert await restarted.get(("/never.jpg", "w500")) is None

    orphan = await blobs.put(NAMESPACE, b"left from before", content_type="image/jpeg")
    keys = [key async for key in blobs.keys(NAMESPACE)]
    assert orphan.key in keys and len(keys) == 3

    clock.at += KEEP - timedelta(days=1)
    assert await restarted.get(("/poster.jpg", "w500")) == b"poster"  # used: its day moves on
    clock.at += timedelta(days=2)
    assert await restarted.sweep() == 2  # the logo unused for two months, and the orphan
    assert await restarted.count() == 1
    assert len([key async for key in blobs.keys(NAMESPACE)]) == 1  # the poster's file alone is left
    assert await MetadataImageCache(database, blobs, clock).get(("/poster.jpg", "w500")) == b"poster"
    assert await MetadataImageCache(database, blobs, clock).get(("artwork:/logo.png", "full")) is None
