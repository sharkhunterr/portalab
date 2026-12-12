"""027: « came today » — ``user.visited`` once a day per member, at the sign-in and at the first request of a
new day of a session kept open (a member who stays signed in for weeks still visits each day). The day is
the economy's (``economy.timezone``), the one daily quests count in; one event per day (dedup).

Issue 617: the zone is read through the settings, which take a database connection of their own — callers
resolve it with :func:`visit_zone` *before* opening their unit of work, never while holding a connection (a
page's burst of requests each holding one and waiting for a second emptied the pool)."""

import time
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.core.authz_port import Principal
from portalab.modules.identity.context import IdentityContext
from portalab.modules.identity.services.common import publish

_zone: tuple[float, ZoneInfo] | None = None


async def visit_zone(ctx: IdentityContext) -> ZoneInfo:
    """The economy's time zone, kept five minutes — may read a setting (its own connection)."""
    global _zone
    if _zone is not None and time.monotonic() - _zone[0] < 300:
        return _zone[1]
    zone = ZoneInfo("UTC")
    try:
        providers = ctx.capabilities.system_providers(CONFIG)
        if providers:
            zone = ZoneInfo(str((await providers[0].provider.get("economy.timezone")).value or "UTC"))
    except Exception:  # noqa: S110 — the day falls back to UTC's
        pass
    _zone = (time.monotonic(), zone)
    return zone


def day_in(zone: ZoneInfo, at: datetime) -> str:
    return at.astimezone(zone).date().isoformat()


async def record_visit(
    ctx: IdentityContext,
    session: AsyncSession,
    user_id: UUID,
    now: datetime,
    *,
    zone: ZoneInfo,
    since: datetime | None = None,
) -> None:
    """Publishes today's visit unless ``since`` (the session's previous activity) was already today."""
    day = day_in(zone, now)
    if since is not None and day_in(zone, since) == day:
        return
    await publish(
        ctx,
        session,
        "user.visited",
        user_id,
        actor=Principal(user_id=user_id),
        occurred_at=now,
        metadata={"day": day},
        dedup_key=f"user.visited:{user_id}:{day}",
    )
