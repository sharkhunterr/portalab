"""Issue 557 — every member back to zero: what the shop credited to Media and is not spent yet goes with the
rest of the purchases — rescues, requests to the radio's DJ, extra request units — each brought to zero by an
``admin`` row of its ledger. What they were spent on stays: the titles rescued stay saved, the requests made
stay made, and the media history is untouched."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.progression_reset import ResetOutcome, ResetPreview
from portalab.core.ids import new_id
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import QuotaLedger, QuotaUnits, RadioCreditLedger, RescueLedger

SOURCE = "progression_reset"


class MediaReset:
    def __init__(self, *, clock: Clock | None = None) -> None:
        self.clock = clock

    @staticmethod
    async def _left(session: AsyncSession, ledger: Any) -> list[tuple[Any, int]]:
        total = func.sum(ledger.delta)
        rows = await session.execute(select(ledger.user_id, total).group_by(ledger.user_id).having(total > 0))
        return [(user, int(amount)) for user, amount in rows.all()]

    async def preview(self, session: AsyncSession) -> ResetPreview:
        rescues = await self._left(session, RescueLedger)
        radio = await self._left(session, RadioCreditLedger)
        units = (
            await session.execute(
                select(QuotaUnits.user_id, QuotaUnits.units_remaining).where(QuotaUnits.units_remaining > 0)
            )
        ).all()
        return ResetPreview(
            counts={
                "rescues": sum(n for _, n in rescues),
                "radio_requests": sum(n for _, n in radio),
                "request_units": sum(int(n) for _, n in units),
            },
            members=frozenset(u for u, _ in (*rescues, *radio, *units)),
        )

    async def reset(self, session: AsyncSession) -> ResetOutcome:
        now = utc_now(self.clock)
        counts = {"rescues": 0, "radio_requests": 0, "request_units": 0}
        for user, left in await self._left(session, RescueLedger):
            session.add(
                RescueLedger(
                    user_id=user,
                    delta=-left,
                    reason="admin",
                    source_ref=f"{SOURCE}:{new_id()}",
                    created_at=now,
                )
            )
            counts["rescues"] += left
        for user, left in await self._left(session, RadioCreditLedger):
            session.add(
                RadioCreditLedger(
                    user_id=user,
                    delta=-left,
                    reason="admin",
                    source_ref=f"{SOURCE}:{new_id()}",
                    created_at=now,
                )
            )
            counts["radio_requests"] += left
        rows = await session.execute(
            select(QuotaUnits).where(QuotaUnits.units_remaining > 0).with_for_update()
        )
        for row in rows.scalars().all():
            session.add(
                QuotaLedger(
                    user_id=row.user_id,
                    delta=-row.units_remaining,
                    reason="admin",
                    source_ref=SOURCE,
                    idempotency_key=f"{SOURCE}:{new_id()}",
                    created_at=now,
                )
            )
            counts["request_units"] += int(row.units_remaining)
            row.units_remaining, row.updated_at = 0, now
        await session.flush()
        return ResetOutcome(counts=counts)
