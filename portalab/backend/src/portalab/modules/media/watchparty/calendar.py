"""Spec 033: my watch parties in the calendar (011), at their screening time — « the one »'s title once
chosen."""

from datetime import datetime, timedelta
from uuid import UUID

from portalab.capabilities.content import CalendarItem, CalendarSourceResult
from portalab.capabilities.i18n import LocaleContext
from portalab.core.authz_port import Principal
from portalab.core.time import utc_now
from portalab.modules.media.watchparty.service import WatchParties

# the calendar's own words for a party whose title is not chosen yet (the calendar shows item titles as is)
UNTITLED = {"fr": "On regarde quoi ?", "en": "What are we watching?"}


class WatchPartyCalendarSource:
    kind = "media_watchparty"
    label_key = "calendar:source.media_watchparty"

    def __init__(self, parties: WatchParties) -> None:
        self.parties = parties

    def _item(self, party: dict[str, object], language: str) -> CalendarItem:
        at = party["at"]
        assert isinstance(at, datetime)
        chosen = party.get("chosen")
        title = (
            str(chosen["title"]) if isinstance(chosen, dict) else UNTITLED.get(language[:2], UNTITLED["en"])
        )
        image = chosen.get("image_id") if isinstance(chosen, dict) else None
        return CalendarItem(
            source_kind=self.kind,
            source_id=str(party["id"]),
            type="event",
            title=title,
            starts_at=at,
            ends_at=at + timedelta(hours=2),
            status="done" if party["state"] == "closed" else "scheduled",
            url_ref=f"/media/watch-parties/{party['id']}",
            category="watchparty",
            image=f"/api/v1/media/images/{image}" if image else None,
        )

    async def items(
        self, start: datetime, end: datetime, viewer: Principal, ctx: LocaleContext
    ) -> CalendarSourceResult:
        if viewer.user_id is None:
            return CalendarSourceResult()
        try:
            found = await self.parties.calendar(viewer, start, end)
        except Exception:
            return CalendarSourceResult(state="unavailable", as_of=utc_now(self.parties.clock))
        return CalendarSourceResult(
            items=[self._item(p, ctx.language) for p in found], as_of=utc_now(self.parties.clock)
        )

    async def item(self, source_id: str, viewer: Principal) -> CalendarItem | None:
        if viewer.user_id is None:
            return None
        try:
            party = await self.parties.view(viewer, UUID(source_id))
        except Exception:
            return None
        if party["state"] == "cancelled":
            return None
        return self._item(
            {
                "id": party["id"],
                "at": party["screening_at"],
                "state": party["state"],
                "chosen": party["chosen"],
            },
            "en",
        )
