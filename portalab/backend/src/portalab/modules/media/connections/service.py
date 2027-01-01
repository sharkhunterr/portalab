"""Issue 682 — what is told of the connections: a member's own devices and places, an administrator's map of
them all, and « À surveiller »: what
Tracearr's rules caught, and the devices a member said are not theirs. The portal watches over nobody by
itself: without Tracearr there is nothing to look at, and no device to recognise."""

import asyncio
import hashlib
import logging
import time
from collections import Counter, defaultdict
from collections.abc import Iterable, Mapping, Sequence
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import Select, and_, func, or_, select
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.media import PORTAL_PLAYER, unwrap
from portalab.capabilities.media.watch import WATCH_ALERTS, AccountTrust, WatchAlert
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.insights.stats import Whose, of_whom, window
from portalab.modules.media.models import (
    Activity,
    AddressPlace,
    DeviceVerdict,
    PlayOrigin,
    UserLink,
    WatchSettled,
)

WATCHED = ("movie", "episode", "live", "track", "other")  # what plays on a device of the member's
DEVICES = 30
DEVICES_DAYS = 365
NEW_DAYS = 30  # a device first seen within them is asked about, once…
SETTLED_IN = timedelta(days=7)  # … unless it came with the account's first plays
ALERT_DAYS = 30
GROUP = "group:"
QUIET = timedelta(days=7)  # a rule found harmless for someone comes back if it goes on
KEPT_S, TRUST_KEPT_S = 120.0, 600.0
WAIT_S = 10.0

# the portal's own player relays the stream: the address its server tells is the portal's, and whoever plays
# there signed in — no place, and no device to recognise
IN_PORTAL = or_(
    func.coalesce(Activity.platform == PORTAL_PLAYER, False),
    func.coalesce(Activity.device == PORTAL_PLAYER, False),
    func.coalesce(PlayOrigin.network == "portal", False),
)

log = logging.getLogger(__name__)


def device_key(device: str | None, platform: str | None) -> str:
    return hashlib.sha256(f"{device or ''}\0{platform or ''}".encode()).hexdigest()[:24]


def group_key(alert: WatchAlert) -> str:
    """One rule, one account of one server."""
    who = alert.external_user_id or alert.username or ""
    name = f"{alert.rule}\0{alert.server or ''}\0{who}"
    return GROUP + hashlib.sha256(name.encode()).hexdigest()[:24]


def _facts(alert: WatchAlert) -> list[dict[str, Any]]:
    return [{"field": f.field, "actual": f.actual, "threshold": f.threshold} for f in alert.facts]


def _iso(value: datetime | None) -> str | None:
    return value.isoformat() if value else None


class Connections:
    def __init__(
        self, database: Database, capabilities: CapabilityRegistry, *, clock: Clock | None = None
    ) -> None:
        self.database = database
        self.capabilities = capabilities
        self.clock = clock
        # in memory only: it is Tracearr's to keep
        self._alerts: dict[str, tuple[float, list[WatchAlert]]] = {}
        self._trust: dict[str, tuple[float, list[AccountTrust]]] = {}

    # --- the plays and where they were watched ------------------------------------------------------------
    @staticmethod
    def _plays(whose: Whose, *columns: Any) -> Select[Any]:
        query = (
            select(*columns)
            .select_from(Activity)
            .outerjoin(
                PlayOrigin,
                and_(PlayOrigin.service_id == Activity.service_id, PlayOrigin.ref == Activity.ref),
            )
            .outerjoin(AddressPlace, AddressPlace.spot == PlayOrigin.spot)
            .where(
                Activity.counted.is_(True),
                Activity.kind.in_(WATCHED),
                Activity.ref.not_like("portal:%"),  # the portal's own player is no device
            )
        )
        return query if whose is None else query.where(of_whom(Activity.user_id, whose))

    async def places(self, *, period: str, whose: Whose = None, by_member: bool = False) -> dict[str, Any]:
        """Each city watched from, the most used first; the plays at home (the server's own network), and
        those whose place nobody knows."""
        win = window(period, utc_now(self.clock))
        spot = (
            AddressPlace.city,
            AddressPlace.region,
            AddressPlace.country,
            AddressPlace.code,
            AddressPlace.latitude,
            AddressPlace.longitude,
        )
        query = self._plays(
            whose,
            Activity.user_id,
            IN_PORTAL,
            PlayOrigin.network,
            *spot,
            func.count(),
            func.coalesce(func.sum(Activity.watched_s), 0.0),
            func.max(Activity.started_at),
        ).where(Activity.started_at < win.end)
        if win.start is not None:
            query = query.where(Activity.started_at >= win.start)
        async with self.database.session() as session:
            rows = (
                await session.execute(query.group_by(Activity.user_id, IN_PORTAL, PlayOrigin.network, *spot))
            ).all()
        home = unknown = portal = 0
        found: dict[tuple[Any, ...], dict[str, Any]] = {}
        for (
            user,
            inside,
            network,
            city,
            region,
            country,
            code,
            latitude,
            longitude,
            plays,
            seconds,
            last,
        ) in rows:
            if inside:
                portal += plays
                continue
            if network == "local":
                home += plays
                continue
            if city is None and country is None:
                unknown += plays
                continue
            key = (city, country, latitude, longitude)
            place = found.setdefault(
                key,
                {
                    "city": city,
                    "region": region,
                    "country": country,
                    "code": code,
                    "latitude": latitude,
                    "longitude": longitude,
                    "plays": 0,
                    "seconds": 0.0,
                    "last_at": last,
                    "_members": defaultdict(int),
                },
            )
            place["plays"] += plays
            place["seconds"] += float(seconds)
            place["last_at"] = max(place["last_at"], last)
            place["_members"][str(user) if user else None] += plays
        places = sorted(found.values(), key=lambda p: (-p["plays"], p["city"] or ""))
        for place in places:
            members = place.pop("_members")
            place["last_at"] = _iso(place["last_at"])
            if by_member:
                place["members"] = [
                    {"user_id": user, "plays": plays}
                    for user, plays in sorted(members.items(), key=lambda m: -m[1])
                ]
        return {
            "places": places,
            "home": home,
            "unknown": unknown,
            "portal": portal,
            "countries": len({p["code"] or p["country"] for p in places}),
        }

    async def devices(self, whose: Whose) -> list[dict[str, Any]]:
        """What played with the member's accounts within a year, the latest first — and which to ask about."""
        now = utc_now(self.clock)
        watched = bool(self._tools())
        of_device = (Activity.device, Activity.platform)
        named = and_(or_(Activity.device.is_not(None), Activity.platform.is_not(None)), ~IN_PORTAL)
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    self._plays(
                        whose,
                        *of_device,
                        func.count(),
                        func.min(Activity.started_at),
                        func.max(Activity.started_at),
                        func.count().filter(Activity.stream == "transcode"),
                        func.count().filter(Activity.stream.is_not(None)),
                    )
                    .where(named)
                    .group_by(*of_device)
                    .having(func.max(Activity.started_at) >= now - timedelta(days=DEVICES_DAYS))
                    .order_by(func.max(Activity.started_at).desc())
                    .limit(DEVICES)
                )
            ).all()
            if not rows:
                return []
            began = await session.scalar(self._plays(whose, func.min(Activity.started_at)))
            last = {
                (device, platform): (network, city, country, title)
                for device, platform, network, city, country, title in (
                    await session.execute(
                        self._plays(
                            whose,
                            *of_device,
                            PlayOrigin.network,
                            AddressPlace.city,
                            AddressPlace.country,
                            func.coalesce(Activity.parent_title, Activity.title),
                        )
                        .where(named)
                        .distinct(*of_device)
                        .order_by(*of_device, Activity.started_at.desc())
                    )
                ).all()
            }
            verdicts = await self._verdicts(session, whose)
        out = []
        for device, platform, plays, first, latest, converted, told in rows:
            key = device_key(device, platform)
            network, city, country, title = last.get((device, platform), (None, None, None, None))
            verdict = verdicts.get(key)
            out.append(
                {
                    "key": key,
                    "name": device or platform,
                    "platform": platform if device else None,
                    "plays": plays,
                    "first_at": _iso(first),
                    "last_at": _iso(latest),
                    "home": network == "local",
                    "city": city,
                    "country": country,
                    "title": title,
                    "converted": round(converted / told, 3) if told else None,
                    "verdict": verdict if watched else None,
                    "watched": watched,
                    "ask": watched
                    and verdict is None
                    and first >= now - timedelta(days=NEW_DAYS)
                    and began is not None
                    and first - began > SETTLED_IN,
                }
            )
        return out

    @staticmethod
    async def _verdicts(session: Any, whose: Whose) -> dict[str, str]:
        query = select(DeviceVerdict.device, DeviceVerdict.verdict).order_by(DeviceVerdict.at)
        if whose is not None:
            query = query.where(of_whom(DeviceVerdict.user_id, whose))
        return {device: verdict for device, verdict in (await session.execute(query)).all()}

    async def answer(self, user: UUID, device: str, verdict: str) -> None:
        """« It was me », or not. Saying again that it was not me brings a settled alert back."""
        values = {"verdict": verdict, "at": utc_now(self.clock)}
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(DeviceVerdict)
                .values(user_id=user, device=device, **values)
                .on_conflict_do_update(index_elements=["user_id", "device"], set_=values)
            )
            settled = await uow.session.get(WatchSettled, f"device:{user}:{device}")
            if settled is not None and verdict == "not_mine":
                await uow.session.delete(settled)

    # --- Tracearr -----------------------------------------------------------------------------------------
    def _tools(self) -> dict[str, Any]:
        try:
            return {p.instance_ref: p.provider for p in self.capabilities.system_providers(WATCH_ALERTS)}
        except Exception:
            return {}

    async def _told(self, ref: str, provider: Any) -> list[WatchAlert] | None:
        """A tool's alerts, read again every two minutes; ``None`` when it does not answer."""
        held = self._alerts.get(ref)
        if held is not None and time.monotonic() - held[0] < KEPT_S:
            return held[1]
        since = utc_now(self.clock) - timedelta(days=ALERT_DAYS)
        try:
            alerts = list(unwrap(await asyncio.wait_for(provider.alerts(since), timeout=WAIT_S)))
        except Exception as exc:
            log.info("the watch alerts could not be read: %s", type(exc).__name__)
            return None
        self._alerts[ref] = (time.monotonic(), alerts)
        return alerts

    async def trust(self, user: UUID) -> dict[str, Any] | None:
        """How much Tracearr trusts a member (their least trusted account); ``None``: nobody tells."""
        tools = self._tools()
        if not tools:
            return None
        async with self.database.session() as session:
            accounts = set(
                await session.scalars(
                    select(UserLink.external_user_id).where(
                        UserLink.user_id == user, UserLink.verified.is_(True)
                    )
                )
            )
        found = [t for t in await self._scores() if accounts & set(t.external_user_ids)]
        if not found:
            return None
        return {"score": min(t.score for t in found), "alerts": sum(t.alerts for t in found)}

    async def _scores(self) -> list[AccountTrust]:
        """Every score the tools tell, read again every ten minutes."""
        out: list[AccountTrust] = []
        for ref, provider in self._tools().items():
            held = self._trust.get(ref)
            if held is None or time.monotonic() - held[0] >= TRUST_KEPT_S:
                try:
                    told = list(unwrap(await asyncio.wait_for(provider.trust(), timeout=WAIT_S)))
                except Exception as exc:
                    log.info("the trust scores could not be read: %s", type(exc).__name__)
                    continue
                self._trust[ref] = held = (time.monotonic(), told)
            out += held[1]
        return out

    async def members(self) -> list[dict[str, Any]]:
        """Each member a tool knows: their score, their alerts so far and of the last month — the least
        trusted first."""
        scores = await self._scores()
        caught = Counter(a.external_user_id for a in await self._caught() if a.external_user_id)
        async with self.database.session() as session:
            links = (
                await session.execute(
                    select(UserLink.user_id, UserLink.external_user_id).where(UserLink.verified.is_(True))
                )
            ).all()
        accounts: dict[UUID, set[str]] = defaultdict(set)
        for user, external in links:
            accounts[user].add(external)
        out: list[dict[str, Any]] = []
        for user, own in accounts.items():
            found = [t for t in scores if own & set(t.external_user_ids)]
            if found:
                out.append(
                    {
                        "user_id": str(user),
                        "score": min(t.score for t in found),
                        "alerts": sum(t.alerts for t in found),
                        "recent": sum(caught[external] for external in own),
                    }
                )
        return sorted(out, key=lambda m: (m["score"], -m["recent"], -m["alerts"]))

    async def _caught(self) -> list[WatchAlert]:
        told = await asyncio.gather(*(self._told(ref, p) for ref, p in self._tools().items()))
        return [alert for alerts in told if alerts for alert in alerts]

    async def alerts_of(self, group: str) -> list[dict[str, Any]]:
        """Every alert behind one line of « À surveiller », the latest first."""
        alerts = [a for a in await self._caught() if group_key(a) == group]
        return [
            {"at": a.at.isoformat(), "title": a.title, "facts": _facts(a)}
            for a in sorted(alerts, key=lambda a: a.at, reverse=True)
        ]

    # --- what to look at ----------------------------------------------------------------------------------
    async def watch(self, services: Mapping[str, str], user: UUID | None = None) -> dict[str, Any]:
        """What deserves an administrator's look, the latest first, without what they settled."""
        tools = self._tools()
        if not tools:  # the watch is Tracearr's: without it there is none
            return {"items": [], "tools": []}
        told = await asyncio.gather(*(self._told(ref, provider) for ref, provider in tools.items()))
        items = await self._from_tools([a for alerts in told if alerts for a in alerts])
        items += await self._denied()
        async with self.database.session() as session:
            quiet = utc_now(self.clock) - QUIET
            settled = {
                key
                for key, at in (
                    await session.execute(
                        select(WatchSettled.key, WatchSettled.at).where(
                            WatchSettled.key.in_([i["key"] for i in items])
                        )
                    )
                ).all()
                if not key.startswith(GROUP) or at > quiet
            }
        kept = [i for i in items if i["key"] not in settled and (user is None or i["user_id"] == str(user))]
        return {
            "items": sorted(kept, key=lambda i: i["at"], reverse=True),
            "tools": [
                {"name": services.get(ref, "Tracearr"), "answers": alerts is not None}
                for ref, alerts in zip(tools, told, strict=True)
            ],
        }

    async def _from_tools(self, alerts: Sequence[WatchAlert]) -> list[dict[str, Any]]:
        ids = {a.external_user_id for a in alerts if a.external_user_id}
        async with self.database.session() as session:
            members = {
                external: user
                for external, user in (
                    await session.execute(
                        select(UserLink.external_user_id, UserLink.user_id).where(
                            UserLink.external_user_id.in_(ids), UserLink.verified.is_(True)
                        )
                    )
                ).all()
            }
        # a rule caught one evening after another is one thing to look at: the latest alert, and how many
        groups: dict[str, list[WatchAlert]] = defaultdict(list)
        for alert in sorted(alerts, key=lambda a: a.at, reverse=True):
            groups[group_key(alert)].append(alert)
        return [
            _item(
                key,
                "rule",
                a.severity,
                a.at,
                members.get(a.external_user_id or ""),
                count=len(caught),
                account=a.username,
                rule=a.rule,
                title=a.title,
                server=a.server,
                facts=_facts(a),
            )
            for key, caught in groups.items()
            for a in caught[:1]
        ]

    async def _denied(self) -> list[dict[str, Any]]:
        async with self.database.session() as session:
            denied = (
                await session.scalars(select(DeviceVerdict).where(DeviceVerdict.verdict == "not_mine"))
            ).all()
        out = []
        for verdict in denied:
            # the household's account is its master's: the device is among theirs
            device = next(
                (d for d in await self.devices(verdict.user_id) if d["key"] == verdict.device), None
            )
            if device is not None:
                out.append(
                    _item(
                        f"device:{verdict.user_id}:{verdict.device}",
                        "device",
                        "high",
                        verdict.at,
                        verdict.user_id,
                        device=device["name"],
                        places=[p for p in (device["city"] or device["country"],) if p],
                        plays=device["plays"],
                    )
                )
        return out

    async def settle(self, key: str, by: UUID) -> None:
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(WatchSettled)
                .values(key=key, settled_by=by, at=now)
                .on_conflict_do_update(index_elements=["key"], set_={"settled_by": by, "at": now})
            )


def _item(key: str, kind: str, severity: str, at: datetime, user: UUID | None, **more: Any) -> dict[str, Any]:
    return {
        "key": key,
        "kind": kind,
        "severity": severity,
        "at": at.isoformat(),
        "user_id": str(user) if user else None,
        **more,
    }


def members_of(places: Iterable[Mapping[str, Any]]) -> set[UUID]:
    return {UUID(m["user_id"]) for p in places for m in p.get("members", ()) if m["user_id"]}
