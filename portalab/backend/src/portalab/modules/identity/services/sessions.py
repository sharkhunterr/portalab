"""Server-side sessions (research R1): opaque 256-bit token, only its SHA-256 stored, idle + absolute expiry.

Sessions are revocable immediately (logout, suspension, deletion, admin action); permissions are evaluated
per request, so a revoked or demoted user never keeps stale rights. The CSRF token is derived from the
session token (double-submit bound to the session, research R6), so it needs no storage.
"""

import hashlib
import hmac
import ipaddress
import secrets
from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.modules.identity.models import UserSession
from portalab.modules.identity.settings import IdentityConfig

TOKEN_BYTES = 32
LAST_SEEN_GRANULARITY = timedelta(minutes=1)
# issue 280: how long a proof of who holds the session (a password, a code, a fresh sign-on) opens the
# sensitive actions (plugins, backups, services, outbound connections)
RECENT_CONFIRMATION = timedelta(minutes=5)


def recently_confirmed(row: UserSession, now: datetime) -> bool:
    return row.confirmed_at is not None and now - row.confirmed_at <= RECENT_CONFIRMATION


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(TOKEN_BYTES)


def csrf_token_for(session_token: str) -> str:
    return hashlib.sha256(b"portalab-csrf:" + session_token.encode("utf-8")).hexdigest()


def csrf_matches(session_token: str, presented: str | None) -> bool:
    return presented is not None and hmac.compare_digest(csrf_token_for(session_token), presented)


def ip_prefix(address: str | None) -> str | None:
    """Truncated client address (IPv4 /24, IPv6 /48) — enough for abuse analysis, not for tracking."""
    if not address:
        return None
    try:
        ip = ipaddress.ip_address(address)
    except ValueError:
        return None
    prefix = 24 if ip.version == 4 else 48
    return str(ipaddress.ip_network(f"{ip}/{prefix}", strict=False))


def summarize_user_agent(user_agent: str | None) -> str | None:
    if not user_agent:
        return None
    return user_agent.split(" ", 1)[0][:128]


@dataclass(frozen=True, slots=True)
class IssuedSession:
    session_id: UUID
    token: str
    csrf_token: str
    expires_at: datetime


class SessionService:
    """Reads the identity settings at each call when given a provider (live configuration, spec 020)."""

    def __init__(self, config: IdentityConfig | Callable[[], IdentityConfig]) -> None:
        self._config = config

    @property
    def config(self) -> IdentityConfig:
        return self._config() if callable(self._config) else self._config

    def _expiry(
        self, created_at: datetime, last_seen_at: datetime, idle_minutes: int | None = None
    ) -> datetime:
        limit = self.config.session_idle_minutes
        idle = last_seen_at + timedelta(minutes=min(idle_minutes or limit, limit))
        absolute = created_at + timedelta(hours=self.config.session_absolute_hours)
        return min(idle, absolute)

    async def create(
        self,
        session: AsyncSession,
        user_id: UUID,
        now: datetime,
        *,
        user_agent: str | None = None,
        client_ip: str | None = None,
        confirmed: bool = True,
        admin: bool = False,
    ) -> IssuedSession:
        token = new_token()
        idle = self.config.admin_session_idle_minutes if admin else None
        row = UserSession(
            token_hash=hash_token(token),
            user_id=user_id,
            created_at=now,
            last_seen_at=now,
            expires_at=self._expiry(now, now, idle),
            idle_minutes=idle,
            user_agent_summary=summarize_user_agent(user_agent),
            ip_prefix=ip_prefix(client_ip),
            confirmed_at=now if confirmed else None,
        )
        session.add(row)
        await session.flush()
        return IssuedSession(row.id, token, csrf_token_for(token), row.expires_at)

    async def resolve(
        self, session: AsyncSession, token: str, now: datetime, *, seen: list[datetime] | None = None
    ) -> UserSession | None:
        """The live session for ``token`` (sliding idle expiry), or ``None``; ``seen`` receives the previous
        activity when it moves (027: a new day's first request is a visit)."""
        row = (
            await session.execute(select(UserSession).where(UserSession.token_hash == hash_token(token)))
        ).scalar_one_or_none()
        if row is None or row.revoked_at is not None or row.expires_at <= now:
            return None
        if now - row.last_seen_at >= LAST_SEEN_GRANULARITY:
            if seen is not None:
                seen.append(row.last_seen_at)
            row.last_seen_at = now
            row.expires_at = self._expiry(row.created_at, now, row.idle_minutes)
        return row

    async def confirm(self, session: AsyncSession, session_id: UUID, now: datetime) -> None:
        """Issue 280: the holder just proved who they are."""
        await session.execute(
            update(UserSession)
            .where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
            .values(confirmed_at=now)
        )

    async def revoke(self, session: AsyncSession, session_id: UUID, now: datetime, reason: str) -> bool:
        result = await session.execute(
            update(UserSession)
            .where(UserSession.id == session_id, UserSession.revoked_at.is_(None))
            .values(revoked_at=now, revoke_reason=reason)
        )
        return bool(getattr(result, "rowcount", 0))

    async def revoke_all(
        self,
        session: AsyncSession,
        user_id: UUID,
        now: datetime,
        reason: str,
        *,
        except_id: UUID | None = None,
    ) -> int:
        statement = update(UserSession).where(
            UserSession.user_id == user_id, UserSession.revoked_at.is_(None)
        )
        if except_id is not None:
            statement = statement.where(UserSession.id != except_id)
        result = await session.execute(statement.values(revoked_at=now, revoke_reason=reason))
        return int(getattr(result, "rowcount", 0) or 0)
