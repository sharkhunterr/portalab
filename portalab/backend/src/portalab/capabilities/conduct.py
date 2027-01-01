"""Issue 684 — an administrator's measures towards a member: what each side lends.

* ``conduct.limits`` (media): the permissions a measure in force withholds from a member, whatever
  their roles;
* ``identity.standing`` (identity): the account itself — suspended, active again, its deletion asked;
* ``notifications.letter`` (notifications): an e-mail to one person at once, suspended or not, whatever their
  preferences: they must learn what was decided about them."""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Protocol, runtime_checkable
from uuid import UUID

from portalab.capabilities.registry import CapabilitySpec
from portalab.core.authz_port import Principal

LIMITS = "conduct.limits"
STANDING = "identity.standing"
LETTER = "notifications.letter"

# the parts of the portal a measure may close, by the permissions they rest on (never the support: a member
# can always answer)
FEATURES: Mapping[str, tuple[str, ...]] = {
    "requests": ("media.request",),
    "player": ("media.play", "media.watchparty.use"),
    "games": ("games.play", "retro.play"),
    "shop": ("marketplace.purchase",),
    "community": ("community.participate", "community.propose"),
    "ai": ("ai.use",),
}


@runtime_checkable
class MemberLimits(Protocol):
    async def withheld(self, user: UUID) -> frozenset[str]:
        """The permissions withheld from this member now (a household profile: its master's too)."""
        ...


@dataclass(frozen=True, slots=True)
class Standing:
    state: str
    email: str | None
    name: str | None
    admin: bool  # the Admin account: no measure reaches it


@runtime_checkable
class AccountStanding(Protocol):
    async def of(self, user: UUID) -> Standing | None: ...

    async def suspend(self, user: UUID, actor: Principal, reason: str) -> None:
        """Suspended and signed out everywhere; nothing when it already is."""
        ...

    async def reactivate(self, user: UUID, actor: Principal, reason: str) -> None:
        """Active again; nothing when it is not suspended."""
        ...

    async def delete(self, user: UUID, actor: Principal, reason: str) -> datetime | None:
        """Its deletion asked, and when it will be done."""
        ...


@dataclass(frozen=True, slots=True)
class Block:
    """A part of the letter under its own heading: each line, and what explains it (may be empty)."""

    title: str
    lines: tuple[tuple[str, str], ...]


@runtime_checkable
class Letter(Protocol):
    async def ready(self) -> bool: ...

    async def send(
        self,
        user: UUID,
        address: str,
        subject: str,
        body: str,
        *,
        blocks: Sequence[Block] = (),
        said: tuple[str, str] | None = None,
        link: str | None = None,
    ) -> bool:
        """``blocks``: the rules, what changes; ``said``: a heading and the administrator's own words, quoted;
        ``link``: the page of the portal it opens. Whether it left."""
        ...


def _spec(name: str, protocol: type, description: str) -> CapabilitySpec:
    return CapabilitySpec(
        name=name, version="1.0", protocol=protocol, multi_provider=False, description=description
    )


SPECS: tuple[CapabilitySpec, ...] = (
    _spec(LIMITS, MemberLimits, "Permissions a measure withholds from a member (#684)"),
    _spec(STANDING, AccountStanding, "Suspending, reactivating and deleting an account (#684)"),
    _spec(LETTER, Letter, "An e-mail to one person at once, suspended or not (#684)"),
)
