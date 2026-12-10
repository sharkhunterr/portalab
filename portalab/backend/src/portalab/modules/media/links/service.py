"""``UserLinkService`` (T022; R7): which portal user an account on a service is. A user claims an account;
the claim is **verified** through the service when its playback provider supports ``verify_user``,
otherwise by an Admin. Only verified links attribute activity — unlinked or unverified activity is kept as
*unlinked* and never attributed (no matching on display names)."""

import asyncio
from dataclasses import dataclass, replace
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError

from portalab.capabilities.media import ACCOUNTS, MEMBER_ACCESS, PLAYBACK, unwrap
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.errors import Conflict, ValidationFailed
from portalab.core.logging import get_logger
from portalab.core.time import Clock, utc_now
from portalab.modules.media.identity.resolver import MediaNotFound
from portalab.modules.media.insights.ingest import attribute
from portalab.modules.media.models import UserLink

NAME_TIMEOUT_S = 10
log = get_logger("portalab.media.links")


class LinkUnverified(ValidationFailed):
    default_code = "media.link_unverified"
    default_title = "The account link could not be verified"


class LinkTaken(Conflict):
    default_code = "media.link_taken"
    default_title = "This account is already linked"


@dataclass(frozen=True, slots=True)
class LinkView:
    id: UUID
    service_id: UUID
    external_user_id: str
    verified: bool
    created_at: datetime
    username: str | None = None


def _view(row: UserLink) -> LinkView:
    return LinkView(row.id, row.service_id, row.external_user_id, row.verified, row.created_at, row.username)


class UserLinkService:
    def __init__(self, database: Database, capabilities: CapabilityRegistry, *, clock: Clock | None = None):
        self.database = database
        self.capabilities = capabilities
        self.clock = clock

    def _playback(self, service_id: UUID) -> Any | None:
        try:
            providers = self.capabilities.system_providers(PLAYBACK)
        except Exception:
            return None
        return next((p.provider for p in providers if p.instance_ref == str(service_id)), None)

    def confirmation(self, service_id: UUID) -> str:
        """Issue 587: how a member confirms a link to this service themselves — ``proof`` (the service checks
        what the member gives), ``sign_in`` (they sign in to it as themselves, issue 586), or ``admin`` (an
        administrator confirms it: the service cannot tell)."""
        if getattr(self._playback(service_id), "verify_user", None) is not None:
            return "proof"
        try:
            providers = self.capabilities.system_providers(MEMBER_ACCESS)
        except Exception:
            providers = []
        if any(p.instance_ref == str(service_id) for p in providers):
            return "sign_in"
        return "admin"

    async def mine(self, user: UUID) -> list[LinkView]:
        async with self.database.session() as session:
            rows = (
                (
                    await session.execute(
                        select(UserLink).where(UserLink.user_id == user).order_by(UserLink.created_at)
                    )
                )
                .scalars()
                .all()
            )
        views = [_view(r) for r in rows]
        if any(v.username is None for v in views):
            views = await self._named(views)
        return views

    async def _named(self, views: list[LinkView]) -> list[LinkView]:
        """The accounts' names the services tell, for the links that have none yet (kept for next time)."""
        try:
            providers = {r.instance_ref: r.provider for r in self.capabilities.system_providers(ACCOUNTS)}
        except Exception:
            return views
        names: dict[UUID, str] = {}
        for service in {v.service_id for v in views if v.username is None}:
            provider = providers.get(str(service))
            if provider is None:
                continue
            try:
                accounts = unwrap(await asyncio.wait_for(provider.list_accounts(), timeout=NAME_TIMEOUT_S))
            except Exception:
                log.info("account names not read", extra={"service": str(service)})
                continue  # the service did not answer: its id for now
            known = {a.external_id: (a.username or a.display_name) for a in accounts or ()}
            for view in views:
                found = known.get(view.external_user_id)
                if view.service_id == service and view.username is None and found:
                    names[view.id] = str(found)[:200]
        if not names:
            return views
        async with self.database.unit_of_work() as uow:
            for link_id, name in names.items():
                await uow.session.execute(
                    update(UserLink).where(UserLink.id == link_id).values(username=name)
                )
        return [replace(v, username=names.get(v.id, v.username)) for v in views]

    async def claim(
        self, user: UUID, service_id: UUID, external_user_id: str, *, verified: bool = False
    ) -> LinkView:
        external = external_user_id.strip()
        if not external or len(external) > 200:
            raise ValidationFailed("Give the account identifier on that service.", code="media.invalid")
        try:
            async with self.database.unit_of_work() as uow:
                row = UserLink(
                    user_id=user,
                    service_id=service_id,
                    external_user_id=external,
                    verified=verified,
                    created_at=utc_now(self.clock),
                )
                uow.session.add(row)
                await uow.session.flush()
                return _view(row)
        except IntegrityError as exc:
            raise LinkTaken("This account (or this service) is already linked.") from exc

    async def verify(self, user: UUID | None, link_id: UUID, proof: str | None) -> LinkView:
        """Verify through the service (``verify_user``) — or as an Admin when ``user`` is ``None``."""
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(UserLink, link_id, with_for_update=True)
            if row is None or (user is not None and row.user_id != user):
                raise MediaNotFound("This link does not exist.")
            if user is not None:
                provider = self._playback(row.service_id)
                check = getattr(provider, "verify_user", None)
                if check is None or not proof:
                    raise LinkUnverified("This service cannot verify accounts; ask an administrator.")
                try:
                    ok = bool(unwrap(await asyncio.wait_for(check(row.external_user_id, proof), timeout=10)))
                except Exception as exc:
                    raise LinkUnverified("The service could not verify this account.") from exc
                if not ok:
                    raise LinkUnverified("The service did not confirm this account.")
            row.verified = True
            await attribute(uow.session, row.service_id, row.external_user_id, row.user_id)
            return _view(row)

    async def confirm(
        self, user: UUID, service_id: UUID, external_user_id: str, username: str | None = None
    ) -> LinkView:
        """Issue 586: the member proved this account is theirs (they signed in to it): their link to it,
        verified — their own unverified claim of another account replaced, someone else's unverified claim
        of this one dropped; an account already verified for someone else stays theirs."""
        external = external_user_id.strip()[:200]
        async with self.database.unit_of_work() as uow:
            taken = (
                await uow.session.execute(
                    select(UserLink)
                    .where(UserLink.service_id == service_id, UserLink.external_user_id == external)
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if taken is not None and taken.user_id != user:
                if taken.verified:
                    raise LinkTaken("This account is already linked to another member.")
                await uow.session.delete(taken)
                await uow.session.flush()
                taken = None
            row = (
                await uow.session.execute(
                    select(UserLink)
                    .where(UserLink.user_id == user, UserLink.service_id == service_id)
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is not None and row.external_user_id != external:
                if row.verified:
                    raise LinkTaken("Another account of this service is linked to you.")
                previous = row.external_user_id
                row.external_user_id = external
                await attribute(uow.session, service_id, previous, None)
            if row is None:
                row = UserLink(
                    user_id=user,
                    service_id=service_id,
                    external_user_id=external,
                    verified=True,
                    created_at=utc_now(self.clock),
                )
                uow.session.add(row)
            row.verified = True
            if username:
                row.username = username[:200]
            await uow.session.flush()
            await attribute(uow.session, service_id, external, user)
            return _view(row)

    async def remove(self, user: UUID, link_id: UUID) -> None:
        async with self.database.unit_of_work() as uow:
            removed = (
                await uow.session.execute(
                    delete(UserLink)
                    .where(UserLink.id == link_id, UserLink.user_id == user)
                    .returning(UserLink.service_id, UserLink.external_user_id)
                )
            ).first()
            if removed is None:
                raise MediaNotFound("This link does not exist.")
            await attribute(uow.session, removed[0], removed[1], None)

    async def resolve(self, service_id: UUID, external_user_id: str | None) -> UUID | None:
        if not external_user_id:
            return None
        async with self.database.session() as session:
            return (
                await session.execute(
                    select(UserLink.user_id).where(
                        UserLink.service_id == service_id,
                        UserLink.external_user_id == external_user_id,
                        UserLink.verified.is_(True),
                    )
                )
            ).scalar_one_or_none()
