"""Issue 684 — a member warned, restricted, banned, deleted: always an administrator's own decision (no alert
ever takes one), told to the member with the rule and the administrator's words, lifted by hand or in time."""

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import or_, select, update

from portalab.capabilities.conduct import FEATURES, LETTER, STANDING, AccountStanding, Block, Letter, Standing
from portalab.capabilities.household import CAPABILITY as HOUSEHOLD
from portalab.capabilities.i18n import RENDERER, RESOLVER, TIME, LocaleContext
from portalab.capabilities.notifications import NOTIFY, CommunicationRequest, Users
from portalab.capabilities.notifications.layout import excerpt
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.terms import RULES, RuleBook
from portalab.core.authz_port import Authorizer, Principal
from portalab.core.db import Database
from portalab.core.errors import Conflict, NotFound, Unavailable, ValidationFailed
from portalab.core.logging import get_logger
from portalab.core.time import Clock, utc_now
from portalab.modules.media.links.accounts import AccountMatching
from portalab.modules.media.measures.access import AccessKeeper
from portalab.modules.media.models import Measure, QuotaHold
from portalab.modules.media.requests.service_quota import ServiceQuotas

CATEGORY = "media.measure"
SYSTEM = Principal(channel="system")
HISTORY = 100
MANAGE = "users.manage"
log = get_logger("portalab.media.measures")


@dataclass(frozen=True, slots=True)
class Draft:
    kind: str
    rule: str = ""
    message: str = ""
    features: tuple[str, ...] = ()
    services: tuple[UUID, ...] = ()
    quota: dict[str, dict[str, int]] = field(default_factory=dict)
    channels: tuple[str, ...] = ("portal",)
    ends_at: datetime | None = None
    rules: tuple[int, ...] = ()  # their numbers in the terms...
    terms: int | None = None  # ... of this version


@dataclass(frozen=True, slots=True)
class Told:
    subject: str
    body: str
    blocks: tuple[Block, ...]  # the rules concerned, what changes
    said: tuple[str, str] | None  # a heading and the administrator's words
    short: str  # the same in a line, for the notification


def in_force(now: datetime) -> Any:
    return (Measure.lifted_at.is_(None)) & or_(Measure.ends_at.is_(None), Measure.ends_at > now)


class Measures:
    def __init__(
        self,
        database: Database,
        capabilities: CapabilityRegistry,
        authorizer: Authorizer,
        quotas: ServiceQuotas,
        accounts: AccountMatching,
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database, self.capabilities, self.authorizer = database, capabilities, authorizer
        self.quotas, self.accounts, self.clock = quotas, accounts, clock
        self.access = AccessKeeper(database, capabilities, quotas, clock=clock)

    def _port(self, name: str) -> Any | None:
        try:
            providers = self.capabilities.system_providers(name)
        except Exception:
            return None
        return providers[0].provider if providers else None

    def _identity(self) -> AccountStanding:
        port: AccountStanding | None = self._port(STANDING)
        if port is None:
            raise Unavailable("Accounts are not available.", code="media.measure_unavailable")
        return port

    async def _book(self) -> RuleBook | None:
        port = self._port(RULES)
        return await port.rules() if port is not None else None

    async def _cited(self, draft: Draft) -> list[dict[str, Any]]:
        """The rules chosen, as the terms in force write them — never by a number read in other terms."""
        if not draft.rules:
            return []
        book = await self._book()
        known = {rule.number: rule for rule in book.rules} if book is not None else {}
        if book is None or book.version != draft.terms or any(n not in known for n in draft.rules):
            raise Conflict("The terms changed: choose the rules again.", code="media.measure_rules")
        return [{"number": n, "title": known[n].title, "text": known[n].text} for n in sorted(draft.rules)]

    async def _master(self, user: UUID) -> UUID | None:
        household = self._port(HOUSEHOLD)
        return await household.owner_of(user) if household is not None else None

    # --- what a measure closes (``conduct.limits``) -------------------------------------------------------
    async def withheld(self, user: UUID) -> frozenset[str]:
        now = utc_now(self.clock)
        async with self.database.session() as session:
            if not await session.scalar(
                select(Measure.id).where(Measure.kind == "restriction", in_force(now)).limit(1)
            ):
                return frozenset()  # nobody is restricted: nothing more to ask
        master = await self._master(user)
        whose = [user] if master is None else [user, master]
        async with self.database.session() as session:
            rows = await session.scalars(
                select(Measure.features).where(Measure.user_id.in_(whose), in_force(now))
            )
            return frozenset(p for features in rows for f in features for p in FEATURES.get(f, ()))

    # --- reading ------------------------------------------------------------------------------------------
    async def active(self, user: UUID) -> list[Measure]:
        async with self.database.session() as session:
            return list(
                await session.scalars(
                    select(Measure).where(Measure.user_id == user, in_force(utc_now(self.clock)))
                )
            )

    async def refusal(self, user: UUID, actor: Principal | None) -> tuple[Standing | None, str | None]:
        """Who the member is, and why no measure reaches them (``None``: one may)."""
        standing = await self._identity().of(user)
        if standing is None:
            return None, "unknown"
        if actor is not None and actor.user_id == user:
            return standing, "self"
        if standing.admin or await self._manages(user):
            return standing, "administrator"
        if await self._master(user) is not None:
            return standing, "profile"
        return standing, None

    async def _manages(self, user: UUID) -> bool:
        """Whether they administer the members too — looked up, not an access of theirs: not audited."""
        seen = getattr(self.authorizer, "visible", None)
        if seen is None:
            return await self.authorizer.is_allowed(Principal(user_id=user), MANAGE)
        return MANAGE in await seen(Principal(user_id=user), (MANAGE,))

    async def overview(self, user: UUID, actor: Principal) -> dict[str, Any]:
        standing, refusal = await self.refusal(user, actor)
        if standing is None:
            raise NotFound("This member does not exist.", code="user.not_found")
        now = utc_now(self.clock)
        async with self.database.session() as session:
            rows = list(
                await session.scalars(
                    select(Measure)
                    .where(Measure.user_id == user)
                    .order_by(Measure.created_at.desc())
                    .limit(HISTORY)
                )
            )
            hold = await session.get(QuotaHold, user)
        names = await self.accounts.service_names()
        links, providers = await self.access.links(user), self.access.providers()
        managed = self.quotas.managed()
        letter: Letter | None = self._port(LETTER)
        book = await self._book()
        return {
            "state": standing.state,
            "name": standing.name,
            "refusal": refusal,
            "email": bool(standing.email) and letter is not None and await letter.ready(),
            "terms": book.version if book is not None else None,
            "rules": [
                {"number": r.number, "title": r.title, "text": r.text, "alerts": list(r.alerts)}
                for r in (book.rules if book is not None else ())
            ],
            "measures": [self._out(row, names, now) for row in rows],
            "services": [
                {
                    "id": str(service),
                    "name": names.get(str(service), "?"),
                    "account": links[service].username if service in links else None,
                    "linked": service in links,
                }
                for service in sorted(providers, key=lambda s: names.get(str(s), "").casefold())
            ],
            "accounts": [
                {
                    "service_id": str(cut.service_id),
                    "name": names.get(str(cut.service_id), "?"),
                    "state": cut.state,
                    "error": cut.error,
                    "needs_password": cut.needs_password and cut.state == "restored",
                }
                for cut in await self.access.cuts(user)
                if cut.state != "restored" or cut.needs_password
            ],
            "quota": managed is not None and managed[0] in links,
            "quota_error": hold.error if hold is not None else None,
        }

    def _out(self, row: Measure, names: dict[str, str], now: datetime) -> dict[str, Any]:
        over = row.lifted_at is not None or (row.ends_at is not None and row.ends_at <= now)
        return {
            "id": str(row.id),
            "kind": row.kind,
            "rule": row.rule,
            "rules": row.rules,
            "message": row.message,
            "features": row.features,
            "services": [names.get(s, "?") for s in row.services],
            "quota": row.quota,
            "channels": row.channels,
            "emailed": row.emailed,
            "created_at": row.created_at,
            "created_by": str(row.created_by) if row.created_by else None,
            "ends_at": row.ends_at,
            "read_at": row.read_at,
            "lifted_at": row.lifted_at or (row.ends_at if over else None),
            "lifted_by": str(row.lifted_by) if row.lifted_by else None,
            "active": not over and row.kind != "warning",
            "deleting": row.deleting,
        }

    async def mine(self, user: UUID) -> list[dict[str, Any]]:
        """A member's own: what is in force, and what they have not read yet."""
        now = utc_now(self.clock)
        async with self.database.session() as session:
            rows = list(
                await session.scalars(
                    select(Measure)
                    .where(Measure.user_id == user, Measure.lifted_at.is_(None))
                    .where(in_force(now), or_(Measure.kind != "warning", Measure.read_at.is_(None)))
                    .order_by(Measure.created_at.desc())
                    .limit(HISTORY)
                )
            )
        names = await self.accounts.service_names() if any(r.services for r in rows) else {}
        shown = ("id", "kind", "rule", "rules", "message", "features", "services", "quota")
        dates = ("created_at", "ends_at", "read_at")
        return [{k: v for k, v in self._out(r, names, now).items() if k in (*shown, *dates)} for r in rows]

    async def read(self, user: UUID, measure: UUID) -> None:
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(Measure, measure, with_for_update=True)
            if row is None or row.user_id != user:
                raise NotFound("This measure does not exist.", code="media.measure_not_found")
            row.read_at = row.read_at or utc_now(self.clock)

    # --- deciding -----------------------------------------------------------------------------------------
    async def _checked(self, user: UUID, draft: Draft, actor: Principal) -> Standing:
        standing, refusal = await self.refusal(user, actor)
        if standing is None:
            raise NotFound("This member does not exist.", code="user.not_found")
        if refusal is not None:
            raise Conflict("No measure can be taken towards this account.", code=f"media.measure_{refusal}")
        if standing.state in ("pending_deletion", "pending_verification"):
            raise Conflict("This account is not in use.", code="media.measure_state")
        if draft.ends_at is not None and draft.ends_at <= utc_now(self.clock):
            raise ValidationFailed("The end is already past.", code="media.measure_ended")
        if draft.kind == "warning" and not (draft.rule or draft.rules or draft.message):
            raise ValidationFailed("Say which rule, or write a message.", code="media.measure_empty")
        if draft.kind == "restriction":
            if not (draft.features or draft.services or draft.quota):
                raise ValidationFailed("Choose what is restricted.", code="media.measure_empty")
            links, providers = await self.access.links(user), self.access.providers()
            if any(s not in links or s not in providers for s in draft.services):
                raise Conflict("No account of theirs is linked there.", code="media.measure_not_linked")
            managed = self.quotas.managed()
            if draft.quota and (managed is None or managed[0] not in links):
                raise Conflict("Their request account is not linked.", code="media.measure_not_linked")
        elif draft.features or draft.services or draft.quota:
            raise ValidationFailed("Only a restriction chooses what it closes.", code="media.measure_kind")
        return standing

    async def take(self, user: UUID, draft: Draft, actor: Principal) -> Measure:
        standing = await self._checked(user, draft, actor)
        if draft.kind == "ban" and any(m.kind == "ban" for m in await self.active(user)):
            raise Conflict("This member is banned already.", code="media.measure_banned")
        cited = await self._cited(draft)
        told = await self.told(user, draft)
        if draft.kind == "ban":
            reason = ", ".join(rule["title"] for rule in cited) or draft.rule or draft.message or "banned"
            await self._identity().suspend(user, actor, reason[:200])
        row = Measure(
            user_id=user,
            kind=draft.kind,
            rule=draft.rule or None,
            rules=cited,
            message=draft.message,
            features=list(draft.features),
            services=[str(s) for s in draft.services],
            quota=draft.quota or None,
            channels=list(draft.channels),
            created_at=utc_now(self.clock),
            created_by=actor.user_id,
            ends_at=draft.ends_at if draft.kind != "warning" else None,
            deleting=False,
        )
        async with self.database.unit_of_work() as uow:
            uow.session.add(row)
        if draft.kind != "warning":
            await self.access.settle(user, self.active)
        if draft.kind != "ban" and "portal" in draft.channels:  # a banned member reads no notification
            await self._notify(user, draft.kind, row.id, told)
        if "email" in draft.channels:
            link = "/account" if draft.kind != "ban" else None  # a banned member cannot open it
            sent = await self._write(user, standing.email, told, link)
            async with self.database.unit_of_work() as uow:
                await uow.session.execute(update(Measure).where(Measure.id == row.id).values(emailed=sent))
        return row

    async def _own(self, user: UUID, measure: UUID) -> Measure:
        async with self.database.session() as session:
            row = await session.get(Measure, measure)
        if row is None or row.user_id != user:
            raise NotFound("This measure does not exist.", code="media.measure_not_found")
        return row

    async def lift(self, user: UUID, measure: UUID, actor: Principal) -> None:
        row = await self._own(user, measure)
        if row.lifted_at is not None:
            return
        standing = await self._identity().of(user)
        if row.deleting and (standing is None or standing.state == "pending_deletion"):
            raise Conflict("Cancel the account's deletion first.", code="media.measure_deleting")
        await self._end(row, actor, actor.user_id)
        await self.access.settle(user, self.active)
        if row.kind != "warning":
            await self._over(user, row, standing)

    async def _end(self, row: Measure, actor: Principal, by: UUID | None) -> None:
        if row.kind == "ban" and not any(
            m.kind == "ban" and m.id != row.id for m in await self.active(row.user_id)
        ):
            await self._identity().reactivate(row.user_id, actor, "measure lifted")
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                update(Measure)
                .where(Measure.id == row.id, Measure.lifted_at.is_(None))
                .values(lifted_at=utc_now(self.clock), lifted_by=by)
            )

    async def retry(self, user: UUID) -> None:
        await self.access.settle(user, self.active)

    async def delete(self, user: UUID, name: str, actor: Principal) -> datetime | None:
        """The member's service accounts deleted now, the portal's account after its usual delay. Only someone
        banned already, their name typed by the administrator."""
        standing, refusal = await self.refusal(user, actor)
        if standing is None:
            raise NotFound("This member does not exist.", code="user.not_found")
        ban = next((m for m in await self.active(user) if m.kind == "ban"), None)
        if refusal is not None or ban is None:
            raise Conflict("Only a banned member can be deleted here.", code="media.measure_not_banned")
        if name.strip().casefold() != (standing.name or "").strip().casefold():
            raise ValidationFailed("This is not the member's name.", code="media.measure_name")
        due = await self._identity().delete(user, actor, "banned")
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                update(Measure).where(Measure.id == ban.id).values(deleting=True, ends_at=None)
            )
        await self.access.settle(user, self.active)
        return due

    async def sweep(self) -> int:
        """The job: measures whose end came are lifted, services that did not answer are asked again."""
        now = utc_now(self.clock)
        async with self.database.session() as session:
            ended = list(
                await session.scalars(
                    select(Measure).where(Measure.lifted_at.is_(None), Measure.ends_at <= now)
                )
            )
            bans = list(await session.scalars(select(Measure).where(Measure.kind == "ban", in_force(now))))
        for ban in bans:  # reactivated from the members' list: the ban is over, its services open again
            found = await self._identity().of(ban.user_id)
            if found is not None and found.state in ("active", "inactive"):
                ended.append(ban)
        waiting = await self.access.unsettled()
        for row in ended:
            try:
                standing = await self._identity().of(row.user_id)
                await self._end(row, SYSTEM, None)
                await self.access.settle(row.user_id, self.active)
                waiting.discard(row.user_id)
                await self._over(row.user_id, row, standing)
            except Exception as exc:
                log.warning("measure not ended", extra={"error": type(exc).__name__})
        for user in waiting:
            await self.access.settle(user, self.active)
        return len(ended)

    # --- telling the member --------------------------------------------------------------------------------
    async def _locale(self, user: UUID) -> LocaleContext:
        resolver = self._port(RESOLVER)
        try:
            return await resolver.for_user(user) if resolver is not None else LocaleContext()
        except Exception:
            return LocaleContext()

    async def told(self, user: UUID, draft: Draft) -> Told:
        """What the member will read, in their language: the preview is the message."""
        ctx, renderer, time = await self._locale(user), self._port(RENDERER), self._port(TIME)

        def say(key: str, **values: Any) -> str:
            key = f"measure.{key}"
            return str(renderer.t(key, ctx, values, namespace="media")) if renderer is not None else key

        points = [say(f"feature.{feature}") for feature in draft.features]
        if draft.services:
            names = await self.accounts.service_names()
            points += [say("service", name=names.get(str(s), "?")) for s in draft.services]
        points += [
            say(f"quota.{kind}", limit=limit["limit"], days=limit["days"])
            for kind, limit in sorted(draft.quota.items())
        ]
        if draft.kind != "warning":
            until = None
            if draft.ends_at is not None:
                until = draft.ends_at.date().isoformat()
                if time is not None:
                    until = str(time.render_instant(draft.ends_at, ctx, "long"))
            points.append(say("until", date=until) if until else say("open"))
        cited = await self._cited(draft)
        rules = [(f"{r['number']}. {r['title']}", str(r["text"])) for r in cited]
        if draft.rule:
            rules.append((draft.rule, ""))
        blocks, short = [], []
        if rules:
            blocks.append(Block(say("rules", count=len(rules)), tuple(rules)))
            short.append(" · ".join([*(r["title"] for r in cited), *([draft.rule] if draft.rule else [])]))
        if points:
            blocks.append(Block(say("changes"), tuple((point, "") for point in points)))
            short.append(" · ".join(points))
        return Told(
            say(f"subject.{draft.kind}"),
            say(f"mail.{draft.kind}"),
            tuple(blocks),
            (say("said"), draft.message) if draft.message else None,
            excerpt(". ".join(short) or draft.message, 400),
        )

    async def _notify(self, user: UUID, outcome: str, measure: UUID, told: Told | None = None) -> None:
        notify = self._port(NOTIFY)
        if notify is None:
            return
        try:
            await notify.send(
                CommunicationRequest(
                    category=CATEGORY,
                    template_key=f"media:notify.measure.{outcome}",
                    audience=Users((user,)),
                    dedup_key=f"measure:{measure}:{outcome}",
                    priority="high" if outcome != "over" else "normal",
                    params={"told": told.short if told else ""},
                    subject_ref=f"measure:{measure}",
                    action_url="/account",
                    channels=("portal",),
                )
            )
        except Exception as exc:
            log.warning("measure not notified", extra={"error": type(exc).__name__})

    async def _write(self, user: UUID, address: str | None, told: Told, link: str | None) -> bool:
        letter: Letter | None = self._port(LETTER)
        if letter is None or not address:
            return False
        return await letter.send(
            user, address, told.subject, told.body, blocks=told.blocks, said=told.said, link=link
        )

    async def _over(self, user: UUID, row: Measure, standing: Standing | None) -> None:
        await self._notify(user, "over", row.id)
        if "email" in row.channels and standing is not None:
            ctx, renderer = await self._locale(user), self._port(RENDERER)
            if renderer is not None:
                subject = str(renderer.t("measure.subject.over", ctx, {}, namespace="media"))
                body = str(renderer.t("measure.mail.over", ctx, {}, namespace="media"))
                await self._write(user, standing.email, Told(subject, body, (), None, ""), "/account")
