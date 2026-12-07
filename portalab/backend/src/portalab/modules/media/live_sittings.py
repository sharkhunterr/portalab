"""Issue 558: who watches a live TV channel with the portal's player, now.

The media server does not list the portal's live streams among its sessions (they are tuned and transcoded
for the portal's own player), so « playing now » would never show them. A sitting is opened when a channel is
tuned, kept alive by the player's reports (its state with them: playing, paused), and ended when the player
stops it; one nothing was heard of for ``IDLE`` is over on its own (a closed tab says nothing).
"""

from __future__ import annotations

import logging
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import select, update

from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import LiveSitting

log = logging.getLogger(__name__)

LIVE = "live:"  # a live channel's ticket item: ``live:<channel>``
IDLE = timedelta(minutes=2)
STATES = ("playing", "paused", "buffering")


class LiveSittings:
    def __init__(self, database: Database, clock: Clock | None = None) -> None:
        self.database = database
        self.clock = clock

    async def opened(self, user: UUID, session: str, channel: str) -> None:
        """A channel tuned: this member's other live sittings end (zapping), this one opens."""
        now = utc_now(self.clock)
        try:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    update(LiveSitting)
                    .where(LiveSitting.user_id == user, LiveSitting.ended_at.is_(None))
                    .values(ended_at=now)
                )
                uow.session.add(
                    LiveSitting(
                        session=session[:64],
                        user_id=user,
                        channel=channel[:200],
                        state="buffering",
                        started_at=now,
                        updated_at=now,
                    )
                )
        except Exception:  # the channel plays on whatever happens to « playing now »
            log.warning("live sitting not opened", exc_info=True)

    async def heard(self, user: UUID, session: str, state: str) -> None:
        """The player reported: the sitting lives on, in this state (``stopped`` ends it)."""
        if state not in STATES:
            await self.closed(user, session)
            return
        try:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    update(LiveSitting)
                    .where(
                        LiveSitting.session == session[:64],
                        LiveSitting.user_id == user,
                        LiveSitting.ended_at.is_(None),
                    )
                    .values(state=state, updated_at=utc_now(self.clock))
                )
        except Exception:
            log.warning("live sitting not kept", exc_info=True)

    async def closed(self, user: UUID, session: str) -> None:
        try:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    update(LiveSitting)
                    .where(
                        LiveSitting.session == session[:64],
                        LiveSitting.user_id == user,
                        LiveSitting.ended_at.is_(None),
                    )
                    .values(ended_at=utc_now(self.clock))
                )
        except Exception:
            log.warning("live sitting not closed", exc_info=True)

    async def watching(self, since: datetime | None = None) -> list[LiveSitting]:
        """The sittings under way: open, heard of less than ``IDLE`` ago — the latest first."""
        now = utc_now(self.clock)
        async with self.database.session() as session:
            rows = await session.scalars(
                select(LiveSitting)
                .where(LiveSitting.ended_at.is_(None), LiveSitting.updated_at >= (since or now - IDLE))
                .order_by(LiveSitting.started_at.desc())
                .limit(12)
            )
            return list(rows.all())
