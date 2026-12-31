"""Issue 671 — what the administrators' dashboard tells of the plays: what plays now (and who, on what), the
whole history of the plays, page by page, with every detail its source told, and what each member is in the
middle of. For media managers only, who already read members' names and plays in the statistics."""

import asyncio
import base64
import json
import logging
import time
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import asdict
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import and_, func, or_, select

from portalab.capabilities.media import PLAYBACK_CONTROL, unwrap
from portalab.capabilities.media.playing import (
    PLAYBACK_DETAILS,
    PLAYED_DETAILS,
    Place,
    PlayDetails,
    is_public,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.discovery.recent import works_of
from portalab.modules.media.insights.continuing import FINISHED, STARTED, TMDB_KIND, progress_of
from portalab.modules.media.insights.stats import window, work_key
from portalab.modules.media.models import Activity, MediaObject, PlaybackSession

FRESH = timedelta(minutes=3)  # a session its server told less than this ago is still under way
PLAYING = ("playing", "paused", "buffering")
UNDER_WAY_DAYS = 30
UNDER_WAY_KINDS = ("movie", "episode", "book", "audiobook")
PER_MEMBER = 6
OTHER_PLAYS = 8
DETAILS_S = 8.0  # how a play is streamed, read again that often at most
DETAILS_WAIT_S = 5.0  # a server slower than that: the plays are shown without
PLAYED_WAIT_S = 20.0  # a page of past plays, asked apart from their list
PLAYED_KEPT = 1000
PLACE_S, NO_PLACE_S = 86_400.0, 900.0

log = logging.getLogger(__name__)


def _cursor(at: datetime, row: UUID) -> str:
    return base64.urlsafe_b64encode(json.dumps([at.isoformat(), str(row)]).encode()).decode().rstrip("=")


def _after(cursor: str | None) -> tuple[datetime, UUID] | None:
    """Where the previous page stopped; anything malformed starts again from the first page."""
    if not cursor:
        return None
    try:
        at, row = json.loads(base64.urlsafe_b64decode(cursor + "=" * (-len(cursor) % 4)))
        stamp = datetime.fromisoformat(at)
        return (stamp, UUID(row)) if stamp.tzinfo else None
    except (ValueError, TypeError):
        return None


def _like(text: str) -> str:
    escaped = text.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


def session_of(row: PlaybackSession) -> str:
    """The server's own number of a session: the portal's key is « <service>:<number> », « #<date> » when the
    number was reused."""
    return row.session_key.removeprefix(f"{row.service_id}:").split("#", 1)[0]


class PlaysBoard:
    def __init__(
        self, database: Database, capabilities: CapabilityRegistry, *, clock: Clock | None = None
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.clock = clock
        # issue 679, in memory only: an address and its place are personal data
        self._details: dict[str, tuple[float, dict[str, PlayDetails]]] = {}
        self._played: dict[tuple[str, str], PlayDetails] = {}  # a past play's never change
        self._places: dict[str, tuple[float, Place | None]] = {}

    def controls(self) -> dict[str, Any]:
        """The media servers that let a play be stopped, by service."""
        try:
            return {p.instance_ref: p.provider for p in self.capabilities.system_providers(PLAYBACK_CONTROL)}
        except Exception:
            return {}

    # --- how it is streamed (issue 679) -------------------------------------------------------------------
    async def details(self, services: Iterable[str]) -> dict[tuple[str, str], dict[str, Any]]:
        """How the plays under way on these media servers are streamed, by service and session; a server that
        does not answer (or does not tell it) is left out."""
        try:
            found = {p.instance_ref: p.provider for p in self.capabilities.system_providers(PLAYBACK_DETAILS)}
        except Exception:
            return {}
        asked = [(ref, found[ref]) for ref in set(services) if ref in found]
        read = await asyncio.gather(*(self._read(ref, provider) for ref, provider in asked))
        return {(ref, key): told for (ref, _), plays in zip(asked, read, strict=True) for key, told in plays}

    async def _read(self, ref: str, provider: Any) -> list[tuple[str, dict[str, Any]]]:
        now, held = time.monotonic(), self._details.get(ref)
        if held is not None and now - held[0] < DETAILS_S:
            plays = held[1]
        else:
            try:
                told = unwrap(await asyncio.wait_for(provider.details(), timeout=DETAILS_WAIT_S))
            except Exception as exc:
                log.info("the plays' details could not be read: %s", type(exc).__name__)
                return []
            plays = {play.session_key: play for play in told}
            self._details[ref] = (now, plays)
        return await self._placed(provider, plays)

    async def _placed(
        self, provider: Any, plays: Mapping[str, PlayDetails]
    ) -> list[tuple[str, dict[str, Any]]]:
        """The plays with where their address is, each address asked once."""
        wanted = {a: play for play in plays.values() if (a := self._outside(play)) is not None}
        found = await asyncio.gather(*(self._place(provider, address) for address in wanted))
        places = dict(zip(wanted, found, strict=True))
        out = []
        for key, play in plays.items():
            place = places.get(play.address or "") if self._outside(play) else None
            out.append((key, {**asdict(play), "place": asdict(place) if place else None}))
        return out

    @staticmethod
    def _outside(play: PlayDetails) -> str | None:
        return play.address if play.network in ("remote", "relay") and is_public(play.address) else None

    async def played(self, plays: Sequence[UUID]) -> dict[str, dict[str, Any]]:
        """How past plays were streamed, by play — those whose source kept it."""
        try:
            found = {p.instance_ref: p.provider for p in self.capabilities.system_providers(PLAYED_DETAILS)}
        except Exception:
            return {}
        if not found or not plays:
            return {}
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(Activity.id, Activity.service_id, Activity.ref, Activity.started_at).where(
                        Activity.id.in_(plays), Activity.service_id.in_([UUID(ref) for ref in found])
                    )
                )
            ).all()
        ids = {(str(service), ref): str(play) for play, service, ref, _ in rows}
        starts: dict[str, dict[str, datetime]] = {}
        for _, service, ref, at in rows:
            starts.setdefault(str(service), {})[ref] = at
        told = await asyncio.gather(*(self._past(ref, found[ref], asked) for ref, asked in starts.items()))
        return {
            ids[service, ref]: details
            for service, answers in zip(starts, told, strict=True)
            for ref, details in answers
        }

    async def _past(
        self, service: str, provider: Any, asked: Mapping[str, datetime]
    ) -> list[tuple[str, dict[str, Any]]]:
        known = {ref: play for ref in asked if (play := self._played.get((service, ref))) is not None}
        missing = {ref: at for ref, at in asked.items() if ref not in known}
        if missing:
            try:
                fresh = unwrap(await asyncio.wait_for(provider.played(missing), timeout=PLAYED_WAIT_S))
            except Exception as exc:
                log.info("the past plays' details could not be read: %s", type(exc).__name__)
                fresh = {}
            for ref, play in fresh.items():
                while len(self._played) >= PLAYED_KEPT:
                    self._played.pop(next(iter(self._played)))
                self._played[service, ref] = known[ref] = play
        return await self._placed(provider, known)

    async def _place(self, provider: Any, address: str) -> Place | None:
        now, held = time.monotonic(), self._places.get(address)
        if held is not None and now - held[0] < (PLACE_S if held[1] else NO_PLACE_S):
            return held[1]
        place: Place | None = None
        try:
            place = unwrap(await asyncio.wait_for(provider.place(address), timeout=DETAILS_WAIT_S))
        except Exception as exc:
            log.info("an address could not be placed: %s", type(exc).__name__)
        while len(self._places) >= 500:
            self._places.pop(next(iter(self._places)))
        self._places[address] = (now, place)
        return place

    # --- now ----------------------------------------------------------------------------------------------
    async def now(self, services: Mapping[str, str]) -> list[dict[str, Any]]:
        """The media servers' sessions under way — whose, on what, how far; the latest first."""
        since = utc_now(self.clock) - FRESH
        controls = self.controls()
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(PlaybackSession, MediaObject)
                    .outerjoin(MediaObject, MediaObject.id == PlaybackSession.object_id)
                    .where(
                        PlaybackSession.ended.is_(False),
                        PlaybackSession.state.in_(PLAYING),
                        PlaybackSession.updated_at >= since,
                    )
                    .order_by(PlaybackSession.started_at.desc())
                    .limit(50)
                )
            ).all()
            works = await works_of(session, [item.id for _, item in rows if item is not None])
        streams = await self.details(str(row.service_id) for row, _ in rows)
        out: list[dict[str, Any]] = []
        for row, item in rows:
            work, episode = works.get(item.id, (None, None)) if item is not None else (None, None)
            shown = work or item
            live = row.kind == "live"
            title = shown.title if shown is not None else row.title or row.kind
            subtitle = item.title if work is not None and item is not None else row.subtitle
            duration = None if live else row.duration_s
            kind = "movie" if row.kind == "movie" else "series"
            out.append(
                {
                    "key": row.session_key,
                    "id": str(shown.id) if shown is not None else None,
                    "title": title,
                    "subtitle": subtitle if subtitle != title else None,
                    "episode": episode,
                    "kind": row.kind,
                    "state": row.state,
                    "position_s": None if live else row.position_s,
                    "duration_s": duration,
                    "progress": min(1.0, row.position_s / duration) if duration else None,
                    "channel": row.channel if live else None,
                    "device": row.device,
                    "service": services.get(str(row.service_id)),
                    "started_at": row.started_at.isoformat(),
                    "user_id": _text(row.played_by or row.user_id),
                    "account": row.external_user_id if row.user_id is None else None,
                    "stoppable": str(row.service_id) in controls,
                    "stream": streams.get((str(row.service_id), session_of(row))),
                    "_lookup": (kind, {}, title, None) if shown is None and row.title else None,
                }
            )
        return out

    async def playing(self, key: str) -> PlaybackSession | None:
        async with self.database.session() as session:
            row = await session.get(PlaybackSession, key)
            return row if row is not None and not row.ended else None

    # --- the history --------------------------------------------------------------------------------------
    async def plays(
        self,
        services: Mapping[str, str],
        *,
        period: str,
        kinds: Sequence[str],
        user: UUID | None = None,
        unknown: bool = False,
        text: str | None = None,
        cursor: str | None = None,
        limit: int = 50,
    ) -> dict[str, Any]:
        """The plays, the latest first — each once (the richest source's when two tell it). The first page
        also says how many there are, how long they lasted and of how many titles."""
        win = window(period, utc_now(self.clock))
        where = [Activity.counted.is_(True), Activity.started_at < win.end, Activity.kind.in_(kinds)]
        if win.start is not None:
            where.append(Activity.started_at >= win.start)
        if unknown:
            where.append(Activity.user_id.is_(None))
        elif user is not None:
            where.append(Activity.user_id == user)
        if text and text.strip():
            like = _like(text.strip())
            where.append(
                or_(
                    Activity.title.ilike(like, escape="\\"),
                    Activity.parent_title.ilike(like, escape="\\"),
                    Activity.device.ilike(like, escape="\\"),
                    Activity.platform.ilike(like, escape="\\"),
                )
            )
        after = _after(cursor)
        page = select(Activity).where(*where)
        if after is not None:
            at, last = after
            page = page.where(
                or_(Activity.started_at < at, and_(Activity.started_at == at, Activity.id < last))
            )
        async with self.database.session() as session:
            rows = list(
                (
                    await session.scalars(
                        page.order_by(Activity.started_at.desc(), Activity.id.desc()).limit(limit + 1)
                    )
                ).all()
            )
            totals = None
            if after is None:
                count, seconds, works, members = (
                    await session.execute(
                        select(
                            func.count(),
                            func.coalesce(func.sum(Activity.watched_s), 0.0),
                            func.count(func.distinct(work_key())),
                            func.count(func.distinct(Activity.user_id)),
                        ).where(*where)
                    )
                ).one()
                totals = {
                    "plays": int(count),
                    "seconds": float(seconds),
                    "titles": int(works),
                    "members": int(members),
                }
            shown = rows[:limit]
            labels = await works_of(session, [r.object_id for r in shown if r.object_id])
        return {
            "items": [self._play(row, services, labels) for row in shown],
            "totals": totals,
            "next_cursor": _cursor(shown[-1].started_at, shown[-1].id) if len(rows) > limit else None,
        }

    def _play(
        self,
        row: Activity,
        services: Mapping[str, str],
        labels: Mapping[UUID, tuple[MediaObject, str | None]],
    ) -> dict[str, Any]:
        label = labels.get(row.object_id) if row.object_id else None
        progress = progress_of(row)
        return {
            "id": str(row.id),
            "object_id": _text(row.object_id),
            "work_id": _text(row.work_id),
            "kind": row.kind,
            "title": row.title,
            "parent_title": row.parent_title,
            "episode": label[1] if label else None,
            "year": row.year,
            "user_id": _text(row.user_id),
            "account": row.external_user_id if row.user_id is None else None,
            "started_at": row.started_at.isoformat(),
            "stopped_at": _iso(row.stopped_at),
            "watched_s": float(row.watched_s or 0),
            "duration_s": row.duration_s,
            "progress": None if progress is None else round(min(1.0, max(0.0, progress)), 4),
            "device": row.device,
            "platform": row.platform,
            "stream": row.stream,
            "quality": row.quality,
            "service": services.get(str(row.service_id)),
        }

    async def play(self, play_id: UUID, services: Mapping[str, str]) -> dict[str, Any] | None:
        """One play, and the other plays of the same title (an episode's: of the episode), whoever's."""
        async with self.database.session() as session:
            row = await session.get(Activity, play_id)
            if row is None:
                return None
            same = (
                Activity.object_id == row.object_id
                if row.object_id is not None
                else and_(
                    Activity.kind == row.kind,
                    Activity.title == row.title,
                    Activity.parent_title.is_not_distinct_from(row.parent_title),
                )
            )
            others = list(
                (
                    await session.scalars(
                        select(Activity)
                        .where(same, Activity.id != row.id, Activity.counted.is_(True))
                        .order_by(Activity.started_at.desc())
                        .limit(OTHER_PLAYS)
                    )
                ).all()
            )
            labels = await works_of(session, [r.object_id for r in (row, *others) if r.object_id])
        return {
            **self._play(row, services, labels),
            "others": [self._play(other, services, labels) for other in others],
        }

    async def last_plays(self, services: Mapping[str, str]) -> list[dict[str, Any]]:
        """Each member's latest play, whatever its kind — the latest first."""
        latest = (
            select(Activity.id)
            .where(Activity.counted.is_(True), Activity.user_id.is_not(None))
            .distinct(Activity.user_id)
            .order_by(Activity.user_id, Activity.started_at.desc(), Activity.id.desc())
        )
        async with self.database.session() as session:
            rows = list(
                (
                    await session.scalars(
                        select(Activity).where(Activity.id.in_(latest)).order_by(Activity.started_at.desc())
                    )
                ).all()
            )
            labels = await works_of(session, [r.object_id for r in rows if r.object_id])
        return [self._play(row, services, labels) for row in rows]

    # --- under way ----------------------------------------------------------------------------------------
    async def under_way(self, *, series_only: bool = False) -> list[dict[str, Any]]:
        """What each member is in the middle of: the series they watched an episode of lately (whether it was
        finished or not — the next one is what they are at), the films and books begun and not finished."""
        since = utc_now(self.clock) - timedelta(days=UNDER_WAY_DAYS)
        kinds = ("episode",) if series_only else UNDER_WAY_KINDS
        key = work_key()
        ranked = (
            select(
                Activity.id.label("id"),
                func.row_number()
                .over(partition_by=(Activity.user_id, key), order_by=Activity.started_at.desc())
                .label("rank"),
                func.count().over(partition_by=(Activity.user_id, key)).label("plays"),
            )
            .where(
                Activity.counted.is_(True),
                Activity.user_id.is_not(None),
                Activity.started_at >= since,
                Activity.kind.in_(kinds),
            )
            .subquery()
        )
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(Activity, ranked.c.plays)
                    .join(ranked, ranked.c.id == Activity.id)
                    .where(ranked.c.rank == 1)
                    .order_by(Activity.started_at.desc())
                    .limit(500)
                )
            ).all()
            labels = await works_of(session, [r.object_id for r, _ in rows if r.object_id])
        out: list[dict[str, Any]] = []
        kept: dict[UUID, int] = {}
        for row, plays in rows:
            assert row.user_id is not None
            progress = progress_of(row)
            series = row.kind == "episode"
            if not series and (progress is None or not STARTED <= progress < FINISHED):
                continue  # finished, or barely opened
            if kept.get(row.user_id, 0) >= PER_MEMBER:
                continue
            kept[row.user_id] = kept.get(row.user_id, 0) + 1
            title = (row.parent_title or row.title) if series else row.title
            label = labels.get(row.object_id) if row.object_id else None
            out.append(
                {
                    "id": _text(row.work_id or row.object_id),
                    "user_id": str(row.user_id),
                    "title": title,
                    "kind": "series" if series else row.kind,
                    "subtitle": row.title if series and row.title != title else None,
                    "episode": label[1] if label else None,
                    "progress": progress,
                    "plays": int(plays),
                    "at": row.started_at.isoformat(),
                    "_lookup": (TMDB_KIND.get(row.kind, "movie"), dict(row.ids or {}), title, row.year),
                }
            )
        return out


def _text(value: UUID | None) -> str | None:
    return str(value) if value is not None else None
