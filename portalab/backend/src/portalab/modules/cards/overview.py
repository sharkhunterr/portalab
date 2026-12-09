"""Issue 579 — the media cards at a glance, for the administration: the sets made from the works (present in
the library or not), their cards per kind — pictured, faces and characters looked for, cut out, retired —
the copies and packs given, and when the cards were last made. Read only, grouped counts."""

from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.modules.cards.models import Card, CardSet, Copy, Pack


async def cards_overview(session: AsyncSession) -> dict[str, Any]:
    set_rows = await session.execute(
        select(
            CardSet.kind,
            func.count(),
            func.count().filter(CardSet.present.is_(True)),
            func.max(CardSet.generated_at),
        ).group_by(CardSet.kind)
    )
    sets = [
        {"kind": kind, "total": total, "present": present, "generated_at": at.isoformat() if at else None}
        for kind, total, present, at in set_rows.all()
    ]
    card_rows = await session.execute(
        select(
            Card.kind,
            func.count(),
            func.count().filter(Card.art.is_not(None)),
            func.count().filter(Card.character_checked_at.is_not(None)),
            func.count().filter(Card.cutout.is_not(None)),
            func.count().filter(Card.retired.is_(True)),
        ).group_by(Card.kind)
    )
    cards = [
        {
            "kind": kind,
            "total": total,
            "pictured": art,
            "looked_for": checked,
            "cut_out": cut,
            "retired": gone,
        }
        for kind, total, art, checked, cut, gone in card_rows.all()
    ]
    cards.sort(key=lambda c: -c["total"])
    copies, owners = (
        await session.execute(select(func.count(), func.count(func.distinct(Copy.user_id))))
    ).one()
    given, opened = (
        await session.execute(select(func.count(), func.count().filter(Pack.opened_at.is_not(None))))
    ).one()
    return {
        "sets": sorted(sets, key=lambda s: -s["total"]),
        "cards": cards,
        "copies": copies,
        "collectors": owners,
        "packs": {"given": given, "opened": opened},
    }
