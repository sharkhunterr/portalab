"""Terms of use ports: whether a member still has to accept the terms in force (027) — what a module asks
before opening a service to them (an approved service's access, for instance) — and the rules of the server
those terms hold (issue 684), which a measure towards a member cites."""

from dataclasses import dataclass
from typing import Protocol, runtime_checkable
from uuid import UUID

from portalab.capabilities.registry import CapabilitySpec

CAPABILITY = "privacy.terms"
RULES = "privacy.rules"


@runtime_checkable
class TermsGate(Protocol):
    async def must_accept(self, user_id: UUID) -> bool:
        """True while the member has not accepted the version of the terms in force."""
        ...


@dataclass(frozen=True, slots=True)
class ServerRule:
    number: int  # its place in the terms, from 1
    title: str
    text: str
    alerts: tuple[str, ...]  # words found in the name of the monitoring tool's rules it answers


@dataclass(frozen=True, slots=True)
class RuleBook:
    version: int  # of the terms: a number means nothing without it
    rules: tuple[ServerRule, ...]


@runtime_checkable
class ServerRules(Protocol):
    async def rules(self) -> RuleBook | None:
        """The rules of the terms in force, asked of the members or not (``None``: no terms, or no rule)."""
        ...


SPEC = CapabilitySpec(
    name=CAPABILITY,
    version="1.0",
    protocol=TermsGate,
    multi_provider=False,
    description="Whether a member accepted the terms of use in force (027)",
)
RULES_SPEC = CapabilitySpec(
    name=RULES,
    version="1.0",
    protocol=ServerRules,
    multi_provider=False,
    description="The rules of the server, as the terms of use in force write them (#684)",
)
