"""Issue 625: the metadata cache as the administrator sees it — how many answers are kept, their size, their
kinds — and emptied at their word (every answer is then asked again). How they are kept is set through the
configuration (``media.metadataCache.*``)."""

from datetime import datetime
from typing import Annotated

from fastapi import APIRouter, Response
from pydantic import BaseModel

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.modules.media.api.router import Module
from portalab.modules.media.permissions import MEDIA_MANAGE

router = APIRouter(prefix="/api/v1", tags=["media"])
Manager = Annotated[Principal, require(MEDIA_MANAGE)]


class MetadataCacheOut(BaseModel):
    mode: str
    stored: int  # answers kept in the database
    bytes: int  # their size there
    memory: int  # answers kept in memory
    oldest: datetime | None  # when the oldest kept answer was asked
    kinds: dict[str, int]  # answers kept by kind (saga, series, person, extras…)


@router.get("/admin/media/metadata-cache", response_model=MetadataCacheOut)
async def metadata_cache(_: Manager, module: Module) -> MetadataCacheOut:
    stats = await module.lookups.stats()
    return MetadataCacheOut(
        mode=stats.mode,
        stored=stats.stored,
        bytes=stats.bytes,
        memory=stats.memory,
        oldest=stats.oldest,
        kinds=stats.kinds,
    )


@router.delete("/admin/media/metadata-cache", status_code=204)
async def clear_metadata_cache(_: Manager, module: Module) -> Response:
    await module.lookups.clear()
    return Response(status_code=204)
