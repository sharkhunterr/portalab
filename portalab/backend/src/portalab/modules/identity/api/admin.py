"""Administrative account routes (T035, T047; CD-036 account creation by the Admin)."""

from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Query, Request, Response, status

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.modules.identity.api.auth import client_ip
from portalab.modules.identity.api.middleware import identity_module
from portalab.modules.identity.api.schemas import (
    AdminCreateUser,
    AdminEditUser,
    AdminPasswordSet,
    AdminPasswordSetOut,
    AdminReason,
    AdminTransferRequest,
    CreatedUserOut,
    DeletionStatus,
    PasswordProof,
    PresenceOut,
    UserList,
    UserListItem,
    VerificationTokenOut,
)
from portalab.modules.identity.models import STATES
from portalab.modules.identity.module import IdentityModule
from portalab.modules.identity.services.common import admin_actor

router = APIRouter(prefix="/api/v1", tags=["identity-admin"])
Module = Annotated[IdentityModule, Depends(identity_module)]
SOLE_ADMIN: dict[int | str, dict[str, Any]] = {409: {"description": "admin.sole_admin_protected"}}


@router.get("/users", response_model=UserList)
async def list_users(
    module: Module,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
    cursor: str | None = None,
    state: Annotated[str | None, Query(pattern="^(" + "|".join(STATES) + ")$")] = None,
    q: Annotated[str | None, Query(max_length=64)] = None,
    principal: Principal = require("users.manage"),
) -> UserList:
    page = await module.admin.list_users(limit=limit, cursor=cursor, state=state, query=q)
    return UserList(
        items=[
            UserListItem(
                id=row.id,
                login=row.login,
                display_name=row.display_name,
                state=row.state,
                created_at=row.created_at,
                last_sign_in_at=row.last_sign_in_at,
                email=row.email,
            )
            for row in page.items
        ],
        next_cursor=page.next_cursor,
    )


@router.post("/users", status_code=status.HTTP_201_CREATED, response_model=CreatedUserOut)
async def create_user(
    body: AdminCreateUser, module: Module, principal: Principal = require("users.manage")
) -> CreatedUserOut:
    issued = await module.registration.admin_create(
        principal, login=body.login, display_name=body.display_name, email=body.email, invite=body.invite
    )
    if isinstance(issued, UUID):
        return CreatedUserOut(user_id=issued)
    return CreatedUserOut(
        user_id=issued.user_id, verification_token=issued.token, expires_at=issued.expires_at
    )


@router.post("/users/{user_id}/activate", status_code=status.HTTP_204_NO_CONTENT)
async def activate_user(
    user_id: UUID, module: Module, principal: Principal = require("users.manage")
) -> Response:
    """Issue 583: an invited account made active at once (no verification e-mail awaited)."""
    await module.registration.admin_activate(principal, user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.patch("/users/{user_id}", response_model=UserListItem, responses={409: {"description": "taken"}})
async def edit_user(
    user_id: UUID, body: AdminEditUser, module: Module, principal: Principal = require("users.manage")
) -> UserListItem:
    row = await module.admin.edit(
        principal,
        user_id,
        display_name=body.display_name,
        email=body.email or None,
        clear_email=body.email == "",
    )
    return UserListItem(
        id=row.id,
        login=row.login,
        display_name=row.display_name,
        state=row.state,
        created_at=row.created_at,
        last_sign_in_at=row.last_sign_in_at,
        email=row.email,
    )


@router.post("/users/{user_id}/verification", response_model=VerificationTokenOut)
async def reissue_verification(
    user_id: UUID, module: Module, principal: Principal = require("users.manage")
) -> VerificationTokenOut:
    issued = await module.registration.reissue(principal, user_id)
    return VerificationTokenOut(
        user_id=issued.user_id, verification_token=issued.token, expires_at=issued.expires_at
    )


@router.post(
    "/users/{user_id}/password",
    response_model=AdminPasswordSetOut,
    responses={
        409: {
            "description": "identity.password_own_account, identity.password_not_local, "
            "admin.sole_admin_protected"
        },
        422: {"description": "identity.password_current_wrong (the administrator's), policy"},
        429: {"description": "auth.throttled"},
    },
)
async def set_user_password(
    user_id: UUID,
    body: AdminPasswordSet,
    request: Request,
    module: Module,
    principal: Principal = require("users.manage"),
) -> AdminPasswordSetOut:
    """#348: an administrator sets a member's password; every session of the member is signed out."""
    signed_out = await module.passwords.set_for(
        principal, user_id, body.password, body.new_password, client_ip=client_ip(request)
    )
    return AdminPasswordSetOut(sessions_signed_out=signed_out)


@router.get("/admin/presence", response_model=list[PresenceOut])
async def presence(module: Module, _: Principal = require("users.manage")) -> list[PresenceOut]:
    """Issue 671: who is here now, and when everyone else last was."""
    return [
        PresenceOut(
            id=p.id,
            login=p.login,
            display_name=p.display_name,
            state=p.state,
            online=p.online,
            sessions=p.sessions,
            last_seen_at=p.last_seen_at,
            last_sign_in_at=p.last_sign_in_at,
            master=p.master,
        )
        for p in await module.admin.presence()
    ]


@router.post("/users/{user_id}/sign-out", response_model=AdminPasswordSetOut, responses=SOLE_ADMIN)
async def sign_out_user(
    user_id: UUID, module: Module, principal: Principal = require("users.manage")
) -> AdminPasswordSetOut:
    """Issue 671: sign a member out everywhere."""
    return AdminPasswordSetOut(sessions_signed_out=await module.admin.sign_out(principal, user_id))


@router.post("/users/{user_id}/suspend", status_code=status.HTTP_204_NO_CONTENT, responses=SOLE_ADMIN)
async def suspend_user(
    user_id: UUID, body: AdminReason, module: Module, principal: Principal = require("users.manage")
) -> Response:
    await module.admin.suspend(principal, user_id, body.reason)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/users/{user_id}/reactivate", status_code=status.HTTP_204_NO_CONTENT)
async def reactivate_user(
    user_id: UUID, body: AdminReason, module: Module, principal: Principal = require("users.manage")
) -> Response:
    await module.admin.reactivate(principal, user_id, body.reason)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/users/{user_id}/deletion", response_model=DeletionStatus, responses=SOLE_ADMIN)
async def request_user_deletion(
    user_id: UUID, body: AdminReason, module: Module, principal: Principal = require("users.manage")
) -> DeletionStatus:
    request = await module.deletion.request(admin_actor(principal), user_id, reason=body.reason)
    return DeletionStatus(state="pending_deletion", deletion_due_at=request.due_at)


@router.delete("/users/{user_id}/deletion", status_code=status.HTTP_204_NO_CONTENT)
async def cancel_user_deletion(
    user_id: UUID, module: Module, principal: Principal = require("users.manage")
) -> Response:
    await module.deletion.cancel(admin_actor(principal), user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/admin/transfer", status_code=status.HTTP_204_NO_CONTENT, responses=SOLE_ADMIN)
async def transfer_admin(
    body: AdminTransferRequest,
    request: Request,
    module: Module,
    principal: Principal = require("users.admin.transfer"),
) -> Response:
    await module.auth.reauthenticate(principal, body.password, client_ip=client_ip(request))
    await module.admin.transfer_admin(principal, body.target_user_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/users/{user_id}/mfa/off",
    status_code=status.HTTP_204_NO_CONTENT,
    responses={
        409: {"description": "auth.mfa_own_account, admin.sole_admin_protected"},
        422: {"description": "identity.password_current_wrong (the administrator's)"},
    },
)
async def lift_user_mfa(
    user_id: UUID,
    body: PasswordProof,
    request: Request,
    module: Module,
    principal: Principal = require("users.manage"),
) -> Response:
    """Issue 408: a member who lost their phone and their recovery codes gets their second factor turned off
    (the administrator's own password asked again; never the Admin's)."""
    await module.mfa.lift(principal, user_id, body.password, client_ip=client_ip(request))
    return Response(status_code=status.HTTP_204_NO_CONTENT)
