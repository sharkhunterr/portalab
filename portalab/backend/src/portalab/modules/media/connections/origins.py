"""Issue 682 — from where each play of the history was watched.

The address a source tells is never stored: only its network, and a keyed fingerprint of it (``spot``) that
tells two addresses apart without saying which they are. Its city is asked while the address is at hand, of
the very service that told it (the rule of issue 679: an address is never sent to someone who does not know
it already) — a city to a tenth of a degree, which is its internet provider's, never a street.

Three ways in: the plays as their history is read (``record``), the live sessions of services without a
history (``live``: Jellyfin), and once, the plays ingested before this existed (``past``)."""

import asyncio
import hashlib
import hmac
import time
from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import delete, exists, select
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.media import ACTIVITY_HISTORY, ActivityPage, SourceActivity, unwrap
from portalab.capabilities.media.playing import (
    PLAYBACK_DETAILS,
    PLAYED_DETAILS,
    Place,
    PlayDetails,
    ip_of,
    is_public,
)
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import (
    Activity,
    ActivityCursor,
    AddressPlace,
    OriginCursor,
    PlaybackSession,
    PlayOrigin,
)
from portalab.modules.media.observability import log

NETWORKS = ("local", "remote", "relay", "portal")
PACE_S = 0.4  # plex.tv refuses an address after another when asked faster
REFUSALS = 8  # in a row: it asks to wait
PLACE_WAIT_S = 8
PAGE_WAIT_S = 60
PAST_PAGES = 6  # a run: a long history is read over a few
PAST_BUDGET_S = 600.0
RECENT = timedelta(days=90)  # read first: what the map shows
KEPT_ALONE = timedelta(days=2)  # a live session's origin waits that long for its play to be ingested


def _columns(place: Place) -> dict[str, Any]:
    return {
        "city": place.city,
        "region": place.region,
        "country": place.country,
        "code": place.code,
        "latitude": place.latitude,
        "longitude": place.longitude,
    }


class Origins:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        key: bytes,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.key = hmac.new(key, b"portalab.media.origins", hashlib.sha256).digest()
        self.clock = clock
        self.pace = PACE_S

    def spot(self, address: str) -> str:
        return hmac.new(self.key, address.encode(), hashlib.sha256).hexdigest()[:32]

    def _providers(self, capability: str) -> dict[UUID, Any]:
        out = {}
        try:
            for registration in self.capabilities.system_providers(capability):
                try:
                    out[UUID(registration.instance_ref)] = registration.provider
                except ValueError:
                    continue
        except Exception:
            return {}
        return out

    # --- ways in ------------------------------------------------------------------------------------------
    async def record(self, service_id: UUID, items: Iterable[SourceActivity]) -> tuple[int, bool]:
        """The origins of plays just read from a history. What fails here never stops its ingestion. Answers
        how many addresses were placed, and whether the service then refused to place more."""
        told = [(i.ref[:200], i.network, i.address, i.started_at) for i in items if i.network in NETWORKS]
        if not told:
            return 0, False
        return await self._keep(service_id, self._providers(PLAYED_DETAILS).get(service_id), told)

    async def live(self) -> None:
        """The sessions under way on the services that keep no history: told while they last, or never."""
        servers = self._providers(PLAYBACK_DETAILS)
        servers = {k: v for k, v in servers.items() if k not in self._providers(ACTIVITY_HISTORY)}
        if not servers:
            return
        async with self.database.session() as session:
            rows = (
                await session.scalars(
                    select(PlaybackSession).where(
                        PlaybackSession.ended.is_(False),
                        PlaybackSession.service_id.in_(list(servers)),
                        ~exists().where(
                            PlayOrigin.service_id == PlaybackSession.service_id,
                            PlayOrigin.ref == PlaybackSession.session_key,
                        ),
                    )
                )
            ).all()
        for service_id in {row.service_id for row in rows}:
            try:
                plays: Mapping[str, PlayDetails] = {
                    play.session_key: play
                    for play in unwrap(
                        await asyncio.wait_for(servers[service_id].details(), timeout=PLACE_WAIT_S)
                    )
                }
            except Exception as exc:
                log.info("the origin of the plays could not be read: %s", type(exc).__name__)
                continue
            told = []
            for row in rows:
                number = row.session_key.removeprefix(f"{service_id}:").split("#", 1)[0]
                play = plays.get(number) if row.service_id == service_id else None
                if play is not None and play.network in NETWORKS:
                    # the play's reference in the history is the end of its key (``ActivityIngestor``)
                    told.append((row.session_key[-200:], play.network, play.address, row.started_at))
            await self._keep(service_id, servers[service_id], told)

    async def past(self) -> None:
        """Once per service: the whole history read again, for the plays ingested before."""
        histories, details = self._providers(ACTIVITY_HISTORY), self._providers(PLAYED_DETAILS)
        for service_id in histories.keys() & details.keys():
            async with self.database.session() as session:
                state = await session.get(OriginCursor, service_id)
                main = await session.get(ActivityCursor, service_id)
            if main is None or main.mode != "incremental" or (state is not None and state.done_at):
                continue  # the history's own first reading records them as it goes
            try:
                await self._read_again(service_id, histories[service_id], state.cursor if state else None)
            except Exception as exc:
                log.warning("the origin of past plays could not be read: %s", type(exc).__name__)

    async def _read_again(self, service_id: UUID, history: Any, cursor: str | None) -> None:
        """The last months, then everything (``recent:<page>``, ``all:<page>``). A page whose addresses could
        not all be placed is read again at the next run, as long as each run places some."""
        phase, _, at = (cursor or "").partition(":")
        if phase not in ("recent", "all"):
            phase, at = "recent", ""
        started = time.monotonic()
        for _ in range(PAST_PAGES):
            since = utc_now(self.clock) - RECENT if phase == "recent" else None
            page: ActivityPage = unwrap(
                await asyncio.wait_for(history.history(since=since, cursor=at or None), timeout=PAGE_WAIT_S)
            )
            placed, refused = await self.record(service_id, page.items)
            if refused and placed:
                return
            if page.cursor is not None:
                at = page.cursor
            elif phase == "recent":
                phase, at = "all", ""
            else:
                await self._reached(service_id, None)
                return
            await self._reached(service_id, f"{phase}:{at}")
            if time.monotonic() - started > PAST_BUDGET_S:
                return

    async def _reached(self, service_id: UUID, cursor: str | None) -> None:
        values = {"cursor": cursor, "done_at": utc_now(self.clock) if cursor is None else None}
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(OriginCursor)
                .values(service_id=service_id, **values)
                .on_conflict_do_update(index_elements=["service_id"], set_=values)
            )

    # --- storing ------------------------------------------------------------------------------------------
    async def _keep(
        self, service_id: UUID, provider: Any, told: Sequence[tuple[str, str | None, str | None, datetime]]
    ) -> tuple[int, bool]:
        done = (0, False)
        try:
            addresses: dict[str, str] = {}
            values: dict[str, dict[str, Any]] = {}
            for ref, network, raw, at in told:
                address = ip_of(raw)
                spot = None
                if address is not None and network in ("remote", "relay") and is_public(address):
                    spot = self.spot(address)
                    addresses[spot] = address
                values[ref] = {
                    "service_id": service_id,
                    "ref": ref,
                    "network": network,
                    "spot": spot,
                    "at": at,
                }
            async with self.database.unit_of_work() as uow:
                rows = list(values.values())
                for start in range(0, len(rows), 500):
                    statement = insert(PlayOrigin).values(rows[start : start + 500])
                    await uow.session.execute(
                        statement.on_conflict_do_update(
                            index_elements=["service_id", "ref"],
                            set_={"network": statement.excluded.network, "spot": statement.excluded.spot},
                        )
                    )
            done = await self._place(provider, addresses)
        except Exception as exc:
            log.warning("the origin of plays was not stored: %s", type(exc).__name__)
        return done

    async def _place(self, provider: Any, addresses: Mapping[str, str]) -> tuple[int, bool]:
        """Where the spots not known yet are, asked one by one and stored as they come; one that cannot be
        told is asked again at its next play."""
        if not addresses or provider is None or not hasattr(provider, "place"):
            return 0, False
        async with self.database.session() as session:
            known = set(
                await session.scalars(select(AddressPlace.spot).where(AddressPlace.spot.in_(list(addresses))))
            )
        placed = refusals = 0
        for spot, address in addresses.items():
            if spot in known:
                continue
            try:
                place: Place | None = unwrap(
                    await asyncio.wait_for(provider.place(address), timeout=PLACE_WAIT_S)
                )
            except Exception as exc:
                log.info("an address could not be placed: %s", type(exc).__name__)
                place = None
            if place is None:
                refusals += 1
                if refusals >= REFUSALS:
                    break
            else:
                refusals = 0
                placed += 1
                async with self.database.unit_of_work() as uow:
                    await uow.session.execute(
                        insert(AddressPlace)
                        .values(spot=spot, **_columns(place), placed_at=utc_now(self.clock))
                        .on_conflict_do_nothing()
                    )
            await asyncio.sleep(self.pace)
        return placed, refusals >= REFUSALS

    async def sweep(self) -> None:
        """The origins whose play is gone (an account erased, a history started over), then the places nobody
        watches from any more."""
        before = utc_now(self.clock) - KEPT_ALONE
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                delete(PlayOrigin).where(
                    PlayOrigin.at < before,
                    ~exists().where(
                        Activity.service_id == PlayOrigin.service_id, Activity.ref == PlayOrigin.ref
                    ),
                )
            )
            await uow.session.execute(
                delete(AddressPlace).where(~exists().where(PlayOrigin.spot == AddressPlace.spot))
            )
