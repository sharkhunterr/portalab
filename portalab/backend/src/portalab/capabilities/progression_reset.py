"""``admin.progression_reset`` capability (issue 557): every member's progression back to zero, in one go.

Each module holding a member's progression — XP, levels and Contribution, Coins and what they bought,
achievements and quests, cards — registers a **participant**. The administration's reset discovers them
through the registry (no module reaches into another's tables) and runs them all **in one transaction**
(``session``): ``preview`` tells what would go, ``reset`` erases it. Only the members' progression goes: the
accounts, the definitions (rules, achievements, products, sets…), the services and the media history stay.
A participant whose erasure has effects outside the database (a permission a purchase granted, an assistant's
capacity) returns them as ``after_commit`` steps, run once the transaction is committed. Both calls must be
idempotent: a reset retried on a portal already at zero erases nothing.
"""

from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Protocol, runtime_checkable
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from portalab.capabilities.registry import CapabilitySpec

CAPABILITY = "admin.progression_reset"


@dataclass(frozen=True, slots=True)
class ResetPreview:
    """What a participant would erase: named totals (``{"xp": 1200, "achievements": 14}``) and the members
    concerned (counted once across participants)."""

    counts: Mapping[str, int] = field(default_factory=dict)
    members: frozenset[UUID] = frozenset()


@dataclass(frozen=True, slots=True)
class ResetOutcome:
    """What a participant erased (rows per table, or per kind) and what is left to do once committed."""

    counts: Mapping[str, int] = field(default_factory=dict)
    after_commit: Sequence[Callable[[], Awaitable[None]]] = ()


@runtime_checkable
class ProgressionResetParticipant(Protocol):
    async def preview(self, session: AsyncSession) -> ResetPreview: ...

    async def reset(self, session: AsyncSession) -> ResetOutcome: ...


SPEC = CapabilitySpec(
    name=CAPABILITY,
    version="1.0",
    protocol=ProgressionResetParticipant,
    multi_provider=True,
    description="Erases every member's progression a module holds, in the reset's transaction (issue 557).",
)
