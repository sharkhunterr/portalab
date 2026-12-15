"""Each member's own access to a library (issue 586).

Grimmory keeps and shows a reading position and the reading sessions to the signed-in account only. Through
the service's configured account alone, a member's position stays in the portal and what they read in
Grimmory itself never reaches their statistics. So a member signs in to the library once, as themselves:

* the password goes to the library and is forgotten — the portal keeps only the tokens the library gives
  back, encrypted by the portal's secret box (each bound to its member and library), never shown;
* the account signed in must be the one the administrator linked to the member; when none is linked yet,
  signing in proves the account is theirs and links it (unless it is someone else's already);
* wrong passwords are counted: after :data:`MAX_FAILURES` the member waits :data:`BLOCK` (the portal is no
  way to try passwords against the library);
* the access token is renewed with the refresh token under a row lock (Grimmory rotates refresh tokens: two
  processes renewing at once would lose it); refused there, the access is ``expired`` and the member signs
  in again — told so at once (issue 631: Grimmory's log-out revokes every session of the account, the
  portal's too), the notice leading straight to the sign-in with the username already given;
* the administrator may require it (``media.books.ownAccessRequired``): a member without their own access
  then reads and listens in the library only (its link stays offered).

A household's profiles use their master's access; only the master signs in.
"""

import asyncio
from collections.abc import Awaitable, Callable, Iterable, Sequence
from contextlib import suppress
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select

from portalab.capabilities.media import MEMBER_ACCESS, MemberGrant, SourceActivity, unwrap
from portalab.capabilities.notifications import NOTIFY, CommunicationRequest, Users
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.results import ProviderAuthError
from portalab.core.authz_port import Principal
from portalab.core.db import Database
from portalab.core.errors import BadRequest, Conflict, Forbidden, NotFound, Unavailable, ValidationFailed
from portalab.core.logging import get_logger
from portalab.core.secrets import SecretBox, SecretDecryptError
from portalab.core.time import Clock, utc_now
from portalab.modules.media.links.household import link_holder
from portalab.modules.media.links.service import LinkTaken, UserLinkService
from portalab.modules.media.models import LibraryAccess, UserLink

log = get_logger("portalab.media.access")

TIMEOUT_S = 15.0
SESSIONS_TIMEOUT_S = 120.0
MAX_FAILURES = 5
BLOCK = timedelta(minutes=15)
RENEW_MARGIN = timedelta(seconds=60)  # an access this close to its end is renewed first
OVERLAP = timedelta(hours=1)  # sessions read again before the latest one (a sitting still growing)


class AccessMasterOnly(Forbidden):
    default_code = "media.access_master_only"
    default_title = "Only the account's holder signs in"


class NoSuchLibrary(NotFound):
    default_code = "media.access_library_not_found"
    default_title = "No such library"


class AccessRefused(ValidationFailed):
    default_code = "media.access_refused"
    default_title = "The library refused this username or password"


class AccessThrottled(BadRequest):
    status = 429
    default_code = "media.access_throttled"
    default_title = "Too many wrong passwords"


class AccessWrongAccount(Conflict):
    default_code = "media.access_wrong_account"
    default_title = "This is not the account linked to you"


class AccessFailed(Unavailable):
    default_code = "media.access_unavailable"
    default_title = "The library did not answer"


class OwnAccessRequired(Forbidden):
    """The administrator requires the member's own access to read or listen here in the portal."""

    default_code = "media.own_access_required"
    default_title = "Sign in to your own library account to read here"


@dataclass(frozen=True, slots=True)
class AccessState:
    service_id: UUID
    service_name: str | None
    state: str  # none, linked, expired
    username: str | None = None  # the account signed in
    linked_account: str | None = None  # the account the administrator linked to the member (verified)
    linked_username: str | None = None
    service_account: bool = False  # the member's linked account is the service's own: nothing to sign in


ACCESS_CATEGORY = "media.library_access"  # issue 631: « your access to a library ended »


def _context(user: UUID, service: UUID, field: str) -> str:
    return f"media.access:{user}:{service}:{field}"


class LibraryAccessService:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        links: UserLinkService,
        box: SecretBox | None,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.links = links
        self.box = box
        self.clock = clock

    # --- the libraries ------------------------------------------------------------------------------------
    def libraries(self) -> dict[str, tuple[Any, str | None]]:
        """The services a member can sign in to (``media.member_access``), by id."""
        try:
            registrations = self.capabilities.system_providers(MEMBER_ACCESS)
        except Exception:
            return {}
        return {r.instance_ref: (r.provider, r.metadata.get("name")) for r in registrations}

    def _library(self, service: UUID) -> tuple[Any, str | None]:
        found = self.libraries().get(str(service))
        if found is None:
            raise NoSuchLibrary("This library has no sign-in of its own here.")
        return found

    def _box(self) -> SecretBox:
        if self.box is None:
            raise NoSuchLibrary("The portal keeps no secrets here.")
        return self.box

    @staticmethod
    def _master(viewer: Principal) -> UUID:
        if viewer.profile_of is not None or viewer.acting_for is not None or viewer.user_id is None:
            raise AccessMasterOnly("A profile reads with its master's account.")
        return viewer.user_id

    async def _linked(self, holder: UUID, service: UUID) -> UserLink | None:
        async with self.database.session() as session:
            return (
                await session.execute(
                    select(UserLink).where(
                        UserLink.user_id == holder,
                        UserLink.service_id == service,
                        UserLink.verified.is_(True),
                    )
                )
            ).scalar_one_or_none()

    async def _is_service_account(self, provider: Any, account: str | None) -> bool:
        if not account:
            return False
        try:
            return bool(unwrap(await asyncio.wait_for(provider.is_service_account(account), TIMEOUT_S)))
        except Exception:
            return False

    # --- what the member sees -----------------------------------------------------------------------------
    async def states(self, viewer: Principal) -> list[AccessState]:
        if viewer.user_id is None:
            return []
        holder = await link_holder(self.capabilities, viewer.user_id)  # a profile sees its master's
        libraries = self.libraries()
        async with self.database.session() as session:
            rows = {
                str(r.service_id): r
                for r in await session.scalars(select(LibraryAccess).where(LibraryAccess.user_id == holder))
            }
            links = {
                str(link.service_id): link
                for link in await session.scalars(
                    select(UserLink).where(UserLink.user_id == holder, UserLink.verified.is_(True))
                )
            }
        out: list[AccessState] = []
        for ref, (provider, name) in libraries.items():
            row, link = rows.get(ref), links.get(ref)
            out.append(
                AccessState(
                    service_id=UUID(ref),
                    service_name=name,
                    state=row.state if row is not None and row.state != "none" else "none",
                    username=row.username if row is not None and row.state != "none" else None,
                    linked_account=link.external_user_id if link else None,
                    linked_username=link.username if link else None,
                    service_account=await self._is_service_account(
                        provider, link.external_user_id if link else None
                    ),
                )
            )
        return out

    async def sign_in(self, viewer: Principal, service: UUID, username: str, password: str) -> AccessState:
        """The member signs in to the library as themselves (the password is relayed once, never kept)."""
        holder = self._master(viewer)
        provider, name = self._library(service)
        box = self._box()
        username, now = username.strip(), utc_now(self.clock)
        if not username or not password or len(username) > 128 or len(password) > 512:
            raise AccessRefused("Give your username and password on the library.")
        async with self.database.session() as session:
            row = await session.get(LibraryAccess, (holder, service))
        if row is not None and row.blocked_until is not None and row.blocked_until > now:
            raise AccessThrottled(
                "Too many wrong passwords; try again later.",
                extensions={"retry_after": max(1, int((row.blocked_until - now).total_seconds()))},
            )
        try:
            grant: MemberGrant = unwrap(
                await asyncio.wait_for(provider.sign_in(username, password), timeout=TIMEOUT_S)
            )
        except ProviderAuthError:
            await self._failed(holder, service, now)
            raise AccessRefused("The library refused this username or password.") from None
        except Exception as exc:
            raise AccessFailed("The library did not answer.") from exc
        finally:
            del password
        linked = await self._linked(holder, service)
        if linked is not None and linked.external_user_id != grant.account:
            raise AccessWrongAccount(
                "This is not the account the administrator linked to you.",
                extensions={"linked_username": linked.username or linked.external_user_id},
            )
        if linked is None:
            try:
                await self.links.confirm(holder, service, grant.account, grant.username)
            except LinkTaken as exc:
                raise AccessWrongAccount("This account is linked to another member.") from exc
        await self._store(holder, service, grant, box, now)
        log.info("member library access granted", extra={"service": str(service)})
        return AccessState(
            service_id=service,
            service_name=name,
            state="linked",
            username=grant.username,
            linked_account=grant.account,
            linked_username=grant.username,
        )

    async def unlink(self, viewer: Principal, service: UUID) -> None:
        """The member's access forgotten (its tokens deleted; it ends in the library at its own expiry)."""
        holder = self._master(viewer)
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                delete(LibraryAccess).where(
                    LibraryAccess.user_id == holder, LibraryAccess.service_id == service
                )
            )

    # --- what the portal reads and writes with ------------------------------------------------------------
    async def token_for(self, user: UUID, service: UUID) -> str | None:
        """The access token of the member (or their master) in this library, renewed when it is ending —
        ``None`` without one (never asked, expired, or the library away for now)."""
        if self.box is None:
            return None
        found = self.libraries().get(str(service))
        if found is None:
            return None
        holder = await link_holder(self.capabilities, user)
        now = utc_now(self.clock)
        async with self.database.session() as session:
            row = await session.get(LibraryAccess, (holder, service))
        if row is None or row.state != "linked" or row.access_token is None:
            return None
        if row.access_expires_at is not None and row.access_expires_at > now + RENEW_MARGIN:
            return self._reveal(row.access_token, holder, service, "access")
        return await self._renew(found[0], holder, service)

    async def _renew(self, provider: Any, holder: UUID, service: UUID) -> str | None:
        box = self._box()
        expired: datetime | None = None
        token: str | None = None
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(LibraryAccess, (holder, service), with_for_update=True)
            now = utc_now(self.clock)
            if row is None or row.state != "linked":
                return None
            if row.access_token and row.access_expires_at and row.access_expires_at > now + RENEW_MARGIN:
                return self._reveal(row.access_token, holder, service, "access")  # renewed meanwhile
            refresh = (
                self._reveal(row.refresh_token, holder, service, "refresh") if row.refresh_token else None
            )
            if refresh is None:
                row.state, row.updated_at = "expired", now
                expired = now
            else:
                try:
                    grant: MemberGrant = unwrap(await asyncio.wait_for(provider.refresh(refresh), TIMEOUT_S))
                except ProviderAuthError:
                    row.state, row.updated_at = "expired", now
                    expired = now
                    log.info("member library access expired", extra={"service": str(service)})
                except Exception:
                    return None  # the library is away: no access for now, the next call tries again
                else:
                    if row.account and grant.account != row.account:
                        row.state, row.updated_at = "expired", now  # never another account's tokens
                        expired = now
                    else:
                        self._apply(row, grant, box, holder, service, now)
                        token = grant.access_token
        if expired is not None:
            await self._tell_expired(holder, service, expired)  # once the expiry is kept
        return token

    async def refused(self, user: UUID, service: UUID) -> None:
        """The library refused the member's access (revoked there): signed in again from now on."""
        holder = await link_holder(self.capabilities, user)
        expired: datetime | None = None
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(LibraryAccess, (holder, service), with_for_update=True)
            if row is not None and row.state == "linked":
                expired = utc_now(self.clock)
                row.state, row.updated_at = "expired", expired
        if expired is not None:
            await self._tell_expired(holder, service, expired)

    async def _tell_expired(self, holder: UUID, service: UUID, at: datetime) -> None:
        """Issue 631: the member hears that their access ended (once for each expiry) — the notice opens the
        sign-in of that library, the username given; nothing about the account or its tokens goes in it."""
        notifiers = self.capabilities.system_providers(NOTIFY)
        if not notifiers:
            return
        name = self.libraries().get(str(service), (None, None))[1] or "Grimmory"
        with suppress(Exception):  # a notice lost never breaks the reading
            await notifiers[0].provider.send(
                CommunicationRequest(
                    category=ACCESS_CATEGORY,
                    template_key="media:notify.access.expired",
                    audience=Users((holder,)),
                    dedup_key=f"media.access:{holder}:{service}:{at.isoformat()}",
                    params={"service": name[:120]},
                    source="module",
                    subject_ref=f"library_access:{service}",
                    action_url=f"/settings/media-accounts?reconnect={service}",
                )
            )

    async def own_access(self, user: UUID, service: UUID, account: str | None) -> bool | None:
        """Whether the member reads here as themselves: their own access, or their linked account is the
        service's own. ``None``: this library has no sign-in of its own (nothing to require)."""
        found = self.libraries().get(str(service))
        if found is None:
            return None
        if await self.token_for(user, service) is not None:
            return True
        return await self._is_service_account(found[0], account)

    # --- the members' own sessions --------------------------------------------------------------------------
    async def sync_sessions(self, store: Callable[[UUID, Iterable[SourceActivity]], Awaitable[int]]) -> int:
        """Every member's own sessions read from the libraries since the last run (their statistics), stored
        like the service's history; the service's own account is read by the service's history already."""
        libraries = self.libraries()
        if not libraries or self.box is None:
            return 0
        async with self.database.session() as session:
            rows = list(
                await session.scalars(
                    select(LibraryAccess).where(
                        LibraryAccess.state == "linked",
                        LibraryAccess.service_id.in_([UUID(ref) for ref in libraries]),
                    )
                )
            )
        stored = 0
        for row in rows:
            provider = libraries[str(row.service_id)][0]
            try:
                stored += await self._member_sessions(provider, row, store)
            except Exception as exc:  # one member's library away never stops the others
                log.warning(
                    "member sessions not read: %s", type(exc).__name__, extra={"service": str(row.service_id)}
                )
        return stored

    async def _member_sessions(
        self,
        provider: Any,
        row: LibraryAccess,
        store: Callable[[UUID, Iterable[SourceActivity]], Awaitable[int]],
    ) -> int:
        if not row.account or await self._is_service_account(provider, row.account):
            return 0
        token = await self.token_for(row.user_id, row.service_id)
        if token is None:
            return 0
        since = row.sessions_at - OVERLAP if row.sessions_at is not None else None
        try:
            items: Sequence[SourceActivity] = unwrap(
                await asyncio.wait_for(provider.sessions(token, row.account, since), SESSIONS_TIMEOUT_S)
            )
        except ProviderAuthError:
            await self.refused(row.user_id, row.service_id)
            return 0
        mine = [i for i in items if i.external_user_id == row.account]
        stored = await store(row.service_id, mine) if mine else 0
        latest = max((i.started_at for i in mine), default=None)
        async with self.database.unit_of_work() as uow:
            current = await uow.session.get(
                LibraryAccess, (row.user_id, row.service_id), with_for_update=True
            )
            if current is not None:
                if latest is not None and (current.sessions_at is None or latest > current.sessions_at):
                    current.sessions_at = latest
                elif current.sessions_at is None:
                    current.sessions_at = utc_now(self.clock) - OVERLAP  # nothing read yet: from now on
        return stored

    # --- helpers --------------------------------------------------------------------------------------------
    def _reveal(self, token: str | None, holder: UUID, service: UUID, field: str) -> str | None:
        if token is None or self.box is None:
            return None
        try:
            return self.box.decrypt(token, context=_context(holder, service, field)).reveal()
        except SecretDecryptError:
            return None

    def _apply(
        self,
        row: LibraryAccess,
        grant: MemberGrant,
        box: SecretBox,
        holder: UUID,
        service: UUID,
        now: datetime,
    ) -> None:
        row.state = "linked"
        row.account = grant.account[:200]
        row.username = (grant.username or "")[:128] or row.username
        row.access_token = box.encrypt(grant.access_token, context=_context(holder, service, "access"))
        row.access_expires_at = grant.access_expires_at
        if grant.refresh_token:  # a library that does not rotate it gives none back: the old one holds
            row.refresh_token = box.encrypt(grant.refresh_token, context=_context(holder, service, "refresh"))
        row.failures, row.blocked_until, row.updated_at = 0, None, now

    async def _store(
        self, holder: UUID, service: UUID, grant: MemberGrant, box: SecretBox, now: datetime
    ) -> None:
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(LibraryAccess, (holder, service), with_for_update=True)
            if row is None:
                row = LibraryAccess(
                    user_id=holder, service_id=service, state="none", failures=0, created_at=now
                )
                uow.session.add(row)
            if row.account and row.account != grant.account:
                row.refresh_token = None  # another account than before: nothing of the old one stays
                row.sessions_at = None
            self._apply(row, grant, box, holder, service, now)

    async def _failed(self, holder: UUID, service: UUID, now: datetime) -> None:
        """A wrong password counted (in a transaction of its own); too many: the member waits."""
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(LibraryAccess, (holder, service), with_for_update=True)
            if row is None:
                row = LibraryAccess(
                    user_id=holder, service_id=service, state="none", failures=0, created_at=now
                )
                uow.session.add(row)
            row.failures = (row.failures or 0) + 1
            if row.failures >= MAX_FAILURES:
                row.blocked_until, row.failures = now + BLOCK, 0
            row.updated_at = now
