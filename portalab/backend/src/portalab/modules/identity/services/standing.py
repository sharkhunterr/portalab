"""Issue 684 — ``identity.standing``: a member's account as a measure needs it."""

from datetime import datetime
from uuid import UUID

from sqlalchemy import select

from portalab.capabilities.conduct import Standing
from portalab.core.authz_port import Principal
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.domain.state_machine import AccountState
from portalab.modules.identity.models import User
from portalab.modules.identity.services.admin_ops import AdminOperations
from portalab.modules.identity.services.common import admin_actor
from portalab.modules.identity.services.deletion import DeletionService

LIVE = (AccountState.ACTIVE.value, AccountState.INACTIVE.value)


class AccountStandingService:
    def __init__(self, ctx: IdentityContext, admin: AdminOperations, deletion: DeletionService) -> None:
        self.ctx, self.admin, self.deletion = ctx, admin, deletion

    async def of(self, user: UUID) -> Standing | None:
        async with self.ctx.database.session() as session:
            row = (
                await session.execute(
                    select(User.state, User.email, User.display_name, User.login_display).where(
                        User.id == user
                    )
                )
            ).one_or_none()
            if row is None or row.state == AccountState.DELETED.value:
                return None
            admin = await self.ctx.admin_authority().is_admin(session, user)
        return Standing(row.state, row.email or None, row.display_name or row.login_display, admin)

    async def suspend(self, user: UUID, actor: Principal, reason: str) -> None:
        found = await self.of(user)
        if found is not None and found.state in LIVE:
            await self.admin.suspend(actor, user, reason)

    async def reactivate(self, user: UUID, actor: Principal, reason: str) -> None:
        found = await self.of(user)
        if found is not None and found.state == AccountState.SUSPENDED.value:
            await self.admin.reactivate(actor, user, reason)

    async def delete(self, user: UUID, actor: Principal, reason: str) -> datetime | None:
        found = await self.of(user)
        if found is None:
            return None
        if found.state == AccountState.PENDING_DELETION.value:
            pending = await self.deletion.pending_for(user)
            return pending.due_at if pending is not None else None
        return (await self.deletion.request(admin_actor(actor), user, reason=reason)).due_at
