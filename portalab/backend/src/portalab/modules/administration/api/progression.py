"""Progression reset API (issue 557): every member back to zero on the levels — what would go, then the reset
itself, confirmed by the word of the interface's language (``RESET``, ``RÉINITIALISER``) and the password,
after a backup encrypted with the passphrase given.

``economy.manage`` (core catalog: sensitive, every decision audited, an AI or an automation needs a
confirmation token for it) is the right it takes: erasing the economy is the economy's management at its
widest, and a dedicated permission would only be held by the same people. The backup the reset makes stays in
the portal's folder, downloadable with ``configuration.manage`` only."""

from typing import Annotated, Any

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import Unavailable
from portalab.modules.administration.api.routes import Module
from portalab.modules.administration.progression_reset import WORDS, ResetNotConfirmed, confirmed

router = APIRouter(prefix="/api/v1", tags=["administration"])
PERMISSION = "economy.manage"
Manager = Annotated[Principal, require(PERMISSION)]


class ProgressionResetPreviewOut(BaseModel):
    members: int
    counts: dict[str, dict[str, int]]  # per participant (``gamification``, ``marketplace``…), named totals
    backup: bool  # whether the portal can make the backup the reset needs
    words: dict[str, str]  # the confirmation word of each interface language


class ProgressionResetIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    confirm: str = Field(min_length=1, max_length=40)  # the word, typed
    password: str = Field(min_length=1, max_length=1024)
    passphrase: str = Field(min_length=12, max_length=512)  # the backup's, made before anything is erased


class ProgressionResetOut(BaseModel):
    reset: str
    members: int
    erased: dict[str, dict[str, int]]
    rows: dict[str, dict[str, int]]
    backup: str  # the archive's name in the backups
    preferences: int  # looks a member no longer owns, back to the default


@router.get("/admin/gamification/progression-reset/preview", response_model=ProgressionResetPreviewOut)
async def progression_reset_preview(_: Manager, module: Module) -> dict[str, Any]:
    return {**await module.progression_reset.preview(), "words": WORDS}


@router.post("/admin/gamification/progression-reset", response_model=ProgressionResetOut)
async def progression_reset(
    principal: Manager, body: ProgressionResetIn, request: Request, module: Module
) -> dict[str, Any]:
    """The word first, then the password (step-up, the sign-in's throttling with it), then the reset."""
    if not confirmed(body.confirm):
        raise ResetNotConfirmed("Type the confirmation word to confirm.")
    identity = getattr(request.app.state, "identity_module", None)
    if identity is None:
        raise Unavailable("Accounts are not available.", code="identity.unavailable")
    client = request.client.host if request.client else None
    await identity.auth.reauthenticate(principal, body.password, client_ip=client)
    return await module.progression_reset.run(principal, body.passphrase)
