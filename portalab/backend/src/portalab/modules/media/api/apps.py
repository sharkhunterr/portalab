"""Issue 548: whether the Media Center's apps (the phone app ``/app``, the TV app ``/tv``) are open to the
members who may watch — the administrator's ``media.apps.enabled``; the portal shows their links and opens
them only then."""

from fastapi import APIRouter
from pydantic import BaseModel

from portalab.modules.media.api.router import Module, Reader

router = APIRouter(prefix="/api/v1", tags=["media"])


class MediaAppsOut(BaseModel):
    enabled: bool
    trailers: bool = False  # issue 667: a title's trailer plays behind its page in the phone app


@router.get("/media/apps", response_model=MediaAppsOut)
async def media_apps(_: Reader, module: Module) -> MediaAppsOut:
    return MediaAppsOut(enabled=await module.apps_enabled(), trailers=await module.background_trailers())
