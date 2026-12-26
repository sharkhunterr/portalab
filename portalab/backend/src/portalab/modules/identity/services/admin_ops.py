"""Administrative account operations (T034, T047): suspend / reactivate, user listing, Admin transfer.

Routes require ``users.manage`` / ``users.admin.transfer``; the services additionally protect the sole Admin
(never suspended, deleted or demoted except through a transfer) and revoke sessions immediately on
suspension (OQ-10 default).
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import func, or_, select
from sqlalchemy.exc import IntegrityError

from portalab.capabilities.admin_authority import AdminAuthorityError
from portalab.core.authz_port import Principal
from portalab.core.errors import BadRequest, Conflict
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.domain.display_name import clean_display_name, display_name_key
from portalab.modules.identity.domain.state_machine import AccountState
from portalab.modules.identity.models import User, UserSession
from portalab.modules.identity.observability import metrics
from portalab.modules.identity.services.account_service import AccountService, is_unique_violation
from portalab.modules.identity.services.common import (
    DisplayNameTaken,
    SoleAdminProtected,
    admin_actor,
    audit,
    publish,
    user_ref,
)
from portalab.modules.identity.services.households import household
from portalab.modules.identity.services.sessions import SessionService

MAX_PAGE = 100
# issue 671: an open tab asks something every minute, a session is dated to the minute: signed in and heard
# of less than this ago is « online »
ONLINE = timedelta(minutes=5)


@dataclass(frozen=True, slots=True)
class UserRow:
    id: UUID
    login: str | None
    display_name: str | None
    state: str
    created_at: datetime
    last_sign_in_at: datetime | None
    email: str | None = None


@dataclass(frozen=True, slots=True)
class Presence:
    """Issue 671: when an account was last here; ``master``: whose household profile it is."""

    id: UUID
    login: str | None
    display_name: str | None
    state: str
    online: bool
    sessions: int  # signed in now, on that many devices (a profile rides on its master's)
    last_seen_at: datetime | None
    last_sign_in_at: datetime | None
    master: UUID | None = None


@dataclass(frozen=True, slots=True)
class UserPage:
    items: list[UserRow]
    next_cursor: str | None


class AdminOperations:
    def __init__(self, ctx: IdentityContext, accounts: AccountService, sessions: SessionService) -> None:
        self.ctx = ctx
        self.accounts = accounts
        self.sessions = sessions

    async def suspend(self, principal: Principal, user_id: UUID, reason: str) -> None:
        authority = self.ctx.admin_authority()
        async with self.ctx.database.unit_of_work() as uow:
            if await authority.is_admin(uow.session, user_id):
                raise SoleAdminProtected("The Admin account cannot be suspended.")
            user = await self.accounts.get_for_update(uow.session, user_id)
            await self.accounts.transition(
                uow.session, user, AccountState.SUSPENDED, admin_actor(principal), reason=reason
            )
            revoked = await self.sessions.revoke_all(uow.session, user_id, self.ctx.now(), "suspended")
        metrics.increment("identity.sessions.revoked", revoked)

    async def reactivate(self, principal: Principal, user_id: UUID, reason: str) -> None:
        async with self.ctx.database.unit_of_work() as uow:
            user = await self.accounts.get_for_update(uow.session, user_id)
            await self.accounts.transition(
                uow.session, user, AccountState.ACTIVE, admin_actor(principal), reason=reason
            )

    async def presence(self) -> list[Presence]:
        """Issue 671: every live account and when it was last here — those online first, then the latest seen.
        A session acting as a household profile is that profile's presence, not its master's."""
        now = self.ctx.now()
        owner = func.coalesce(UserSession.acting_user_id, UserSession.user_id)
        live = (UserSession.revoked_at.is_(None)) & (UserSession.expires_at > now)
        async with self.ctx.database.session() as session:
            seen = {
                user: (at, heard, int(count))
                for user, at, heard, count in (
                    await session.execute(
                        select(
                            owner,
                            func.max(UserSession.last_seen_at),
                            func.max(UserSession.last_seen_at).filter(live),
                            func.count().filter(live),
                        ).group_by(owner)
                    )
                ).all()
            }
            users = list(
                (
                    await session.scalars(
                        select(User).where(
                            User.state.not_in(
                                (AccountState.DELETED.value, AccountState.PENDING_VERIFICATION.value)
                            )
                        )
                    )
                ).all()
            )
        found = household(self.ctx)
        out = []
        for user in users:
            at, heard, count = seen.get(user.id, (None, None, 0))
            dates = [d for d in (at, user.last_sign_in_at) if d is not None]
            master = await found.owner_of(user.id) if found is not None and user.login is None else None
            out.append(
                Presence(
                    user.id,
                    user.login_display,
                    user.display_name,
                    user.state,
                    heard is not None and now - heard <= ONLINE,
                    count,
                    max(dates) if dates else None,
                    user.last_sign_in_at,
                    master,
                )
            )
        never = datetime.min.replace(tzinfo=now.tzinfo)
        out.sort(key=lambda p: (p.online, p.last_seen_at or never), reverse=True)
        return out

    async def sign_out(self, principal: Principal, user_id: UUID) -> int:
        """Issue 671: a member signed out everywhere (they may sign in again) — an administrator's own
        session stays, and the Admin is signed out by nobody else."""
        now = self.ctx.now()
        authority = self.ctx.admin_authority()
        async with self.ctx.database.unit_of_work() as uow:
            if user_id != principal.user_id and await authority.is_admin(uow.session, user_id):
                raise SoleAdminProtected("The Admin cannot be signed out by someone else.")
            await self.accounts.get_for_update(uow.session, user_id)
            count = await self.sessions.revoke_all(
                uow.session, user_id, now, "admin", except_id=principal.session_id
            )
            await audit(
                self.ctx,
                uow.session,
                "user.signed_out_by_admin",
                principal,
                resource=user_ref(user_id),
                decision="allow",
                context={"sessions": count},
                sensitive=True,
            )
        metrics.increment("identity.sessions.revoked", count)
        return count

    async def list_users(
        self, *, limit: int, cursor: str | None, state: str | None, query: str | None = None
    ) -> UserPage:
        limit = max(1, min(limit, MAX_PAGE))
        statement = select(User).order_by(User.id).limit(limit + 1)
        if cursor:
            try:
                statement = statement.where(User.id > UUID(cursor))
            except ValueError as exc:
                raise BadRequest("Invalid cursor.", code="pagination.invalid_cursor") from exc
        if state:
            statement = statement.where(User.state == state)
        if query and query.strip():  # issue 195: a member found by their login or name (Ctrl K)
            like = f"%{query.strip().replace('%', '').replace('_', '')}%"
            statement = statement.where(or_(User.login_display.ilike(like), User.display_name.ilike(like)))
        async with self.ctx.database.session() as session:
            users = list((await session.execute(statement)).scalars())
        page = users[:limit]
        items = [
            UserRow(u.id, u.login_display, u.display_name, u.state, u.created_at, u.last_sign_in_at, u.email)
            for u in page
        ]
        return UserPage(items, str(page[-1].id) if len(users) > limit else None)

    async def edit(
        self,
        principal: Principal,
        user_id: UUID,
        *,
        display_name: str | None = None,
        email: str | None = None,
        clear_email: bool = False,
    ) -> UserRow:
        """027: an administrator corrects a member's display name or e-mail (audited, values not logged)."""
        changed: list[str] = []
        async with self.ctx.database.unit_of_work() as uow:
            user = await self.accounts.get_for_update(uow.session, user_id)
            if display_name is not None and clean_display_name(display_name) != user.display_name:
                user.display_name = clean_display_name(display_name)
                user.display_name_key = display_name_key(display_name)
                try:
                    async with uow.session.begin_nested():
                        await uow.session.flush()
                except IntegrityError as exc:
                    if is_unique_violation(exc, "uq_users_display_name_key"):
                        raise DisplayNameTaken() from exc
                    raise
                changed.append("display_name")
            new_email = None if clear_email else (email.strip() if email is not None else user.email)
            if new_email != user.email:
                user.email = new_email
                changed.append("email")
            if changed:
                user.updated_at = self.ctx.now()
                await audit(
                    self.ctx,
                    uow.session,
                    "user.admin_edited",
                    principal,
                    resource=user_ref(user_id),
                    decision="allow",
                    context={"fields": changed},
                    sensitive=True,
                )
            return UserRow(
                user.id,
                user.login_display,
                user.display_name,
                user.state,
                user.created_at,
                user.last_sign_in_at,
                user.email,
            )

    async def transfer_admin(self, principal: Principal, target_id: UUID) -> None:
        """Atomic hand-over through ``authz.admin_authority``: exactly one Admin before and after."""
        if principal.user_id is None:
            raise SoleAdminProtected()
        if target_id == principal.user_id:
            raise Conflict("You already hold the Admin role.", code="admin.transfer_to_self")
        authority = self.ctx.admin_authority()
        now = self.ctx.now()
        async with self.ctx.database.unit_of_work() as uow:
            target = await self.accounts.get_for_update(uow.session, target_id)
            if target.state != AccountState.ACTIVE.value:
                raise Conflict(
                    "The Admin role can only go to an active account.", code="admin.transfer_target_inactive"
                )
            try:
                await authority.transfer_admin(uow.session, principal.user_id, target_id, principal)
            except AdminAuthorityError as exc:
                raise SoleAdminProtected("The transfer would not leave exactly one Admin.") from exc
            await publish(
                self.ctx,
                uow.session,
                "user.admin_transferred",
                target_id,
                actor=principal,
                occurred_at=now,
                metadata={"from_user": str(principal.user_id), "to_user": str(target_id)},
            )
            await audit(
                self.ctx,
                uow.session,
                "user.admin_transferred",
                principal,
                resource=user_ref(target_id),
                decision="allow",
                context={"from_user": str(principal.user_id), "to_user": str(target_id)},
                sensitive=True,
            )
            # privilege change: the former Admin's other sessions are ended (research R1 rotation rule)
            await self.sessions.revoke_all(
                uow.session, principal.user_id, now, "admin", except_id=principal.session_id
            )
