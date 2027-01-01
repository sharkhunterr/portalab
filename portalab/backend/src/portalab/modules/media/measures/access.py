"""Issue 684 — the service accounts and the request limits brought to what the measures in force ask for.

Nothing counts as done before the service said so *now*; what an account had is written down before it is cut.
Every step may be tried again: a service that did not answer is asked again by the job, or on « Retry »."""

import asyncio
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextlib import suppress
from dataclasses import asdict
from typing import Any
from uuid import UUID

from sqlalchemy import delete, select, text
from sqlalchemy.dialects.postgresql import insert

from portalab.capabilities.media import QuotaAccount, QuotaLimits
from portalab.capabilities.media.access import PROTECTED, SERVICE_ACCESS, AccessFailed, done
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.db import Database
from portalab.core.logging import get_logger
from portalab.core.time import Clock, utc_now
from portalab.modules.media.models import AccessCut, Measure, QuotaHold, UserLink
from portalab.modules.media.requests.service_quota import ServiceQuotas

log = get_logger("portalab.media.measures")
GONE = "gone"  # the account had no access left when the measure came: nothing to give back
WAIT_S = 45.0
CLOSED = ("cutting", "cut", "restoring")


def strictest(measures: Sequence[Measure]) -> dict[str, dict[str, int]]:
    """The lowest limits asked for, films and series apart."""
    out: dict[str, dict[str, int]] = {}
    for measure in measures:
        for kind, asked in (measure.quota or {}).items():
            known = out.get(kind)
            if known is None or asked["limit"] / asked["days"] < known["limit"] / known["days"]:
                out[kind] = asked
    return out


class AccessKeeper:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        quotas: ServiceQuotas,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database, self.capabilities, self.quotas, self.clock = database, capabilities, quotas, clock

    def providers(self) -> dict[UUID, Any]:
        out: dict[UUID, Any] = {}
        with suppress(Exception):
            for registration in self.capabilities.system_providers(SERVICE_ACCESS):
                with suppress(ValueError):
                    out[UUID(registration.instance_ref)] = registration.provider
        return out

    async def links(self, user: UUID) -> dict[UUID, UserLink]:
        async with self.database.session() as session:
            rows = await session.scalars(
                select(UserLink).where(UserLink.user_id == user, UserLink.verified.is_(True))
            )
            return {row.service_id: row for row in rows}

    async def cuts(self, user: UUID) -> list[AccessCut]:
        async with self.database.session() as session:
            return list(await session.scalars(select(AccessCut).where(AccessCut.user_id == user)))

    # --- what the measures ask for -----------------------------------------------------------------------
    async def settle(self, user: UUID, active: Callable[[UUID], Awaitable[Sequence[Measure]]]) -> None:
        """``active``: reads the measures in force, once it is this run's turn (one at a time a member)."""
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": f"measures:{user}"}
            )
            await self._settle(user, await active(user))

    async def _settle(self, user: UUID, measures: Sequence[Measure]) -> None:
        bans = [m for m in measures if m.kind == "ban"]
        gone = any(m.deleting for m in bans)
        asked = {UUID(s) for m in measures for s in m.services}
        providers, links = self.providers(), await self.links(user)
        rows = {(row.service_id, row.account): row for row in await self.cuts(user)}
        wanted: dict[tuple[UUID, str], str] = {}
        for service, link in links.items():
            if service in providers and (bans or service in asked):
                wanted[(service, link.external_user_id)] = "delete" if gone else "lock" if bans else "cut"
        for key, row in rows.items():  # an account unlinked since is still the member's
            if key not in wanted and row.state in CLOSED:
                wanted[key] = ("delete" if gone else "lock") if bans else "cut" if key[0] in asked else "open"
        await asyncio.gather(
            *(
                self._bring(user, service, account, aim, providers.get(service), rows.get((service, account)))
                for (service, account), aim in wanted.items()
            )
        )
        await self._limits(user, {} if gone else strictest(measures))

    async def _bring(
        self, user: UUID, service: UUID, account: str, aim: str, provider: Any | None, row: AccessCut | None
    ) -> None:
        known: dict[str, Any] = {
            "state": row.state if row else "restored",
            "before": dict(row.before) if row else {},
            "locked": row.locked if row else False,
            "needs_password": row.needs_password if row else False,
        }
        try:
            if provider is None:
                raise AccessFailed("unavailable")
            await asyncio.wait_for(self._step(user, service, account, aim, provider, known), WAIT_S)
        except Exception as exc:
            reason = exc.state if isinstance(exc, AccessFailed) else "unavailable"
            log.warning("account access not changed", extra={"reason": reason, "aim": aim})
            if known["state"] == "restored":
                known["state"] = "cutting"
            elif aim == "open":
                known["state"] = "restoring"
            await self._keep(user, service, account, known, error=reason[:40])

    async def _step(
        self, user: UUID, service: UUID, account: str, aim: str, provider: Any, known: dict[str, Any]
    ) -> None:
        if aim == "open":
            if known["before"] and GONE not in known["before"]:  # empty: nothing was ever cut
                known["state"] = "restoring"
                done(await provider.restore(account, known["before"]))
            known.update(state="restored", locked=False)
            await self._keep(user, service, account, known)
            return
        # what it had, written down first — never read again while it is (partly) cut
        if known["state"] in ("restored", "deleted") or not known["before"]:
            try:
                before = done(await provider.snapshot(account))
            except AccessFailed as exc:
                if exc.state != "not_found":
                    raise
                before = {GONE: True}
            if before.get(PROTECTED):
                raise AccessFailed(PROTECTED)
            known.update(before=before, state="cutting", locked=False)
            await self._keep(user, service, account, known)
        if aim == "delete":
            done(await provider.delete(account))
            known["state"] = "deleted"
            await self._keep(user, service, account, known)
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(
                    delete(UserLink).where(
                        UserLink.user_id == user,
                        UserLink.service_id == service,
                        UserLink.external_user_id == account,
                    )
                )
            return
        lock = aim == "lock"
        if GONE not in known["before"] and (known["state"] != "cut" or (lock and not known["locked"])):
            password = done(await provider.cut(account, known["before"], lock=lock))
            known["needs_password"] = known["needs_password"] or bool(password)
        known.update(state="cut", locked=known["locked"] or lock)
        await self._keep(user, service, account, known)

    async def _keep(
        self, user: UUID, service: UUID, account: str, known: Mapping[str, Any], *, error: str | None = None
    ) -> None:
        values = {**known, "user_id": user, "error": error, "updated_at": utc_now(self.clock)}
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(AccessCut)
                .values(service_id=service, account=account, **values)
                .on_conflict_do_update(index_elements=["service_id", "account"], set_=values)
            )

    async def new_password(self, user: UUID, service: UUID) -> str | None:
        """The password a ban replaced, given anew — told once, kept nowhere."""
        row = next((r for r in await self.cuts(user) if r.service_id == service and r.needs_password), None)
        provider = self.providers().get(service)
        if row is None or row.state != "restored" or provider is None:
            return None
        password = bytes(done(await provider.new_password(row.account))).decode()
        async with self.database.unit_of_work() as uow:
            fresh = await uow.session.get(AccessCut, (service, row.account))
            if fresh is not None:
                fresh.needs_password = False
        return password or None

    # --- fewer requests ----------------------------------------------------------------------------------
    async def _limits(self, user: UUID, asked: Mapping[str, Mapping[str, int]]) -> None:
        async with self.database.session() as session:
            hold = await session.get(QuotaHold, user)
        if hold is None and not asked:
            return
        account, before = hold.account if hold else "", dict(hold.before) if hold else {}
        applied = hold.applied if hold else None
        try:
            managed = self.quotas.managed()
            if managed is None:
                raise AccessFailed("unavailable")
            service, provider = managed
            if not before and asked:
                link = (await self.links(user)).get(service)
                if link is None:
                    return
                account = link.external_user_id
                known: list[QuotaAccount] = list(done(await asyncio.wait_for(provider.accounts(), 60)))
                own = next((a.own for a in known if a.external_id == account), None)
                if own is None:
                    raise AccessFailed("not_found")
                before = asdict(own)
                await self._hold(user, account, before, None, None)
            target = dict(before)
            for kind, limit in asked.items():
                target[f"{kind}_limit"], target[f"{kind}_days"] = limit["limit"], limit["days"]
            if before and target != applied:
                done(await provider.set_limits(account, QuotaLimits(**target)))
            self.quotas.forget(user)
        except Exception as exc:
            reason = exc.state if isinstance(exc, AccessFailed) else "unavailable"
            log.warning("request limits not changed", extra={"reason": reason})
            if account:
                await self._hold(user, account, before, applied, reason[:40])
            return
        if asked:
            await self._hold(user, account, before, target, None)
        else:
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(delete(QuotaHold).where(QuotaHold.user_id == user))

    async def _hold(
        self,
        user: UUID,
        account: str,
        before: dict[str, Any],
        applied: dict[str, Any] | None,
        error: str | None,
    ) -> None:
        values = {"account": account, "before": before, "applied": applied, "error": error}
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(QuotaHold)
                .values(user_id=user, **values)
                .on_conflict_do_update(index_elements=["user_id"], set_=values)
            )

    async def unsettled(self) -> set[UUID]:
        """The members a service still owes an answer about (an administrator's account is no such case)."""
        async with self.database.session() as session:
            cuts = await session.scalars(
                select(AccessCut.user_id).where(
                    AccessCut.error.is_not(None),
                    AccessCut.error != PROTECTED,
                    AccessCut.state.in_(("cutting", "cut", "restoring")),
                )
            )
            holds = await session.scalars(select(QuotaHold.user_id).where(QuotaHold.error.is_not(None)))
            return {*cuts, *holds}
