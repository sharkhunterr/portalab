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
AT_ONCE = 4
PLACE_WAIT_S = 8
PAGE_WAIT_S = 60
PAST_PAGES = 6  # a run: a long history is read over a few
KEPT_ALONE = timedelta(days=2)  # a live session's origin waits that long for its play to be ingested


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
    async def record(self, service_id: UUID, items: Iterable[SourceActivity]) -> None:
        """The origins of plays just read from a history. What fails here never stops its ingestion."""
        told = [(i.ref[:200], i.network, i.address, i.started_at) for i in items if i.network in NETWORKS]
        if told:
            await self._keep(service_id, self._providers(PLAYED_DETAILS).get(service_id), told)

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
            cursor = state.cursor if state is not None else None
            try:
                for _ in range(PAST_PAGES):
                    page: ActivityPage = unwrap(
                        await asyncio.wait_for(
                            histories[service_id].history(since=None, cursor=cursor), timeout=PAGE_WAIT_S
                        )
                    )
                    await self.record(service_id, page.items)
                    cursor = page.cursor
                    await self._reached(service_id, cursor)
                    if cursor is None:
                        break
            except Exception as exc:
                log.warning("the origin of past plays could not be read: %s", type(exc).__name__)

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
    ) -> None:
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
            await self._place(provider, addresses)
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
        except Exception as exc:
            log.warning("the origin of plays was not stored: %s", type(exc).__name__)

    async def _place(self, provider: Any, addresses: Mapping[str, str]) -> None:
        """Where the spots not known yet are; one that cannot be told is asked again at its next play."""
        if not addresses or provider is None or not hasattr(provider, "place"):
            return
        async with self.database.session() as session:
            known = set(
                await session.scalars(select(AddressPlace.spot).where(AddressPlace.spot.in_(list(addresses))))
            )
        gate = asyncio.Semaphore(AT_ONCE)

        async def ask(spot: str, address: str) -> tuple[str, Place | None]:
            async with gate:
                try:
                    return spot, unwrap(await asyncio.wait_for(provider.place(address), timeout=PLACE_WAIT_S))
                except Exception as exc:
                    log.info("an address could not be placed: %s", type(exc).__name__)
                    return spot, None

        found = await asyncio.gather(*(ask(s, a) for s, a in addresses.items() if s not in known))
        rows = [
            {
                "spot": spot,
                "city": place.city,
                "region": place.region,
                "country": place.country,
                "code": place.code,
                "latitude": place.latitude,
                "longitude": place.longitude,
                "placed_at": utc_now(self.clock),
            }
            for spot, place in found
            if place is not None
        ]
        if rows:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(insert(AddressPlace).values(rows).on_conflict_do_nothing())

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
