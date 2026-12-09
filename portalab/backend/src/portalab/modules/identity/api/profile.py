"""Profile routes (T039): own profile and avatar, other members' profiles (visibility-filtered),
onboarding progress."""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import Forbidden, NotFound
from portalab.modules.identity.api.middleware import identity_module
from portalab.modules.identity.api.schemas import (
    MfaConfirm,
    MfaOff,
    MfaSetup,
    MfaStatus,
    OnboardingStep,
    PasswordProof,
    ProfileFieldOut,
    ProfileOut,
    ProfilePatch,
    RecoveryCodes,
)
from portalab.modules.identity.models import UserSession
from portalab.modules.identity.module import IdentityModule
from portalab.modules.identity.services.avatar import MAX_BYTES, InvalidAvatar
from portalab.modules.identity.services.profile import FieldUpdate, ProfileView

router = APIRouter(prefix="/api/v1", tags=["identity"])
Module = Annotated[IdentityModule, Depends(identity_module)]


def _out(view: ProfileView) -> ProfileOut:
    return ProfileOut(
        user_id=view.user_id,
        display_name=view.display_name,
        has_avatar=view.has_avatar,
        fields=[ProfileFieldOut(key=f.key, value=f.value, visibility=f.visibility) for f in view.fields],
    )


@router.patch(
    "/me/profile", response_model=ProfileOut, responses={409: {"description": "user.display_name_taken"}}
)
async def update_profile(
    body: ProfilePatch, module: Module, principal: Principal = require("users.self.manage")
) -> ProfileOut:
    fields = (
        {key: FieldUpdate(value=item.value, visibility=item.visibility) for key, item in body.fields.items()}
        if body.fields is not None
        else None
    )
    view = await module.profiles.update(principal, display_name=body.display_name, fields=fields)
    return _out(view)


@router.put(
    "/me/avatar",
    status_code=status.HTTP_204_NO_CONTENT,
    openapi_extra={
        "requestBody": {
            "required": True,
            "content": {
                t: {"schema": {"type": "string", "format": "binary"}}
                for t in ("image/png", "image/jpeg", "image/webp", "image/gif")
            },
        }
    },
)
async def put_avatar(
    request: Request, module: Module, principal: Principal = require("users.self.manage")
) -> Response:
    data = bytearray()
    async for chunk in request.stream():
        data.extend(chunk)
        if len(data) > MAX_BYTES:
            raise InvalidAvatar("The image is larger than 2 MiB.", extensions={"reason": "too_large"})
    await module.profiles.set_avatar(principal, bytes(data))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/me/avatar", status_code=status.HTTP_204_NO_CONTENT)
async def delete_avatar(module: Module, principal: Principal = require("users.self.manage")) -> Response:
    await module.profiles.remove_avatar(principal)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/users/{user_id}/profile", response_model=ProfileOut)
async def user_profile(
    user_id: UUID, module: Module, principal: Principal = require("users.read")
) -> ProfileOut:
    return _out(await module.profiles.view(principal, user_id))


@router.get(
    "/users/{user_id}/avatar",
    response_class=StreamingResponse,
    responses={200: {"content": {"image/png": {"schema": {"type": "string", "format": "binary"}}}}},
)
async def user_avatar(
    user_id: UUID, module: Module, principal: Principal = require("users.read")
) -> StreamingResponse:
    key, content_type = await module.profiles.avatar(user_id)
    if not await module.ctx.blobs.exists(key):
        # issue 583: a picture lost (a backup restored without its files) is a 404 — the initials show —
        # never an exception once the answer has started
        raise NotFound("This picture is not available.", code="identity.avatar_missing")
    return StreamingResponse(
        module.ctx.blobs.stream(key),
        media_type=content_type,
        headers={"Cache-Control": "private, max-age=300", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/me/onboarding", response_model=list[OnboardingStep])
async def onboarding(
    module: Module, principal: Principal = require("users.self.manage")
) -> list[OnboardingStep]:
    assert principal.user_id is not None
    async with module.ctx.database.session() as session:
        progress = await module.onboarding.progress(session, principal.user_id)
    return [OnboardingStep(step=item.step, completed_at=item.completed_at) for item in progress]


class WelcomeOut(BaseModel):
    enabled: bool
    message: str


@router.get("/me/onboarding/welcome", response_model=WelcomeOut)
async def onboarding_welcome(
    module: Module, principal: Principal = require("users.self.manage")
) -> WelcomeOut:
    """027: whether the welcome is on, and the administrator's message for it."""
    welcome = await module.onboarding.welcome()
    return WelcomeOut(enabled=welcome.enabled, message=welcome.message)


@router.post("/me/onboarding/tours/{tour}/complete", status_code=204)
async def complete_tour(
    tour: str, module: Module, principal: Principal = require("users.self.manage")
) -> Response:
    """#7: a guided tour seen to its end (once per tour; unknown tours are 404)."""
    await module.onboarding.tour_completed(principal, tour)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/me/onboarding/{step}/complete", response_model=list[OnboardingStep])
async def complete_onboarding_step(
    step: str, module: Module, principal: Principal = require("users.self.manage")
) -> list[OnboardingStep]:
    progress = await module.onboarding.complete(principal, step)
    return [OnboardingStep(step=item.step, completed_at=item.completed_at) for item in progress]


class PasswordChange(BaseModel):
    model_config = ConfigDict(extra="forbid")
    current_password: str = Field(min_length=1, max_length=1024)
    new_password: str = Field(min_length=1, max_length=1024)


class PasswordChanged(BaseModel):
    other_sessions_signed_out: int


@router.post(
    "/me/password",
    response_model=PasswordChanged,
    responses={
        409: {"description": "identity.password_not_local (signs in through the single sign-on)"},
        422: {"description": "identity.password_current_wrong, identity.password_unchanged, policy"},
        429: {"description": "auth.throttled"},
    },
)
async def change_password(
    body: PasswordChange,
    request: Request,
    module: Module,
    principal: Principal = require("users.self.manage"),
) -> PasswordChanged:
    """A member changes their own password; their other sessions are signed out, this one stays."""
    signed_out = await module.passwords.change(
        principal,
        body.current_password,
        body.new_password,
        client_ip=request.client.host if request.client else None,
    )
    return PasswordChanged(other_sessions_signed_out=signed_out)


# --- issue 408: the member's second factor --------------------------------------------------------------


def _ip(request: Request) -> str | None:
    return request.client.host if request.client else None


@router.get("/me/mfa", response_model=MfaStatus)
async def mfa_status(module: Module, principal: Principal = require("users.self.manage")) -> MfaStatus:
    assert principal.user_id is not None
    return MfaStatus.model_validate(await module.mfa.status(principal.user_id))


@router.post(
    "/me/mfa/setup",
    response_model=MfaSetup,
    responses={
        409: {"description": "auth.mfa_already_on"},
        422: {"description": "identity.password_current_wrong"},
    },
)
async def mfa_setup(
    body: PasswordProof, request: Request, module: Module, principal: Principal = require("users.self.manage")
) -> MfaSetup:
    """A new secret for the authenticator app (its QR code), in force once a first code confirms it."""
    setup = await module.mfa.begin(principal, body.password, client_ip=_ip(request))
    return MfaSetup(secret=setup.secret, uri=setup.uri, qr_svg=setup.qr_svg)


@router.post(
    "/me/mfa/confirm",
    response_model=RecoveryCodes,
    responses={409: {"description": "auth.mfa_not_started"}, 422: {"description": "auth.mfa_code_wrong"}},
)
async def mfa_confirm(
    body: MfaConfirm, module: Module, principal: Principal = require("users.self.manage")
) -> RecoveryCodes:
    """The first code turns the second factor on; the recovery codes are shown this once."""
    return RecoveryCodes(codes=await module.mfa.confirm(principal, body.code))


@router.post("/me/mfa/off", status_code=status.HTTP_204_NO_CONTENT)
async def mfa_off(
    body: MfaOff, request: Request, module: Module, principal: Principal = require("users.self.manage")
) -> Response:
    await module.mfa.disable(principal, body.password, body.code, client_ip=_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/me/mfa/recovery-codes", response_model=RecoveryCodes)
async def mfa_recovery_codes(
    body: PasswordProof, request: Request, module: Module, principal: Principal = require("users.self.manage")
) -> RecoveryCodes:
    return RecoveryCodes(
        codes=await module.mfa.new_recovery_codes(principal, body.password, client_ip=_ip(request))
    )


# --- issue 280: the member's sessions — where they are signed in, one signed out or all the others ----------


class SessionOut(BaseModel):
    id: UUID
    created_at: datetime
    last_seen_at: datetime
    expires_at: datetime
    device: str | None
    network: str | None
    current: bool


def _own_sessions(principal: Principal) -> tuple[UUID, UUID]:
    """The account and the session of a member acting as themselves (a household profile rides on its
    master's session: never its master's sessions in a child's hands)."""
    if principal.user_id is None or principal.session_id is None or principal.profile_of is not None:
        raise Forbidden()
    return principal.user_id, principal.session_id


@router.get("/me/sessions", response_model=list[SessionOut])
async def my_sessions(
    module: Module, principal: Principal = require("users.self.manage")
) -> list[SessionOut]:
    user_id, current = _own_sessions(principal)
    now = module.ctx.now()
    async with module.ctx.database.session() as session:
        rows = (
            await session.execute(
                select(UserSession)
                .where(
                    UserSession.user_id == user_id,
                    UserSession.revoked_at.is_(None),
                    UserSession.expires_at > now,
                )
                .order_by(UserSession.last_seen_at.desc())
                .limit(100)
            )
        ).scalars()
        return [
            SessionOut(
                id=row.id,
                created_at=row.created_at,
                last_seen_at=row.last_seen_at,
                expires_at=row.expires_at,
                device=row.user_agent_summary,
                network=row.ip_prefix,
                current=row.id == current,
            )
            for row in rows
        ]


@router.delete("/me/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def sign_out_session(
    session_id: UUID, module: Module, principal: Principal = require("users.self.manage")
) -> Response:
    user_id, _ = _own_sessions(principal)
    async with module.ctx.database.unit_of_work() as uow:
        owner = await uow.session.scalar(select(UserSession.user_id).where(UserSession.id == session_id))
        if owner != user_id:
            raise NotFound()
        await module.sessions.revoke(uow.session, session_id, module.ctx.now(), "logout")
    return Response(status_code=status.HTTP_204_NO_CONTENT)


class SignedOut(BaseModel):
    signed_out: int


@router.post("/me/sessions/sign-out-others", response_model=SignedOut)
async def sign_out_others(module: Module, principal: Principal = require("users.self.manage")) -> SignedOut:
    """Every other session of the member is signed out; this one stays."""
    user_id, current = _own_sessions(principal)
    async with module.ctx.database.unit_of_work() as uow:
        count = await module.sessions.revoke_all(
            uow.session, user_id, module.ctx.now(), "logout", except_id=current
        )
    return SignedOut(signed_out=count)
