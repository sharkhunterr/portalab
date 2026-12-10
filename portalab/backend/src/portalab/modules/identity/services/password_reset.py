"""Issue 588: « Forgot password? » — a member asks for a one-time link by e-mail, when the Admin turned it on.

Secure by design:

* **off by default** (``identity.passwordReset.enabled``) and only usable while e-mail sending and the
  portal's public address are set (``PasswordResetMail.ready``): the link is built from that address, never
  from the request's Host header;
* **no enumeration**: the request always answers the same thing after the same work — one throttle count for
  the address, one look-up, one queued job — padded to a fixed minimum time; whether an account matched, and
  whether it may receive a link, is only decided by the background job;
* **who may**: a local account (a password of its own, no single sign-on link) with a login and an address,
  activated (an address proven by its invitation, or set by an administrator — members cannot change it
  themselves), active or dormant; never a household profile, a suspended or deleted account, nor the Admin
  (the command line stays their way: a mailbox taken over must not hand the portal over);
* **the token**: 256 bits from ``secrets``, only its SHA-256 kept, one per account (a new request replaces
  it), used once, expiring (``identity.passwordReset.tokenMinutes``), bound to the password and address it
  was sent for — any password change (or a new address) makes it worthless;
* **rate limits**: per network address (requests and failed uses) and per account (links sent), on the login
  throttle's table under keys of their own;
* **after the reset**: the password policy, every session signed out, a sensitive audit record, and
  ``user.password_changed`` (``by: "reset"``) — the member's confirmation, on the portal and by e-mail.
"""

import asyncio
import hashlib
import hmac
import time
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.identity_directory import PASSWORD_RESET_MAIL, PasswordResetMail
from portalab.core.authz_port import Principal
from portalab.core.errors import NotFound
from portalab.core.jobs.queue import enqueue
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.domain.display_name import login_lookup_key
from portalab.modules.identity.domain.state_machine import AccountState
from portalab.modules.identity.models import Credential, ExternalIdentity, PasswordResetToken, User
from portalab.modules.identity.observability import metrics
from portalab.modules.identity.services.account_service import AccountService
from portalab.modules.identity.services.common import Throttled, audit, log, publish, self_actor, user_ref
from portalab.modules.identity.services.credentials import (
    CredentialHasher,
    check_password_policy,
    set_password,
)
from portalab.modules.identity.services.households import profiles as household_profiles
from portalab.modules.identity.services.registration import InvalidToken
from portalab.modules.identity.services.sessions import SessionService, hash_token, ip_prefix, new_token
from portalab.modules.identity.services.throttle import LoginThrottleService
from portalab.modules.identity.settings import (
    PASSWORD_RESET_DEFAULT_MINUTES,
    PASSWORD_RESET_ENABLED,
    PASSWORD_RESET_MAX_MINUTES,
    PASSWORD_RESET_MINUTES,
)

KIND = "identity.password_reset_send"
#: the request's answer never comes sooner: the work it does (the same either way) stays well under it
REQUEST_FLOOR_SECONDS = 0.5
MAX_MATCHES = 5  # one address may belong to a few accounts (a family's shared mailbox)
ELIGIBLE_STATES = frozenset({AccountState.ACTIVE.value, AccountState.INACTIVE.value})
# requests per network address: five, then a minute, two, four… (capped at the throttle's 15 minutes)
REQUEST_FREE, REQUEST_DELAY = 5, timedelta(minutes=1)
# links sent per account: three, then five minutes, ten, fifteen — no mailbox flooded
ACCOUNT_FREE, ACCOUNT_DELAY = 3, timedelta(minutes=5)
# failed uses (an unknown, used or expired link) per network address
CONFIRM_FREE, CONFIRM_DELAY = 10, timedelta(seconds=30)


class PasswordResetUnavailable(NotFound):
    default_code = "auth.password_reset_unavailable"
    default_title = "Password reset is not offered"

    def __init__(self) -> None:
        super().__init__("This portal does not offer password reset by e-mail. Ask its administrator.")


def throttle_key_for(kind: str, subject: str | None) -> str:
    """The reset's own throttle keys — never equal to a sign-in key (those always hold a ``|``)."""
    return hashlib.sha256(f"portalab:password-reset:{kind}:{subject or '-'}".encode()).hexdigest()


def fingerprint(password_hash: str, email: str) -> str:
    """What a link is bound to: the password's current version (its hash changes with every change) and the
    address it was sent to."""
    material = f"{password_hash}\n{unicodedata.normalize('NFKC', email).strip().casefold()}"
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


@dataclass(frozen=True, slots=True)
class ResetSettings:
    enabled: bool
    minutes: int


async def pad(started: float, floor: float = REQUEST_FLOOR_SECONDS) -> None:
    """Wait until ``floor`` seconds have passed since ``started`` (``time.monotonic``)."""
    remaining = floor - (time.monotonic() - started)
    if remaining > 0:
        await asyncio.sleep(remaining)


class PasswordResetService:
    def __init__(
        self,
        ctx: IdentityContext,
        hasher: CredentialHasher,
        sessions: SessionService,
        throttle: LoginThrottleService,
        accounts: AccountService,
        *,
        floor: float = REQUEST_FLOOR_SECONDS,
    ) -> None:
        self.ctx = ctx
        self.accounts = accounts
        self.hasher = hasher
        self.sessions = sessions
        self.throttle = throttle
        self.floor = floor

    # --- settings ------------------------------------------------------------------------------------------
    def _provider(self, name: str) -> Any | None:
        try:
            providers = self.ctx.capabilities.system_providers(name)
        except Exception:
            return None
        return providers[0].provider if providers else None

    async def settings(self) -> ResetSettings:
        reader = self._provider(CONFIG)
        values: dict[str, Any] = {PASSWORD_RESET_ENABLED: False, PASSWORD_RESET_MINUTES: None}
        for key in values:
            try:
                if reader is not None:
                    values[key] = (await reader.get(key)).value
            except Exception:  # noqa: S112 — the default stands (off)
                continue
        minutes = values[PASSWORD_RESET_MINUTES]
        if not isinstance(minutes, int) or isinstance(minutes, bool):
            minutes = PASSWORD_RESET_DEFAULT_MINUTES
        return ResetSettings(
            enabled=values[PASSWORD_RESET_ENABLED] is True,
            minutes=max(5, min(minutes, PASSWORD_RESET_MAX_MINUTES)),
        )

    def mail(self) -> PasswordResetMail | None:
        provider: PasswordResetMail | None = self._provider(PASSWORD_RESET_MAIL)
        return provider

    async def mail_ready(self) -> bool:
        mail = self.mail()
        if mail is None:
            return False
        try:
            return bool(await mail.ready())
        except Exception:
            return False

    async def available(self) -> bool:
        """Offered on the sign-in page: turned on by the Admin, and e-mail can carry the link."""
        return (await self.settings()).enabled and await self.mail_ready()

    async def enabled_errors(self, value: Any) -> list[str]:
        """The administration's check of ``identity.passwordReset.enabled``: no « on » without e-mail."""
        if value is True and not await self.mail_ready():
            return [
                "Set up the e-mail sending and the portal's public address first (Communication): the reset "
                "link is sent by e-mail and built from that address."
            ]
        return []

    # --- the request ---------------------------------------------------------------------------------------
    async def request(self, identifier: str, *, client_ip: str | None) -> None:
        """« Forgot password? »: the same answer, after the same time, whatever the identifier matches."""
        started = time.monotonic()
        try:
            await self._request(identifier, client_ip=client_ip)
        finally:
            await pad(started, self.floor)

    async def _request(self, identifier: str, *, client_ip: str | None) -> None:
        if not await self.available():
            raise PasswordResetUnavailable()
        prefix = ip_prefix(client_ip)
        key = throttle_key_for("request", prefix)
        now = self.ctx.now()
        async with self.ctx.database.unit_of_work() as uow:
            blocked = await self.throttle.blocked_until(uow.session, key, now)
            if blocked is None:
                await self.throttle.record_failure(
                    uow.session, key, now, free_attempts=REQUEST_FREE, base_delay=REQUEST_DELAY
                )
                users = await self._matches(uow.session, identifier)
                await enqueue(
                    uow.session,
                    kind=KIND,
                    payload={"users": [str(user) for user in users], "ip_prefix": prefix},
                    clock=self.ctx.clock,
                )
        if blocked is not None:
            metrics.increment("identity.password_reset.throttled")
            raise Throttled(
                "Too many attempts. Try again later.",
                extensions={"retry_after_seconds": max(1, int((blocked - now).total_seconds()))},
            )
        metrics.increment("identity.password_reset.requested")

    @staticmethod
    async def _matches(session: AsyncSession, identifier: str) -> list[UUID]:
        """Accounts whose login or address is ``identifier`` — one query either way (eligibility: the job)."""
        text = unicodedata.normalize("NFKC", identifier).strip()[:320]
        login = login_lookup_key(text)
        conditions = [func.lower(User.email) == text.lower()] if "@" in text else []
        if login is not None:
            conditions.append(User.login == login)
        if not conditions:
            conditions.append(User.id.is_(None))  # the same round trip, matching nothing
        rows = await session.scalars(select(User.id).where(or_(*conditions)).limit(MAX_MATCHES))
        return list(rows)

    # --- the background job: decide, issue, send ------------------------------------------------------------
    async def deliver(self, payload: dict[str, Any]) -> int:
        """Job ``identity.password_reset_send``; returns how many links left (tests)."""
        users = [UUID(str(value)) for value in (payload.get("users") or [])][:MAX_MATCHES]
        prefix = payload.get("ip_prefix")
        if not users:
            return 0
        settings = await self.settings()
        mail = self.mail()
        if not settings.enabled or mail is None or not await self.mail_ready():
            return 0
        sent = 0
        origin = prefix if isinstance(prefix, str) else None
        for user_id in users:
            sent += await self._deliver_one(user_id, settings, mail, origin)
        return sent

    async def _deliver_one(
        self, user_id: UUID, settings: ResetSettings, mail: PasswordResetMail, prefix: str | None
    ) -> int:
        now = self.ctx.now()
        token = new_token()
        expires_at = now + timedelta(minutes=settings.minutes)
        async with self.ctx.database.unit_of_work() as uow:
            found = await self._eligible(uow.session, user_id)
            if found is None:
                metrics.increment("identity.password_reset.ineligible")
                return 0
            key = throttle_key_for("account", str(user_id))
            if await self.throttle.blocked_until(uow.session, key, now) is not None:
                metrics.increment("identity.password_reset.account_throttled")
                return 0
            await self.throttle.record_failure(
                uow.session, key, now, free_attempts=ACCOUNT_FREE, base_delay=ACCOUNT_DELAY
            )
            address, login = found[0].email or "", found[0].login_display or found[0].login or ""
            values = {
                "token_hash": hash_token(token),
                "fingerprint": found[1],
                "created_at": now,
                "expires_at": expires_at,
            }
            await uow.session.execute(  # a new request replaces the previous link
                insert(PasswordResetToken)
                .values(user_id=user_id, **values)
                .on_conflict_do_update(index_elements=["user_id"], set_=values)
            )
            await audit(
                self.ctx,
                uow.session,
                "identity.password_reset_requested",
                None,
                resource=user_ref(user_id),
                context={"ip_prefix": prefix, "expires_in_minutes": settings.minutes},
            )
        try:
            delivered = bool(await mail.deliver(user_id, token, expires_at, address=address, login=login))
        except Exception as exc:
            log.warning("password reset e-mail not sent", extra={"fields": {"error": type(exc).__name__}})
            delivered = False
        if not delivered:  # a link nobody received is worth nothing: gone at once
            async with self.ctx.database.unit_of_work() as uow:
                await uow.session.execute(
                    delete(PasswordResetToken).where(PasswordResetToken.token_hash == hash_token(token))
                )
            return 0
        metrics.increment("identity.password_reset.sent")
        return 1

    async def _eligible(self, session: AsyncSession, user_id: UUID) -> tuple[User, str] | None:
        """The account and its link's fingerprint when it may reset its password by e-mail, else ``None``."""
        row = (
            await session.execute(
                select(User, Credential.hash)
                .join(Credential, Credential.user_id == User.id)
                .where(User.id == user_id)
                .with_for_update(of=User)
            )
        ).one_or_none()
        if row is None:  # unknown, or no password of its own (the single sign-on)
            return None
        user, password_hash = row[0], row[1]
        if user.state not in ELIGIBLE_STATES or not user.login or not user.email or user.verified_at is None:
            return None
        linked = await session.scalar(
            select(ExternalIdentity.id).where(ExternalIdentity.user_id == user_id).limit(1)
        )
        if linked is not None:  # its provider's own recovery
            return None
        try:
            if await self.ctx.admin_authority().is_admin(session, user_id):
                return None  # the Admin: the command line (portalab admin reset-password)
        except Exception:
            return None  # fail closed: nobody can tell who the Admin is
        if user_id in await household_profiles(self.ctx):
            return None
        return user, fingerprint(password_hash, user.email)

    # --- the use of a link ---------------------------------------------------------------------------------
    async def reset(self, token: str, password: str, *, client_ip: str | None) -> int:
        """Set a new password from a link; returns how many sessions were signed out."""
        if not await self.available():
            raise InvalidToken()
        prefix = ip_prefix(client_ip)
        key = throttle_key_for("confirm", prefix)
        now = self.ctx.now()
        async with self.ctx.database.unit_of_work() as uow:
            blocked = await self.throttle.blocked_until(uow.session, key, now)
        if blocked is not None:
            metrics.increment("identity.password_reset.throttled")
            raise Throttled(
                "Too many attempts. Try again later.",
                extensions={"retry_after_seconds": max(1, int((blocked - now).total_seconds()))},
            )
        signed_out = await self._reset(token, password, now)
        if signed_out is None:
            await self._failed(key, prefix, now)
            raise InvalidToken()
        return signed_out

    async def _reset(self, token: str, password: str, now: datetime) -> int | None:
        async with self.ctx.database.unit_of_work() as uow:
            session = uow.session
            row = (
                await session.execute(
                    select(PasswordResetToken)
                    .where(PasswordResetToken.token_hash == hash_token(token))
                    .with_for_update()
                )
            ).scalar_one_or_none()
            if row is None or row.expires_at <= now:
                return None
            found = await self._eligible(session, row.user_id)
            if found is None or not hmac.compare_digest(found[1], row.fingerprint):
                await session.delete(row)  # bound to a password or an address that changed: spent
                await session.flush()
                return None
            user = found[0]
            check_password_policy(
                password,
                self.ctx.config.password_policy,
                personal=(user.login or "", user.display_name or ""),
            )  # refused: the link stays usable for a better password
            await session.execute(delete(PasswordResetToken).where(PasswordResetToken.user_id == user.id))
            await set_password(session, self.hasher, user.id, password, now)
            signed_out = await self.sessions.revoke_all(session, user.id, now, "password_change")
            member = Principal(user_id=user.id)
            if user.state == AccountState.INACTIVE.value:  # back from dormancy, as a sign-in would
                await self.accounts.transition(
                    session, user, AccountState.ACTIVE, self_actor(member), reason="password_reset"
                )
            await audit(
                self.ctx,
                session,
                "identity.password_reset",
                member,
                resource=user_ref(user.id),
                context={"sessions_signed_out": signed_out, "by": "reset"},
                sensitive=True,
            )
            await publish(
                self.ctx, session, "user.password_changed", user.id, actor=member, occurred_at=now,
                metadata={"by": "reset", "sessions_signed_out": signed_out},
            )  # fmt: skip
        metrics.increment("identity.password_reset.completed")
        return signed_out

    async def _failed(self, key: str, prefix: str | None, now: datetime) -> None:
        metrics.increment("identity.password_reset.invalid")
        async with self.ctx.database.unit_of_work() as uow:
            await self.throttle.record_failure(
                uow.session, key, now, free_attempts=CONFIRM_FREE, base_delay=CONFIRM_DELAY
            )
            await audit(
                self.ctx,
                uow.session,
                "identity.password_reset_failed",
                None,
                decision="deny",
                result="failure",
                context={"ip_prefix": prefix},
            )
