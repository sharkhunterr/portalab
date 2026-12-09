"""Issue 585 — an administrator's personal API tokens: listed (never the token itself), created (shown once,
after the holder proved who they are), revoked."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response, status
from pydantic import BaseModel, ConfigDict, Field

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.modules.identity.api.middleware import identity_module
from portalab.modules.identity.models import ApiToken
from portalab.modules.identity.module import IdentityModule

router = APIRouter(prefix="/api/v1", tags=["identity"])
Module = Annotated[IdentityModule, Depends(identity_module)]
MANAGE = "users.manage"


class ApiTokenIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=80)
    scope: Literal["read", "full"] = "read"
    days: Literal[7, 30, 90, 365] | None = 30


class ApiTokenOut(BaseModel):
    id: UUID
    name: str
    prefix: str
    scope: str
    created_at: datetime
    expires_at: datetime | None
    last_used_at: datetime | None


class ApiTokenCreatedOut(ApiTokenOut):
    token: str  # shown once


def _out(row: ApiToken) -> dict[str, object]:
    return {
        "id": row.id,
        "name": row.name,
        "prefix": row.prefix,
        "scope": row.scope,
        "created_at": row.created_at,
        "expires_at": row.expires_at,
        "last_used_at": row.last_used_at,
    }


@router.get("/me/api-tokens", response_model=list[ApiTokenOut])
async def my_tokens(module: Module, principal: Principal = require(MANAGE)) -> list[ApiTokenOut]:
    return [ApiTokenOut.model_validate(_out(row)) for row in await module.api_tokens.mine(principal)]


@router.post("/me/api-tokens", status_code=status.HTTP_201_CREATED, response_model=ApiTokenCreatedOut)
async def create_token(
    body: ApiTokenIn, module: Module, principal: Principal = require(MANAGE, recent=True)
) -> ApiTokenCreatedOut:
    issued = await module.api_tokens.create(principal, name=body.name, scope=body.scope, days=body.days)
    return ApiTokenCreatedOut.model_validate({**_out(issued.row), "token": issued.token})


@router.delete("/me/api-tokens/{token_id}", status_code=status.HTTP_204_NO_CONTENT)
async def revoke_token(token_id: UUID, module: Module, principal: Principal = require(MANAGE)) -> Response:
    await module.api_tokens.revoke(principal, token_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
