"""Issue 652: the statistics of the libraries themselves (the « Serveur » view) — what the server holds, not
what was played: its titles by kind and genre, what came in over the period (against the period before), the
years the titles came out, and how much of it the member, their household and the community have played.

Only the works a member can open count: available, active titles of the work kinds (a series, not its
episodes; an album, not its tracks). « Added » is the day its service says it came in (as « Recently added »),
else the day it became available here.
"""

from collections import defaultdict
from collections.abc import Sequence
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import Select, distinct, func, select

from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.insights.stats import Whose, Window, of_whom, window
from portalab.modules.media.models import Activity, MediaObject, ObjectTag, SourceItem

# the works a library holds, per statistics category (live TV and the radio hold none)
LIBRARY_KINDS: dict[str, tuple[str, ...]] = {
    "all": ("movie", "series", "book", "audiobook", "game", "album"),
    "movies": ("movie",),
    "series": ("series",),
    "music": ("album",),
    "books": ("book",),
    "audiobooks": ("audiobook",),
    "games": ("game",),
    "live": (),
    "radio": (),
}
GENRES = 12
RECENT = 10
MIN_YEAR = 1870  # a year before the cinema is a typo in a source, not a release


# the day each title came into its services (the earliest, when several hold it)
ARRIVED = (
    select(SourceItem.object_id, func.min(SourceItem.observed_at).label("at"))
    .where(SourceItem.active.is_(True))
    .group_by(SourceItem.object_id)
    .subquery("arrived")
)


def added_at() -> Any:
    return func.coalesce(ARRIVED.c.at, MediaObject.available_at, MediaObject.first_seen_at)


class LibraryInsights:
    def __init__(self, database: Database, *, clock: Clock | None = None) -> None:
        self.database = database
        self.clock = clock

    @staticmethod
    def _works(kinds: Sequence[str], *columns: Any) -> Select[Any]:
        return (
            select(*columns)
            .select_from(MediaObject)
            .where(
                MediaObject.kind.in_(kinds),
                MediaObject.available.is_(True),
                MediaObject.status == "active",
            )
        )

    def _dated(self, kinds: Sequence[str], *columns: Any) -> Select[Any]:
        return self._works(kinds, *columns).outerjoin(ARRIVED, ARRIVED.c.object_id == MediaObject.id)

    def _added(self, win: Window, kinds: Sequence[str], *columns: Any) -> Select[Any]:
        query = self._dated(kinds, *columns).where(added_at() < win.end)
        return query.where(added_at() >= win.start) if win.start is not None else query

    async def overview(
        self, *, period: str, category: str, me: Whose, household: Whose | None
    ) -> dict[str, Any]:
        win = window(period, utc_now(self.clock))
        kinds = LIBRARY_KINDS.get(category, LIBRARY_KINDS["all"])
        out: dict[str, Any] = {
            "period": {
                "key": win.key,
                "start": win.start.isoformat() if win.start else None,
                "end": win.end.isoformat(),
            },
            "category": category if category in LIBRARY_KINDS else "all",
            "totals": {"titles": 0, "added": 0, "added_before": None, "genres": 0, "played": 0},
            "by_kind": [],
            "genres": [],
            "platforms": [],
            "added": {"unit": "day", "points": []},
            "years": [],
            "coverage": [],
            "recent": [],
        }
        if not kinds:
            return out
        async with self.database.session() as session:
            by_kind = {
                kind: int(n)
                for kind, n in (
                    await session.execute(
                        self._works(kinds, MediaObject.kind, func.count()).group_by(MediaObject.kind)
                    )
                ).all()
            }
            added_by_kind = {
                kind: int(n)
                for kind, n in (
                    await session.execute(
                        self._added(win, kinds, MediaObject.kind, func.count()).group_by(MediaObject.kind)
                    )
                ).all()
            }
            before = win.previous()
            added_before = (
                int(await session.scalar(self._added(before, kinds, func.count())) or 0) if before else None
            )
            genre_rows = (
                await session.execute(
                    self._works(kinds, ObjectTag.value, func.count(distinct(MediaObject.id)))
                    .join(ObjectTag, ObjectTag.object_id == MediaObject.id)
                    .where(ObjectTag.tag_kind == "genre", _not_its_platform())
                    .group_by(ObjectTag.value)
                    .order_by(func.count(distinct(MediaObject.id)).desc(), ObjectTag.value)
                )
            ).all()
            new_by_genre = {
                name: int(n)
                for name, n in (
                    await session.execute(
                        self._added(win, kinds, ObjectTag.value, func.count(distinct(MediaObject.id)))
                        .join(ObjectTag, ObjectTag.object_id == MediaObject.id)
                        .where(ObjectTag.tag_kind == "genre", _not_its_platform())
                        .group_by(ObjectTag.value)
                    )
                ).all()
            }
            years = (
                await session.execute(
                    self._works(kinds, MediaObject.year, func.count())
                    .where(MediaObject.year >= MIN_YEAR, MediaObject.year <= win.end.year + 1)
                    .group_by(MediaObject.year)
                    .order_by(MediaObject.year)
                )
            ).all()
            platform = MediaObject.effective["platform"].astext
            platforms = (
                (
                    await session.execute(
                        self._works(kinds, platform, func.count())
                        .where(MediaObject.kind == "game", platform.is_not(None), platform != "")
                        .group_by(platform)
                        .order_by(func.count().desc(), platform)
                        .limit(GENRES)
                    )
                ).all()
                if "game" in kinds
                else []
            )
            timeline = await self._timeline(session, win, kinds)
            coverage = await self._coverage(session, kinds, me, household)
            recent = (
                await session.execute(
                    self._added(
                        win,
                        kinds,
                        MediaObject.id,
                        MediaObject.title,
                        MediaObject.kind,
                        MediaObject.year,
                        added_at(),
                    )
                    .order_by(added_at().desc(), MediaObject.sort_title)
                    .limit(RECENT)
                )
            ).all()
        out["totals"] = {
            "titles": sum(by_kind.values()),
            "added": sum(added_by_kind.values()),
            "added_before": added_before,
            "genres": len(genre_rows),
            "played": sum(row["community"] for row in coverage),
        }
        out["by_kind"] = sorted(
            ({"kind": kind, "titles": n, "added": added_by_kind.get(kind, 0)} for kind, n in by_kind.items()),
            key=lambda row: -row["titles"],
        )
        out["genres"] = [
            {"name": name, "titles": int(n), "added": new_by_genre.get(name, 0)}
            for name, n in genre_rows[:GENRES]
        ]
        out["platforms"] = [{"name": name, "titles": int(n)} for name, n in platforms]
        out["added"] = timeline
        out["years"] = [{"year": int(year), "titles": int(n)} for year, n in years]
        out["coverage"] = coverage
        out["recent"] = [
            {"id": str(id_), "title": title, "kind": kind, "year": year, "at": at.isoformat()}
            for id_, title, kind, year, at in recent
        ]
        return out

    async def _timeline(self, session: Any, win: Window, kinds: Sequence[str]) -> dict[str, Any]:
        start = win.start
        if start is None:
            first = await session.scalar(self._dated(kinds, func.min(added_at())))
            if first is None:
                return {"unit": "month", "points": []}
            start = first
        days = (win.end - start).days
        unit = "day" if days <= 92 else ("week" if days <= 731 else "month")
        bucket = func.date_trunc(unit, added_at(), "UTC").label("bucket")
        rows = (
            await session.execute(
                self._added(win, kinds, bucket, MediaObject.kind, func.count()).group_by(
                    bucket, MediaObject.kind
                )
            )
        ).all()
        counted: dict[str, dict[str, int]] = defaultdict(dict)
        for at, kind, n in rows:
            counted[at.date().isoformat()][kind] = int(n)
        points = []
        for day in _buckets(start, win.end, unit):
            key = day.date().isoformat()
            by_kind = counted.get(key, {})
            points.append({"date": key, "by_kind": by_kind, "titles": sum(by_kind.values())})
        return {"unit": unit, "points": points}

    async def _coverage(
        self, session: Any, kinds: Sequence[str], me: Whose, household: Whose | None
    ) -> list[dict[str, Any]]:
        """Per kind, the titles held and how many of them were played (ever) by the member, their household
        and anyone — a play counted once, whichever service told it."""
        titles = {
            kind: int(n)
            for kind, n in (
                await session.execute(
                    self._works(kinds, MediaObject.kind, func.count()).group_by(MediaObject.kind)
                )
            ).all()
        }

        async def played(user: Whose) -> dict[str, int]:
            query = (
                self._works(kinds, MediaObject.kind, func.count(distinct(MediaObject.id)))
                .join(Activity, Activity.work_id == MediaObject.id)
                .where(Activity.counted.is_(True))
                .group_by(MediaObject.kind)
            )
            if user is not None:
                query = query.where(of_whom(Activity.user_id, user))
            else:
                query = query.where(Activity.user_id.is_not(None))
            return {kind: int(n) for kind, n in (await session.execute(query)).all()}

        mine = await played(me)
        theirs = await played(household) if household is not None else None
        everyone = await played(None)
        return sorted(
            (
                {
                    "kind": kind,
                    "titles": n,
                    "me": mine.get(kind, 0),
                    "household": theirs.get(kind, 0) if theirs is not None else None,
                    "community": everyone.get(kind, 0),
                }
                for kind, n in titles.items()
            ),
            key=lambda row: -row["titles"],
        )


def _not_its_platform() -> Any:
    """A game's console, told among its genres by some sources (« Atari 2600 »), is no genre."""
    return ObjectTag.value != func.coalesce(MediaObject.effective["platform"].astext, "")


def _buckets(start: datetime, end: datetime, unit: str) -> list[datetime]:
    """Every bucket of the period, the empty ones too (a chart without gaps)."""
    if unit == "day":
        first = start.replace(hour=0, minute=0, second=0, microsecond=0)
    elif unit == "week":
        day = start.replace(hour=0, minute=0, second=0, microsecond=0)
        first = day - timedelta(days=day.weekday())
    else:
        first = start.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    out = []
    at = first
    while at < end:
        out.append(at)
        if unit == "day":
            at += timedelta(days=1)
        elif unit == "week":
            at += timedelta(days=7)
        else:
            at = at.replace(year=at.year + 1, month=1) if at.month == 12 else at.replace(month=at.month + 1)
    return out
