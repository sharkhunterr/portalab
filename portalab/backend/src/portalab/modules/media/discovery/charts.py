"""Issue 549: « Discover »'s lists — what is trending this week, popular of all times, timeless, and the
season's theme (Christmas films at Christmas…) — for films, series, books, audiobooks and games.

The lists are the databases' (``media.charts``: TMDB, Hardcover, IGDB), kept six hours per database, kind,
list and language. Each is crossed with the library — one of a work's ids, a book also by its title (or its
original title) by one of its authors: what one can watch, read or play now comes first, in the list's
order; then the others, leading to their sheet to ask for them. An audiobook is ranked as its book, and
only the library's audiobooks are told (the others are the books' to ask for)."""

import asyncio
import random
import time
from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import func, select, tuple_

from portalab.capabilities.media import CHART_NAMES, CHARTS, SEASONS, ChartEntry, streaming_theme, unwrap
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.modules.media.library_match import made_by
from portalab.modules.media.matching import fold
from portalab.modules.media.models import ExternalId, MediaObject
from portalab.modules.media.observability import log

KINDS = ("movie", "series", "book", "audiobook", "game")
KEPT = 6 * 3600.0
RETRY = 600.0  # a list a database could not tell is asked again after ten minutes
TIMEOUT = 20.0
SIZE = 24  # a list's titles at most, as a rail
FULL = 60  # a list's titles at most, seen whole (« See all »)
PER_DATABASE = 3  # lists asked of one database at once
BOOKS = ("book", "audiobook")
# the seasons, from the first to the last day (month, day) — Christmas from late November
CALENDAR: tuple[tuple[str, tuple[int, int], tuple[int, int]], ...] = (
    ("valentine", (2, 1), (2, 14)),
    ("summer", (7, 1), (8, 31)),
    ("halloween", (10, 1), (10, 31)),
    ("christmas", (11, 20), (12, 31)),
)


def season(today: date) -> str | None:
    """The season's theme on that day, if any."""
    day = (today.month, today.day)
    return next((key for key, first, last in CALENDAR if first <= day <= last), None)


def vary(placed: Sequence["Placed"], seed: str, seen: Collection[UUID], size: int) -> list["Placed"]:
    """Issue 629: a rail drawn from the whole list, a little shuffled (its first titles still likelier first)
    — the library's titles first as ever, then the others, what the member has seen last; ``seed``: the
    same order within a visit, another a few hours later."""
    rng = random.Random(seed)  # noqa: S311 — an order, not a secret
    spread = max(4.0, len(placed) / 2)
    ranked = [p for _, p in sorted(enumerate(placed), key=lambda p: p[0] + rng.uniform(0, spread))]
    held = [p for p in ranked if p.object_id is not None and p.object_id not in seen]
    again = [p for p in ranked if p.object_id is not None and p.object_id in seen]
    return [*held, *(p for p in ranked if p.object_id is None), *again][:size]


@dataclass(frozen=True, slots=True)
class Placed:
    """A list's work and where the library has it (``object_id``), ``source`` the database's service."""

    entry: ChartEntry
    source: str
    object_id: UUID | None = None
    available: bool = False


class Charts:
    def __init__(self, database: Database, capabilities: CapabilityRegistry) -> None:
        self.database = database
        self.capabilities = capabilities
        self._kept: dict[tuple[str, str, str, str, str], tuple[float, list[ChartEntry]]] = {}
        self._locks: dict[tuple[str, str, str, str, str], asyncio.Lock] = {}
        self._calls: dict[str, asyncio.Semaphore] = {}

    def providers(self, kind: str) -> list[tuple[str, Any]]:
        """The databases ranking that kind of works (an audiobook: as its book)."""
        ranked = "book" if kind == "audiobook" else kind
        try:
            registrations = self.capabilities.system_providers(CHARTS)
        except Exception:
            return []
        out = []
        for registration in registrations:
            try:
                kinds = registration.provider.kinds()
            except Exception:
                log.info("a chart database could not tell its kinds")
                kinds = ()
            if ranked in kinds:
                out.append((str(registration.instance_ref), registration.provider))
        return out

    def configured(self) -> list[str]:
        return [kind for kind in KINDS if self.providers(kind)]

    async def _entries(
        self, source: str, provider: Any, kind: str, name: str, language: str, theme: str | None
    ) -> list[ChartEntry]:
        key = (source, kind, name, theme or "", language)
        kept = self._kept.get(key)
        if kept is not None and time.monotonic() < kept[0]:
            return kept[1]
        # a list asked once at a time (the others wait for it), a few lists at once per database (IGDB answers
        # four requests a second)
        async with self._locks.setdefault(key, asyncio.Lock()):
            kept = self._kept.get(key)
            if kept is not None and time.monotonic() < kept[0]:
                return kept[1]
            try:
                async with self._calls.setdefault(source, asyncio.Semaphore(PER_DATABASE)):
                    call = provider.chart(kind, name, language, theme)
                    found = unwrap(await asyncio.wait_for(call, TIMEOUT))
                entries = [e for e in found or [] if isinstance(e, ChartEntry) and e.kind == kind]
                until = time.monotonic() + (KEPT if entries else RETRY)
            except Exception as exc:
                log.info("a chart could not be told", extra={"reason": type(exc).__name__, "chart": name})
                entries, until = [], time.monotonic() + RETRY
            if len(self._kept) > 500:
                self._kept.clear()
                self._locks = {key: self._locks[key]}
            self._kept[key] = (until, entries)
        return entries

    async def chart(
        self,
        name: str,
        kind: str,
        language: str,
        theme: str | None = None,
        hidden: frozenset[UUID] = frozenset(),
        library_only: bool = False,
        size: int = SIZE,
    ) -> list[Placed]:
        """One list of one kind, the library's titles first (``hidden`` left out — a profile's age rating);
        ``library_only``: none of the others (a profile with restrictions)."""
        if (
            name not in CHART_NAMES
            or kind not in KINDS
            or (name == "theme" and theme not in SEASONS)
            or (name == "provider" and streaming_theme(theme) is None)
        ):
            return []
        ranked = "book" if kind == "audiobook" else kind
        placed: list[Placed] = []
        seen: set[tuple[str, str]] = set()
        for source, provider in self.providers(kind):
            for entry in await self._entries(source, provider, ranked, name, language, theme):
                ids = tuple(sorted(entry.ids.items()))
                if ids and not any(pair in seen for pair in ids):
                    seen.update(ids)
                    placed.append(Placed(entry, source))
        held = await self._held([p.entry for p in placed], kind)
        mine = [
            Placed(p.entry, p.source, *held[i])
            for i, p in enumerate(placed)
            if i in held and held[i][0] not in hidden
        ]
        if library_only or kind == "audiobook":
            return mine[:size]
        others = [p for i, p in enumerate(placed) if i not in held]
        return (mine + others)[:size]

    async def _held(self, entries: Sequence[ChartEntry], kind: str) -> dict[int, tuple[UUID, bool]]:
        """Where the library has each work (by its index): one of its ids, else — a book — its title or
        original title by one of its authors; the one there to be read first."""
        out: dict[int, tuple[UUID, bool]] = {}
        pairs = {(scheme[:32], value[:200]) for e in entries for scheme, value in e.ids.items() if value}
        if not pairs:
            return out
        async with self.database.session() as session:
            by_id: dict[tuple[str, str], tuple[UUID, bool]] = {}
            rows = await session.execute(
                select(ExternalId.scheme, ExternalId.value, MediaObject.id, MediaObject.available)
                .join(MediaObject, MediaObject.id == ExternalId.object_id)
                .where(
                    tuple_(ExternalId.scheme, ExternalId.value).in_(sorted(pairs)),
                    MediaObject.kind == kind,
                    MediaObject.status == "active",
                )
            )
            for scheme, value, object_id, available in rows:
                current = by_id.get((scheme, value))
                if current is None or (available and not current[1]):
                    by_id[(scheme, value)] = (object_id, bool(available))
            for index, entry in enumerate(entries):
                found = [by_id[p] for p in entry.ids.items() if p in by_id]
                if found:
                    out[index] = max(found, key=lambda f: f[1])
            if kind not in BOOKS:
                return out
            wanted = {
                fold(title): index
                for index, entry in reversed(list(enumerate(entries)))
                if index not in out
                for title in (entry.title, *entry.titles)
                if fold(title)
            }
            if not wanted:
                return out
            candidates = (
                await session.execute(
                    select(MediaObject).where(
                        func.media.search_fold(MediaObject.title).in_(list(wanted)),
                        MediaObject.kind == kind,
                        MediaObject.status == "active",
                    )
                )
            ).scalars()
            for row in sorted(candidates, key=lambda r: (not r.available, str(r.id))):
                at = wanted.get(fold(row.title))
                if at is not None and at not in out and made_by(entries[at].creators, row):
                    out[at] = (row.id, bool(row.available))
        return out
