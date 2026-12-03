"""Quests, daily objectives and challenges (T039; FR-008..010, R11).

Definitions are versioned (own ones, plus campaign-scoped quests from ``DefinitionSource`` providers that
offer ``quests(at)`` while the campaign is active — 014). For each event, inside the reward pipeline's
per-user transaction, every open quest whose steps count that event type advances the user's progress
for the event's **period** (computed from ``occurred_at`` in ``economy.timezone``). When all steps are met
the quest completes **once per (user, quest, period)**: rewards go through the ledger (idempotency
``quest:<user>:<key>:<period>:<value>``, ``source_kind`` = quest|daily|challenge) and ``quest.completed`` is
emitted with the same dedup. Redelivered events never reach here (the pipeline's applied-event marker)."""

import asyncio
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any
from uuid import UUID

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.economy import DEFINITION_SOURCES
from portalab.capabilities.events import Envelope
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.audit_port import AuditRecord, AuditSink
from portalab.core.authz_port import Principal, ResourceRef
from portalab.core.db import Database
from portalab.core.errors import NotFound
from portalab.core.event_port import EventPublisher, SubjectRef
from portalab.core.time import Clock, utc_now
from portalab.modules.gamification.ledger.writer import Entry, LedgerWriter
from portalab.modules.gamification.models import Quest, QuestProgress
from portalab.modules.gamification.modifiers.rewards import RewardBonuses, boosted
from portalab.modules.gamification.notify import Note
from portalab.modules.gamification.observability import log, metrics
from portalab.modules.gamification.quests.definition import QuestDefinition, parse_quest
from portalab.modules.gamification.quests.periods import period_end, period_key
from portalab.modules.gamification.rules.definition import matches

CACHE_SECONDS = 10.0
CAMPAIGN = "campaign:"  # a campaign's objective: ``campaign:<key>:<version>`` (014)


def campaign_of(source_ref: str | None, names: Mapping[str, str] | None = None) -> dict[str, Any] | None:
    """Issue 523: the campaign a quest comes from — its key and its names per language — else None."""
    if not (source_ref or "").startswith(CAMPAIGN):
        return None
    key = (source_ref or "")[len(CAMPAIGN) :].split(":", 1)[0]
    return {"key": key, "names": dict(names or {})} if key else None


@dataclass(frozen=True, slots=True)
class QuestVersion:
    key: str
    version: int
    definition: QuestDefinition
    effective_from: datetime
    ends_at: datetime | None = None
    source_ref: str = ""
    # issue 523: the campaign that contributes it, by its names per language (empty: Portalab's own)
    source_names: Mapping[str, str] = field(default_factory=dict)
    # #307: the first version counting as this one does — a progress made since still holds (a new version
    # that only changes texts, icon or rewards keeps where members stand)
    counts_since: int = 0

    def open_at(self, at: datetime) -> bool:
        return (
            self.effective_from <= at
            and (self.ends_at is None or at < self.ends_at)
            and self.definition.open_at(at)
        )


def _counting(definition: QuestDefinition) -> tuple[Any, ...]:
    """#307: what decides a quest's progress — its texts, icon and rewards do not."""
    return (
        definition.kind,
        definition.period,
        definition.window,
        definition.steps,
        definition.complete_on,
        definition.requires,
    )


class QuestNotFound(NotFound):
    default_code = "economy.quest_not_found"
    default_title = "Quest not found"


class Quests:
    def __init__(
        self,
        database: Database,
        writer: LedgerWriter,
        events: EventPublisher,
        audit: AuditSink,
        capabilities: CapabilityRegistry,
        config: Callable[[], Any],
        *,
        clock: Clock | None = None,
    ) -> None:
        self.database = database
        self.writer = writer
        self.bonuses: RewardBonuses | None = None  # issue 226: set by the module
        self.events = events
        self.audit = audit
        self.capabilities = capabilities
        self.config = config
        self.clock = clock
        self._own: tuple[float, list[QuestVersion]] | None = None

    # --- definitions -------------------------------------------------------------------------------------
    async def ensure_discovery(self) -> int:
        """027: the discovery missions exist on a fresh portal (a key once used is never created again).
        Issue 121: a mission still as an earlier release shipped it (never changed by an administrator, not
        retired) is brought to the current definition."""
        from portalab.modules.gamification.quests.discovery import DISCOVERY, SUPERSEDED

        made = 0
        for key, raw in DISCOVERY.items():
            async with self.database.session() as session:
                latest = await session.scalar(
                    select(Quest).where(Quest.key == key).order_by(Quest.version.desc()).limit(1)
                )
            if latest is not None:
                stored = parse_quest(latest.definition)
                shipped = [parse_quest(old) for old in SUPERSEDED.get(key, ())]
                if latest.status != "active" or stored == parse_quest(raw) or stored not in shipped:
                    continue
            await self.save(Principal(channel="system"), key, raw)
            made += 1
        return made

    async def save(self, actor: Principal, key: str, raw: Mapping[str, Any]) -> Quest:
        definition = parse_quest(raw)
        async with self.database.unit_of_work() as uow:
            current = await uow.session.scalar(select(func.max(Quest.version)).where(Quest.key == key))
            row = Quest(
                key=key,
                version=int(current or 0) + 1,
                kind=definition.kind,
                status="active",
                effective_from=utc_now(self.clock),
                definition=definition.model_dump(mode="json"),
            )
            uow.session.add(row)
            await self.audit.record(
                uow.session,
                AuditRecord(
                    action="economy.quest_saved",
                    actor=actor,
                    resource=ResourceRef("quest", key),
                    decision="allow",
                    context={"version": row.version, "kind": row.kind},
                    sensitive=True,
                ),
            )
        self._own = None
        return row

    async def retire(self, actor: Principal, key: str) -> None:
        async with self.database.unit_of_work() as uow:
            rows = list(
                (await uow.session.execute(select(Quest).where(Quest.key == key).with_for_update())).scalars()
            )
            if not rows:
                raise QuestNotFound("This quest does not exist.")
            for row in rows:
                row.status = "retired"
            await self.audit.record(
                uow.session,
                AuditRecord(
                    action="economy.quest_retired",
                    actor=actor,
                    resource=ResourceRef("quest", key),
                    decision="allow",
                    sensitive=True,
                ),
            )
        self._own = None

    async def _own_definitions(self) -> list[QuestVersion]:
        if self._own and time.monotonic() - self._own[0] < CACHE_SECONDS:
            return self._own[1]
        async with self.database.session() as session:
            rows = (await session.execute(select(Quest).order_by(Quest.key, Quest.version.desc()))).scalars()
            versions: dict[str, list[Quest]] = {}
            for r in rows:
                versions.setdefault(r.key, []).append(r)
        found: list[QuestVersion] = []
        for history in versions.values():
            latest = history[0]
            if latest.status != "active":
                continue
            definition = QuestDefinition.model_validate(latest.definition)
            since = latest.version
            for older in history[1:]:
                if _counting(QuestDefinition.model_validate(older.definition)) != _counting(definition):
                    break
                since = older.version
            found.append(
                QuestVersion(
                    latest.key, latest.version, definition, latest.effective_from, counts_since=since
                )
            )
        self._own = (time.monotonic(), found)
        return found

    async def definitions(self, at: datetime) -> list[QuestVersion]:
        found = [d for d in await self._own_definitions() if d.effective_from <= at]
        known = {d.key for d in found}
        try:
            sources = self.capabilities.system_providers(DEFINITION_SOURCES)
        except Exception:
            sources = []
        for registration in sources:
            quests = getattr(registration.provider, "quests", None)
            if quests is None:
                continue
            try:
                extra = await asyncio.wait_for(quests(at), 2)
            except Exception:
                log.warning("quest definition source unavailable")
                continue
            for item in extra:
                if item.key in known:
                    continue
                try:
                    definition = parse_quest(item.definition)
                except Exception:
                    log.warning("invalid external quest ignored")
                    continue
                found.append(
                    QuestVersion(
                        item.key,
                        item.version,
                        definition,
                        item.effective_from,
                        item.ends_at,
                        item.source_ref,
                        dict(getattr(item, "source_names", None) or {}),
                    )
                )
                known.add(item.key)
        return sorted(found, key=lambda d: d.key)

    async def campaign_quests(self) -> dict[str, dict[str, Any]]:
        """Issue 523: every campaign's objectives — active or ended — by key: their label, texts and
        campaign (key, names), from the sources that know them."""
        out: dict[str, dict[str, Any]] = {}
        try:
            sources = self.capabilities.system_providers(DEFINITION_SOURCES)
        except Exception:
            return out
        for registration in sources:
            names = getattr(registration.provider, "quest_names", None)
            if names is None:
                continue
            try:
                out |= await asyncio.wait_for(names(), 2)
            except Exception:
                log.warning("campaign objectives unavailable")
        return out

    async def tracks(self, event_type: str, at: datetime) -> bool:
        return any(
            step.event_type == event_type
            for quest in await self.definitions(at)
            if quest.open_at(at)
            for step in quest.definition.steps
        )

    # --- evaluation --------------------------------------------------------------------------------------
    async def on_event(self, session: AsyncSession, user: UUID, envelope: Envelope) -> list[Note]:
        at = envelope.occurred_at
        notes: list[Note] = []
        timezone = self.config().timezone
        for quest in await self.definitions(at):
            if not quest.open_at(at):
                continue
            hits = [
                index
                for index, step in enumerate(quest.definition.steps)
                if step.event_type == envelope.type and matches(step.filter, envelope.payload)
            ]
            if not hits:
                continue
            if quest.definition.requires and not await self._meets(user, quest.definition):
                continue
            period = period_key(quest.definition.period, at, timezone)
            notes.extend(await self._advance(session, user, quest, period, hits, at))
        return notes

    async def _meets(self, user: UUID, definition: QuestDefinition) -> bool:
        """027: every ``requires`` holds for this member — a value they chose themselves (the portal's default
        does not count); unknown (no settings reader, slow, failing) means it does not."""
        try:
            providers = self.capabilities.system_providers(CONFIG)
            if not providers:
                return False
            for need in definition.requires:
                chosen = await asyncio.wait_for(
                    providers[0].provider.get(need.setting, user_id=user), timeout=2
                )
                if chosen.source != "user" or str(chosen.value) not in need.values:
                    return False
        except Exception:
            return False
        return True

    async def _advance(
        self,
        session: AsyncSession,
        user: UUID,
        quest: QuestVersion,
        period: str,
        hits: Sequence[int],
        at: datetime,
    ) -> list[Note]:
        steps = quest.definition.steps
        now = utc_now(self.clock)
        await session.execute(
            insert(QuestProgress)
            .values(
                user_id=user,
                quest_key=quest.key,
                period_key=period,
                version=quest.version,
                counts=[0] * len(steps),
                updated_at=now,
            )
            .on_conflict_do_nothing()
        )
        row = await session.get(QuestProgress, (user, quest.key, period), with_for_update=True)
        if row is None or row.completed_at is not None:
            return []
        counts = list(row.counts)[: len(steps)] + [0] * max(0, len(steps) - len(row.counts))
        if row.version < (quest.counts_since or quest.version):
            counts = [0] * len(steps)
        row.version = quest.version
        for index in hits:
            counts[index] = min(counts[index] + 1, steps[index].count)
        row.counts, row.updated_at = counts, now
        reached = [counts[i] >= step.count for i, step in enumerate(steps)]
        if not (any(reached) if quest.definition.complete_on == "any" else all(reached)):
            return []
        row.completed_at = at
        return await self._complete(session, user, quest, period, at)

    async def _complete(
        self, session: AsyncSession, user: UUID, quest: QuestVersion, period: str, at: datetime
    ) -> list[Note]:
        # issue 175: what the quest gives is said in its own notification (no second « you earned »)
        said: dict[str, Any] = {
            "quest": quest.definition.label,
            "kind": quest.definition.kind,
            "xp": 0,
            "coins": 0,
            "contribution": 0,
        }
        if (
            quest.definition.unlocks
        ):  # said in the notification; given (sealed, to the reserve) once committed
            said["gifts"] = ", ".join(u.label for u in quest.definition.unlocks)
        notes = [
            Note(
                "quest",
                user,
                f"quest:{user}:{quest.key}:{period}",
                said,
                gifts=tuple(u.product for u in quest.definition.unlocks),
            )
        ]
        for reward in quest.definition.rewards:
            recorded = await self.writer.record(
                session,
                Entry(
                    user_id=user,
                    value=reward.value,
                    kind="grant",
                    source_kind=quest.definition.kind,
                    source_ref=f"quest:{quest.key}:{period}",
                    idempotency_key=f"quest:{user}:{quest.key}:{period}:{reward.value}",
                    occurred_at=at,
                    base_amount=reward.amount,
                    # issue 226: the streak, the campaigns, a boost — like an action's gains
                    **await boosted(
                        self.bonuses, user, quest.definition.kind, reward.value, reward.amount, at
                    ),
                ),
            )
            if reward.value in ("xp", "coins", "contribution") and not recorded.duplicate:
                said[reward.value] += int(recorded.transaction.delta)
            if recorded.level_up:
                notes.append(
                    Note("level_up", user, f"level:{user}:{recorded.level_up}", {"level": recorded.level_up})
                )
        await self.events.publish(
            session,
            "quest.completed",
            {"quest": quest.key, "kind": quest.definition.kind, "period": period},
            occurred_at=at,
            actor=Principal(user_id=user, channel="system"),
            subject=SubjectRef("user", str(user)),
            dedup_key=f"quest.completed:{user}:{quest.key}:{period}",
        )
        metrics.increment(f"gamification.quests.completed.{quest.definition.kind}")
        return notes

    # --- reads -------------------------------------------------------------------------------------------
    async def mine(self, user: UUID, *, kinds: Sequence[str] | None = None) -> list[dict[str, Any]]:
        """The user's open quests for the current period, with step progress (own data only)."""
        now = utc_now(self.clock)
        timezone = self.config().timezone
        open_quests = [
            q
            for q in await self.definitions(now)
            if q.open_at(now) and (kinds is None or q.definition.kind in kinds)
        ]
        wanted = {(q.key, period_key(q.definition.period, now, timezone)) for q in open_quests}
        async with self.database.session() as session:
            rows = {
                (r.quest_key, r.period_key): r
                for r in (
                    await session.execute(select(QuestProgress).where(QuestProgress.user_id == user))
                ).scalars()
                if (r.quest_key, r.period_key) in wanted
            }
        out: list[dict[str, Any]] = []
        for quest in open_quests:
            period = period_key(quest.definition.period, now, timezone)
            row = rows.get((quest.key, period))
            counts = list(row.counts) if row and row.version >= (quest.counts_since or quest.version) else []
            end = period_end(quest.definition.period, now, timezone)
            out.append(
                {
                    **self.describe(quest),
                    "period_key": period,
                    "resets_at": end.isoformat() if end else None,  # #307: when it starts again
                    "completed_at": row.completed_at.isoformat() if row and row.completed_at else None,
                    "steps": [
                        {
                            "event_type": step.event_type,
                            "current": counts[i] if i < len(counts) else 0,
                            "target": step.count,
                        }
                        for i, step in enumerate(quest.definition.steps)
                    ],
                }
            )
        return out

    @staticmethod
    def describe(quest: QuestVersion) -> dict[str, Any]:
        definition = quest.definition
        return {
            "key": quest.key,
            "kind": definition.kind,
            "label": definition.label,
            "description": definition.description,
            "icon": definition.icon,
            "period": definition.period,
            "starts_at": definition.window.starts_at.isoformat() if definition.window else None,
            "ends_at": (
                definition.window.ends_at.isoformat()
                if definition.window
                else (quest.ends_at.isoformat() if quest.ends_at else None)
            ),
            "rewards": [r.model_dump() for r in definition.rewards],
            "gifts": [u.label for u in definition.unlocks],  # 027: what it gives from the shop (a booster…)
            "complete_on": definition.complete_on,
            "translations": {lang: text.model_dump() for lang, text in definition.translations.items()},
            # issue 523: a campaign's objective says which campaign it belongs to
            "campaign": campaign_of(quest.source_ref, quest.source_names),
        }

    async def catalog(self) -> list[dict[str, Any]]:
        now = utc_now(self.clock)
        return [self.describe(q) for q in await self.definitions(now) if q.open_at(now)]
