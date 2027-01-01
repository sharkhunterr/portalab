"""Issue 684 — an account's access to its service, for the administrators' measures: cut (what it had is told
first, so it can be given back), given back, deleted for good. A service's own administrator is never
touched."""

from collections.abc import Mapping
from typing import Any, Protocol, runtime_checkable

from portalab.capabilities.results import CapabilityResult, InvalidPayload

SERVICE_ACCESS = "service.access"
PROTECTED = "protected"  # in a snapshot: an account no measure touches


class AccountProtected(InvalidPayload):
    """An administrator's account on the service (or the one the portal signs in with): never cut. An answer
    that is not tried again."""


@runtime_checkable
class ServiceAccess(Protocol):
    """Every call may be made again: cutting a cut account, or deleting a deleted one, changes nothing."""

    async def snapshot(self, account: str) -> dict[str, Any]:
        """What giving the access back will need (no secret), or ``{"protected": True}``. Raises the
        provider's « not found » when the account (or its access) is gone."""
        ...

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        """Close the access. ``lock``: for a ban — where a service cannot disable an account, its password is
        replaced too. Returns whether the member will need a new password afterwards."""
        ...

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool: ...

    async def delete(self, account: str) -> bool:
        """The account (Plex: the friend) for good; one already gone is fine."""
        ...

    async def new_password(self, account: str) -> bytes:
        """A new password, told once — as bytes, which the provider guard never keeps as last-known data;
        empty where the cut left the password alone."""
        ...


class KeepsPassword:
    """A service that disables an account as it is: its password stays."""

    async def new_password(self, account: str) -> bytes:
        return b""


class AccessFailed(Exception):
    def __init__(self, state: str) -> None:
        super().__init__(state)
        self.state = state


def done(result: Any) -> Any:
    """The answer of a call made *now*: a provider's last-known data (``Stale``) says nothing of this one."""
    if not isinstance(result, CapabilityResult):
        return result
    if result.state != "available":
        raise AccessFailed(str(getattr(result, "reason", None) or result.state))
    return result.value  # type: ignore[attr-defined]
