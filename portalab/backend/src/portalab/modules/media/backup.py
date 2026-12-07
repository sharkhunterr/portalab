"""Issue 569 — the media's covers left out of a restored backup (an archive saved without the images): the
hourly catch-up of failed covers takes 300 at a time, days for a whole library. The restore queues one
catch-up of them all instead, in its own transaction; the worker fetches them as soon as it starts."""

from typing import Any

from portalab.core.jobs.queue import enqueue

FOLDER = "blobs/media"
CATCH_UP_JOB = "media.images_catch_up"
CATCH_UP_LIMIT = 1_000_000  # every title with a cover reference and no stored image


class MediaLeftOut:
    async def left_out(self, session: Any, folders: frozenset[str]) -> None:
        if FOLDER not in folders:
            return
        await enqueue(session, kind=CATCH_UP_JOB, dedup_key=f"{CATCH_UP_JOB}:restore", max_attempts=3)
