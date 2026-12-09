"""Issue 585 — personal API tokens: a program (a script, a diagnosis) calls the API as its member, with
``Authorization: Bearer plb_…``. Only an administrator (``users.manage``) holds tokens; only the SHA-256 is
kept; a token is read-only (GET/HEAD) or full, expires (or not), is revocable, and its use is dated. A
member no longer active — or no longer an administrator — signs in with none of theirs."""

import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.core.authz_port import Principal, ResourceRef
from portalab.core.errors import Forbidden, NotFound, ValidationFailed
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.models import ApiToken
from portalab.modules.identity.services.common import audit
from portalab.modules.identity.services.sessions import hash_token

PREFIX = "plb_"
TOKEN_BYTES = 32
MAX_TOKENS = 20
TOUCH_EVERY = timedelta(minutes=5)  # the last use is written at most this often (not on every request)
Scope = Literal["read", "full"]


class TokenReadOnly(Forbidden):
    default_code = "auth.token_read_only"
    default_title = "This API token can only read"


@dataclass(frozen=True, slots=True)
class IssuedApiToken:
    row: ApiToken
    token: str


def is_api_token(value: str | None) -> bool:
    return bool(value) and str(value).startswith(PREFIX)


class ApiTokenService:
    def __init__(self, ctx: IdentityContext) -> None:
        self.ctx = ctx

    async def create(
        self, principal: Principal, *, name: str, scope: Scope, days: int | None
    ) -> IssuedApiToken:
        if principal.user_id is None or principal.profile_of is not None or principal.acting_for is not None:
            raise Forbidden("A household profile or a delegated caller cannot hold API tokens.")
        if principal.session_id is None:
            # a token never mints another: only a signed-in browser creates one
            raise Forbidden(
                "API tokens are created from a signed-in session.", code="auth.token_needs_session"
            )
        clean = " ".join(name.split())[:80]
        if not clean:
            raise ValidationFailed("Give the token a name.", code="auth.token_name")
        now = self.ctx.now()
        token = PREFIX + secrets.token_urlsafe(TOKEN_BYTES)
        async with self.ctx.database.unit_of_work() as uow:
            live = await self._live(uow.session, principal.user_id, now)
            if len(live) >= MAX_TOKENS:
                raise ValidationFailed("Too many API tokens: revoke one first.", code="auth.token_limit")
            row = ApiToken(
                user_id=principal.user_id,
                name=clean,
                token_hash=hash_token(token),
                prefix=token[: len(PREFIX) + 6],
                scope=scope,
                created_at=now,
                expires_at=now + timedelta(days=days) if days else None,
            )
            uow.session.add(row)
            await uow.session.flush()
            await audit(
                self.ctx,
                uow.session,
                "identity.api_token_created",
                principal,
                resource=ResourceRef("api_token", str(row.id)),
                context={"scope": scope, "days": days},
                sensitive=True,
            )
        return IssuedApiToken(row, token)

    async def _live(self, session: AsyncSession, user_id: UUID, now: datetime) -> list[ApiToken]:
        rows = (
            await session.execute(
                select(ApiToken)
                .where(ApiToken.user_id == user_id, ApiToken.revoked_at.is_(None))
                .order_by(ApiToken.created_at.desc())
            )
        ).scalars()
        return [row for row in rows if row.expires_at is None or row.expires_at > now]

    async def mine(self, principal: Principal) -> list[ApiToken]:
        assert principal.user_id is not None
        async with self.ctx.database.session() as session:
            return list(
                (
                    await session.execute(
                        select(ApiToken)
                        .where(ApiToken.user_id == principal.user_id, ApiToken.revoked_at.is_(None))
                        .order_by(ApiToken.created_at.desc())
                    )
                ).scalars()
            )

    async def revoke(self, principal: Principal, token_id: UUID) -> None:
        now = self.ctx.now()
        async with self.ctx.database.unit_of_work() as uow:
            row = await uow.session.get(ApiToken, token_id, with_for_update=True)
            if row is None or row.user_id != principal.user_id or row.revoked_at is not None:
                raise NotFound("No such API token.", code="auth.token_not_found")
            row.revoked_at = now
            await audit(
                self.ctx,
                uow.session,
                "identity.api_token_revoked",
                principal,
                resource=ResourceRef("api_token", str(row.id)),
                sensitive=True,
            )

    async def resolve(self, session: AsyncSession, token: str, now: datetime) -> ApiToken | None:
        """The live token behind a bearer value (its last use dated, at most every few minutes)."""
        row = (
            await session.execute(select(ApiToken).where(ApiToken.token_hash == hash_token(token)))
        ).scalar_one_or_none()
        if (
            row is None
            or row.revoked_at is not None
            or (row.expires_at is not None and row.expires_at <= now)
        ):
            return None
        if row.last_used_at is None or now - row.last_used_at >= TOUCH_EVERY:
            row.last_used_at = now
        return row
