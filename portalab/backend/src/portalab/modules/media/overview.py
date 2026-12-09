"""Issue 579 — the media at a glance, for the administration: how many titles of each kind (available,
with their cover), how well they are identified (TMDB, TheTVDB, IMDb, IGDB, Hardcover, ISBN… ids per kind),
what each service brings, how the metadata enrichment stands, the covers still to fetch and what arrived
lately. Read only, a few grouped queries over the catalog (no title is listed)."""

from collections.abc import Mapping
from datetime import timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.core.jobs.models import Job
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import ExternalId, Image, MediaObject, ObjectMetadata, SourceItem

WORKS = ("movie", "series", "book", "audiobook", "comic", "manga", "magazine", "game", "album")
UNITS = ("season", "episode", "track")
IMAGE_JOBS = ("media.fetch_image", "media.images_catch_up")
PENDING = ("queued", "running")
RECENT = (("day", timedelta(days=1)), ("week", timedelta(days=7)), ("month", timedelta(days=30)))


async def media_overview(
    session: AsyncSession, names: Mapping[str, str], clock: Clock | None = None
) -> dict[str, Any]:
    """The catalog's figures; ``names``: the services' names by id (an unknown one keeps its id)."""
    active = MediaObject.status == "active"
    kinds_rows = await session.execute(
        select(
            MediaObject.kind,
            func.count(),
            func.count().filter(MediaObject.available.is_(True)),
            func.count(Image.id),
            func.count().filter(MediaObject.effective["image"].astext.is_not(None)),
        )
        .outerjoin(Image, (Image.object_id == MediaObject.id) & (Image.role == "poster"))
        .where(active)
        .group_by(MediaObject.kind)
    )
    kinds = [
        {"kind": kind, "total": total, "available": available, "posters": posters, "with_image": refs}
        for kind, total, available, posters, refs in kinds_rows.all()
    ]
    kinds.sort(key=lambda k: (k["kind"] not in WORKS, -k["total"]))

    coverage_rows = await session.execute(
        select(MediaObject.kind, ExternalId.scheme, func.count(func.distinct(MediaObject.id)))
        .join(ExternalId, ExternalId.object_id == MediaObject.id)
        .where(active, MediaObject.kind.in_(WORKS))
        .group_by(MediaObject.kind, ExternalId.scheme)
    )
    coverage = [{"kind": k, "scheme": s, "count": n} for k, s, n in coverage_rows.all()]
    coverage.sort(key=lambda c: (c["kind"], -c["count"]))

    source_rows = await session.execute(
        select(SourceItem.service_id, MediaObject.kind, func.count(func.distinct(MediaObject.id)))
        .join(MediaObject, MediaObject.id == SourceItem.object_id)
        .where(active)
        .group_by(SourceItem.service_id, MediaObject.kind)
    )
    by_service: dict[UUID, dict[str, int]] = {}
    for service_id, kind, n in source_rows.all():
        by_service.setdefault(service_id, {})[kind] = n
    sources = [
        {
            "service_id": str(service_id),
            "name": names.get(str(service_id), str(service_id)),
            "kinds": dict(sorted(counts.items(), key=lambda kv: -kv[1])),
            "titles": sum(n for kind, n in counts.items() if kind in WORKS),
        }
        for service_id, counts in by_service.items()
    ]
    sources.sort(key=lambda s: str(s["name"]).lower())

    enrichment_rows = await session.execute(
        select(ObjectMetadata.provider, ObjectMetadata.status, func.count()).group_by(
            ObjectMetadata.provider, ObjectMetadata.status
        )
    )
    providers: dict[str, dict[str, int]] = {}
    for provider, state, n in enrichment_rows.all():
        providers.setdefault(provider, {"found": 0, "missing": 0, "error": 0})[state] = n
    enrichment = [
        {"provider": provider, "name": names.get(provider, provider), **counts}
        for provider, counts in sorted(providers.items())
    ]

    job_rows = await session.execute(
        select(Job.kind, Job.status, func.count())
        .where(Job.kind.in_(IMAGE_JOBS), Job.status.in_(PENDING))
        .group_by(Job.kind, Job.status)
    )
    pending = {"queued": 0, "running": 0}
    for _kind, state, n in job_rows.all():
        pending[state] += n

    now = utc_now(clock)
    recent_rows = await session.execute(
        select(
            *(
                func.count().filter(MediaObject.first_seen_at >= now - span).label(name)
                for name, span in RECENT
            )
        ).where(active, MediaObject.kind.in_(WORKS))
    )
    recent = dict(zip((name for name, _ in RECENT), recent_rows.one(), strict=True))

    return {
        "kinds": kinds,
        "coverage": coverage,
        "sources": sources,
        "enrichment": enrichment,
        "images": {
            "stored": sum(k["posters"] for k in kinds),
            "with_image": sum(k["with_image"] for k in kinds),
            "queued": pending["queued"],
            "running": pending["running"],
        },
        "recent": recent,
    }
