"""Issue 682 — what a monitoring tool (Tracearr) finds unusual in the plays of a media server, and how much it
trusts each account. Read on demand for an administrator, never stored: an account's behaviour is personal
data, and the tool keeps it already."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal, Protocol, runtime_checkable

WATCH_ALERTS = "media.watch_alerts"

Severity = Literal["low", "warning", "high"]


@dataclass(frozen=True, slots=True)
class WatchFact:
    """One condition that made the alert: « concurrent_streams », 3 when 2 are allowed."""

    field: str
    actual: str | None = None
    threshold: str | None = None


@dataclass(frozen=True, slots=True)
class WatchAlert:
    ref: str
    rule: str  # the rule's name, as its owner wrote it
    severity: Severity
    at: datetime
    server: str | None = None
    external_user_id: str | None = field(default=None, repr=False)  # the account on the media server
    username: str | None = field(default=None, repr=False)
    title: str | None = None  # what was playing
    facts: tuple[WatchFact, ...] = ()


@dataclass(frozen=True, slots=True)
class AccountTrust:
    """How much the tool trusts someone, over all their accounts."""

    external_user_ids: tuple[str, ...] = field(repr=False)
    score: int  # 0 to 100
    alerts: int = 0


@runtime_checkable
class WatchAlerts(Protocol):
    async def alerts(self, since: datetime) -> Sequence[WatchAlert]:
        """The alerts nobody acknowledged there, the latest first."""
        ...

    async def trust(self) -> Sequence[AccountTrust]: ...
