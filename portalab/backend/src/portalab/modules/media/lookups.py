"""Issues 624, 625: what the metadata services tell — a saga's films (TMDB), a book series' volumes and a
book's sheet (Hardcover), a game franchise's games and a game's sheet (IGDB), a person (TMDB, Seerr, the
media servers, Grimmory…), a title's videos and extra pictures — kept as the administrator chose
(``media.metadataCache.*``). The library's own films and series are not
kept here: their sheets (cast, overview, genres, keywords…) are stored with them and refreshed monthly by
the enrichment (``insights/enrich.py``); a title outside the library is (``title``):

- ``off``: every page asks the services;
- ``short``: kept in memory, lost when the portal restarts;
- ``long`` (the default): kept in the database too, so a restart loses nothing; answers nobody opened for
  ``keepDays`` are dropped by a daily sweep;
- ``complete``: as ``long``, and the library's sagas, series and franchises are asked ahead and refreshed on
  schedule by the worker (``media.lookups_refresh``), so even a first visit waits for no service.

A kept answer is served at once; once older than ``refreshHours`` (0: at every visit) it is asked again
behind the page, which the next visit shows. An answer that could not be had (``None``) is asked again
after ``SHORT_S``; a lookup that failed is not kept, and a failed refresh leaves the kept answer as it was.
Only the services' answers are kept, never what the library holds of them, nor anything of a member."""

import asyncio
import hashlib
import json
import logging
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from functools import partial
from typing import Any, Literal

from pydantic import TypeAdapter
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.media import (
    BOOK_SERIES,
    EXTRAS,
    GAME_DATABASE,
    METADATA,
    PEOPLE,
    BookDetails,
    BookSeries,
    GameDetails,
    GameFranchise,
    MediaExtras,
    MetadataRecord,
    OwnedBook,
    PersonCredit,
    PersonRecord,
    not_found,
    unwrap,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import Lookup

log = logging.getLogger(__name__)

Mode = Literal["off", "short", "long", "complete"]
MODES: tuple[Mode, ...] = ("off", "short", "long", "complete")

SHORT_S = 10 * 60  # an answer that could not be had, or a failed refresh: asked again after
TOUCH = timedelta(days=1)  # ``seen_at`` moves at most once a day (no write on every visit)
MEMORY = 1000  # answers kept in memory (the database's hot part)
BATCH = 50  # answers the worker asks at most per run (the services' budgets)


class LookupFailed(Exception):
    """A lookup that failed a moment ago, not asked again yet (``SHORT_S``)."""


@dataclass(frozen=True, slots=True)
class Policy:
    mode: Mode = "long"
    refresh_hours: int = 24
    keep_days: int = 30

    @property
    def stored(self) -> bool:
        return self.mode in ("long", "complete")


@dataclass(frozen=True, slots=True)
class Kind:
    """One kind of lookup: the capability whose provider answers, its method, the shapes of its arguments
    and of its answer (kept as JSON), and whether ``None`` is an answer (a person the service does not
    know) or the lack of one (a saga it could not tell)."""

    capability: str
    method: str
    args: TypeAdapter[Any]
    answer: TypeAdapter[Any]
    none_is_answer: bool = False
    timeout: float | None = None


KINDS: dict[str, Kind] = {
    "saga": Kind(METADATA, "saga", TypeAdapter(tuple[str, str]), TypeAdapter(Sequence[PersonCredit] | None)),
    "series": Kind(BOOK_SERIES, "series", TypeAdapter(tuple[str, list[str]]), TypeAdapter(BookSeries | None)),
    "identify": Kind(
        BOOK_SERIES,
        "identify",
        TypeAdapter(tuple[list[OwnedBook]]),
        TypeAdapter(Mapping[str, Sequence[PersonCredit]] | None),
    ),
    "book": Kind(BOOK_SERIES, "book", TypeAdapter(tuple[str]), TypeAdapter(BookDetails | None)),
    "franchise": Kind(
        GAME_DATABASE, "franchise", TypeAdapter(tuple[str, list[str]]), TypeAdapter(GameFranchise | None)
    ),
    "game": Kind(GAME_DATABASE, "game", TypeAdapter(tuple[str]), TypeAdapter(GameDetails | None)),
    # a film's or a series' sheet the library may not have (a request, an upcoming release): issue 625
    "title": Kind(
        METADATA,
        "lookup",
        TypeAdapter(tuple[str, dict[str, str], str, int | None, str]),
        TypeAdapter(MetadataRecord | None),
        none_is_answer=True,
        timeout=20,
    ),
    "person": Kind(
        PEOPLE,
        "person",
        TypeAdapter(tuple[str, dict[str, str], str]),
        TypeAdapter(PersonRecord | None),
        none_is_answer=True,
        timeout=15,
    ),
    "extras": Kind(
        EXTRAS,
        "extras",
        TypeAdapter(tuple[str, dict[str, str], str | None, str]),
        TypeAdapter(MediaExtras | None),
        none_is_answer=True,
        timeout=10,
    ),
}


@dataclass(frozen=True, slots=True)
class _Entry:
    answer: Any
    told: bool  # an answer, not the lack of one
    asked_at: datetime
    seen_at: datetime
    due: datetime  # when it is asked again (behind a visit, or by the worker)


@dataclass(frozen=True, slots=True)
class Stats:
    mode: Mode
    stored: int
    bytes: int
    memory: int
    oldest: datetime | None
    kinds: dict[str, int]


class Lookups:
    def __init__(
        self,
        capabilities: CapabilityRegistry,
        database: Database | None,
        policy: Callable[[], Policy] = Policy,
        clock: Clock | None = None,
    ) -> None:
        self.capabilities = capabilities
        self.database = database
        self.policy = policy
        self.clock = clock
        self.calls = 0  # how many times a service was asked (the worker's budget counts them)
        self._memory: dict[str, _Entry] = {}
        self._failed: dict[str, datetime] = {}  # lookups that failed with nothing kept: until when not asked
        self._refreshing: dict[str, asyncio.Task[None]] = {}
        self._mode: Mode | None = None

    # --- asking ------------------------------------------------------------------------------------------
    async def ask(self, kind: str, service: str, *args: Any) -> Any:
        """``kind``'s answer from the service ``service`` (its instance), kept as the policy says. A service
        saying it does not know: ``None``; one that could not answer: its exception, nothing kept."""
        policy = self._policy()
        if policy.mode == "off":
            return await self._call(kind, service, args)
        key, plain = _key(kind, service, args)
        now = utc_now(self.clock)
        entry = self._memory.get(key)
        if entry is None and policy.stored:
            entry = await self._load(key, kind, policy)
        if entry is None:
            failed = self._failed.get(key)
            if failed is not None and now < failed:  # a service that just failed is not waited on again
                raise LookupFailed(f"{kind} lookup on {service} failed a moment ago")
            try:
                answer = await self._call(kind, service, args)
            except Exception:
                if len(self._failed) >= MEMORY:
                    self._failed.clear()
                self._failed[key] = now + timedelta(seconds=SHORT_S)
                raise
            self._failed.pop(key, None)
            await self._keep(key, kind, service, plain, answer, policy)
            return answer
        if policy.stored and now - entry.seen_at > TOUCH:
            entry = replace(entry, seen_at=now)
            await self._touch(key, now)
        self._remember(key, entry)
        if now >= entry.due and key not in self._refreshing:
            task = asyncio.create_task(self._refresh(key, kind, service, args, plain))
            self._refreshing[key] = task
            task.add_done_callback(partial(self._refreshed, key))
        return entry.answer

    async def _call(self, kind: str, service: str, args: Sequence[Any]) -> Any:
        spec = KINDS[kind]
        provider = next(
            (
                r.provider
                for r in self.capabilities.system_providers(spec.capability)
                if str(r.instance_ref) == service
            ),
            None,
        )
        method = getattr(provider, spec.method, None) if provider is not None else None
        if method is None:
            raise LookupError(f"no {kind} lookup on {service}")
        self.calls += 1
        try:
            asked = method(*args)
            told = await (asyncio.wait_for(asked, timeout=spec.timeout) if spec.timeout else asked)
            return unwrap(told)
        except Exception as exc:
            if not_found(exc):
                return None
            raise

    async def _refresh(self, key: str, kind: str, service: str, args: Sequence[Any], plain: Any) -> None:
        policy = self._policy()
        now = utc_now(self.clock)
        if policy.stored:  # the worker (or another visit) may have asked it already
            stored = await self._load(key, kind, policy)
            if stored is not None and stored.due > now:
                return
        try:
            answer = await self._call(kind, service, args)
        except Exception as exc:  # the kept answer stays; asked again a little later
            log.info("%s lookup refresh failed: %s: %s", kind, type(exc).__name__, exc)
            self._later(key, now)
            return
        kept = self._memory.get(key)
        if not _told(kind, answer) and kept is not None and kept.told:
            self._later(key, now)  # a service that cannot tell now does not erase what it told before
            return
        await self._keep(key, kind, service, plain, answer, policy)

    def _refreshed(self, key: str, _: object) -> None:
        self._refreshing.pop(key, None)

    def _later(self, key: str, now: datetime) -> None:
        kept = self._memory.get(key)
        if kept is not None:
            self._memory[key] = replace(kept, due=now + timedelta(seconds=SHORT_S))

    # --- keeping -----------------------------------------------------------------------------------------
    async def _keep(self, key: str, kind: str, service: str, plain: Any, answer: Any, policy: Policy) -> None:
        now = utc_now(self.clock)
        told = _told(kind, answer)
        self._remember(key, _Entry(answer, told, now, now, now + _fresh(policy, told)))
        if not policy.stored or self.database is None:
            return
        try:
            data = KINDS[kind].answer.dump_python(answer, mode="json", warnings="error")
        except Exception as exc:  # an answer of an unexpected shape: kept in memory only
            log.info("%s answer not stored: %s", kind, type(exc).__name__)
            return
        values = {"answer": data, "told": told, "asked_at": now, "seen_at": now}
        try:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    insert(Lookup)
                    .values(key=key, kind=kind, service=service[:64], args=plain, **values)
                    .on_conflict_do_update(index_elements=["key"], set_=values)
                )
        except Exception as exc:  # the database not reachable: kept in memory, the page served all the same
            log.warning("%s answer not stored: %s", kind, type(exc).__name__)

    async def _load(self, key: str, kind: str, policy: Policy) -> _Entry | None:
        if self.database is None:
            return None
        try:
            async with self.database.session() as session:
                row = await session.get(Lookup, key)
        except Exception as exc:  # the database not reachable: asked of the service
            log.warning("kept %s answer not read: %s", kind, type(exc).__name__)
            return None
        if row is None:
            return None
        try:
            answer = KINDS[kind].answer.validate_python(row.answer)
        except Exception:  # kept by an older version, in another shape: asked again
            return None
        entry = _Entry(answer, row.told, row.asked_at, row.seen_at, row.asked_at + _fresh(policy, row.told))
        self._remember(key, entry)
        return entry

    async def _touch(self, key: str, now: datetime) -> None:
        if self.database is None:
            return
        try:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(update(Lookup).where(Lookup.key == key).values(seen_at=now))
        except Exception as exc:  # moved at the next visit
            log.warning("kept answer not touched: %s", type(exc).__name__)

    def _remember(self, key: str, entry: _Entry) -> None:
        if key not in self._memory and len(self._memory) >= MEMORY:
            self._memory.clear()
        self._memory[key] = entry

    def _policy(self) -> Policy:
        policy = self.policy()
        if policy.mode != self._mode:  # the administrator chose another way: the memory starts afresh
            self._memory.clear()
            self._failed.clear()
            self._mode = policy.mode
        return policy

    # --- the worker's -----------------------------------------------------------------------------------
    async def refresh_due(self) -> int:
        """``complete``: the stored answers due again, the oldest first (``BATCH`` at most) — with
        ``refreshHours`` 0, only the ones that could not be had (the others are asked again at each visit).
        Answers how many were asked."""
        policy = self._policy()
        if policy.mode != "complete" or self.database is None:
            return 0
        now = utc_now(self.clock)
        missing = Lookup.told.is_(False) & (Lookup.asked_at < now - timedelta(seconds=SHORT_S))
        aged = Lookup.asked_at < now - timedelta(hours=policy.refresh_hours)
        async with self.database.session() as session:
            rows = list(
                (
                    await session.execute(
                        select(Lookup.key, Lookup.kind, Lookup.service, Lookup.args)
                        .where(or_(missing, aged) if policy.refresh_hours else missing)
                        .order_by(Lookup.asked_at)
                        .limit(BATCH)
                    )
                ).all()
            )
        asked = 0
        for key, kind, service, plain in rows:
            spec = KINDS.get(kind)
            if spec is None:
                continue
            try:
                answer = await self._call(kind, service, spec.args.validate_python(plain))
            except Exception as exc:  # tried again at the next run
                log.info("%s lookup refresh failed: %s", kind, type(exc).__name__)
                continue
            asked += 1
            await self._keep(key, kind, service, plain, answer, policy)
        return asked

    async def sweep(self) -> int:
        """Daily: in ``long`` and ``complete``, the answers nobody opened for ``keepDays`` go; ``off`` and
        ``short`` keep none in the database. Answers how many went."""
        if self.database is None:
            return 0
        policy = self._policy()
        statement = delete(Lookup)
        if policy.stored:
            statement = statement.where(
                Lookup.seen_at < utc_now(self.clock) - timedelta(days=policy.keep_days)
            )
        async with self.database.unit_of_work() as uow:
            result = await uow.session.execute(statement)
        return int(getattr(result, "rowcount", 0) or 0)

    async def clear(self) -> None:
        """The administrator empties the cache: every answer is asked again."""
        self._memory.clear()
        self._failed.clear()
        if self.database is not None:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(delete(Lookup))

    async def stats(self) -> Stats:
        policy = self._policy()
        stored, size, oldest, kinds = 0, 0, None, {}
        if self.database is not None:
            async with self.database.session() as session:
                size_of = func.pg_column_size(Lookup.answer) + func.pg_column_size(Lookup.args)
                stored, size, oldest = (
                    await session.execute(
                        select(func.count(), func.coalesce(func.sum(size_of), 0), func.min(Lookup.asked_at))
                    )
                ).one()
                kinds = {
                    str(kind): int(count)
                    for kind, count in await session.execute(
                        select(Lookup.kind, func.count()).group_by(Lookup.kind)
                    )
                }
        return Stats(policy.mode, int(stored), int(size), len(self._memory), oldest, kinds)


def _key(kind: str, service: str, args: Sequence[Any]) -> tuple[str, Any]:
    """The lookup's key (a digest of its kind, service and arguments) and its arguments as JSON."""
    plain = KINDS[kind].args.dump_python(tuple(args), mode="json")
    text = json.dumps([kind, service, plain], sort_keys=True, ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(text.encode()).hexdigest(), plain


def _told(kind: str, answer: Any) -> bool:
    return answer is not None or KINDS[kind].none_is_answer


def _fresh(policy: Policy, told: bool) -> timedelta:
    return timedelta(hours=policy.refresh_hours) if told else timedelta(seconds=SHORT_S)
