"""``tracearr`` connector (issue 682): Tracearr, which watches over the accounts of Plex, Jellyfin and Emby.

* ``media.watch_alerts``: what its rules caught (``GET /api/v2/public/violations`` — too many streams at once,
  an impossible journey…), told with the media server's own account, and its trust score per person
  (``GET /api/v1/public/users``: the v2 API does not give it).
* ``service.health_probe``: ``GET /api/v2/public/servers``.

Read only: its public API neither acknowledges an alert nor changes a rule. The key (``trr_pub_…``) comes from
*Settings → General*. An alert's evidence holds the viewer's address: it is left where it is.
"""

from collections.abc import Mapping, Sequence
from datetime import datetime
from typing import Any, cast

from portalab.capabilities.connector_sdk import CapabilityBinding, ServiceHandle
from portalab.capabilities.health import HEALTH_PROBE
from portalab.capabilities.media.playing import rows
from portalab.capabilities.media.watch import (
    WATCH_ALERTS,
    AccountTrust,
    Severity,
    WatchAlert,
    WatchFact,
)
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import HttpConnector, _Probe, binding, parse_time

PAGE = 100
ALERT_PAGES = 3
USER_PAGES = 10
FACTS = 6
# what names or places someone: not repeated out of Tracearr
UNTOLD = frozenset({"user_id", "server_id", "ip_in_range"})


def _page(document: Any) -> tuple[list[Mapping[str, Any]], Mapping[str, Any]]:
    if not isinstance(document, Mapping) or not isinstance(document.get("data"), list):
        raise InvalidPayload("not a Tracearr answer")
    meta = document.get("meta")
    return rows(document["data"]), meta if isinstance(meta, Mapping) else {}


def _said(value: Any) -> str | None:
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, float):
        return f"{value:.1f}".removesuffix(".0")
    if isinstance(value, int | str):
        return str(value)[:80] or None
    if isinstance(value, list):
        return ", ".join(s for v in value[:5] if (s := _said(v)))[:80] or None
    return None


def facts_of(data: Any) -> tuple[WatchFact, ...]:
    """The conditions that were met, each once — their fields vary with the rule."""
    found: dict[str, WatchFact] = {}
    for group in rows(data.get("evidence") if isinstance(data, Mapping) else None):
        for condition in rows(group.get("conditions")):
            name = str(condition.get("field") or "")[:60]
            if not name or name in UNTOLD or condition.get("matched") is False:
                continue
            found.setdefault(
                name, WatchFact(name, _said(condition.get("actual")), _said(condition.get("threshold")))
            )
    return tuple(found.values())[:FACTS]


def alert_of(row: Mapping[str, Any], accounts: Mapping[str, str]) -> WatchAlert | None:
    at = parse_time(row.get("created_at"))
    if at is None or not row.get("id"):
        return None
    rule, server, user = (
        cast(Mapping[str, Any], row[name]) if isinstance(row.get(name), Mapping) else {}
        for name in ("rule", "server", "user")
    )
    data = row.get("data")
    severity = str(row.get("severity") or "")
    title = data.get("mediaTitle") if isinstance(data, Mapping) else None
    return WatchAlert(
        ref=str(row["id"])[:80],
        rule=str(rule.get("name") or "Tracearr")[:120],
        severity=cast(Severity, severity) if severity in ("low", "warning", "high") else "warning",
        at=at,
        server=str(server["name"])[:80] if server.get("name") else None,
        external_user_id=accounts.get(str(user.get("server_user_id"))),
        username=str(user["username"])[:120] if user.get("username") else None,
        title=str(title)[:200] if title else None,
        facts=facts_of(data),
    )


class TracearrConnector(HttpConnector):
    key = "tracearr"
    name = "Tracearr"
    description = "Account sharing and unusual plays on Plex, Jellyfin and Emby, as its rules catch them."
    icon = "shield"
    category = "media"
    provides: Sequence[CapabilityBinding] = (binding(WATCH_ALERTS), binding(HEALTH_PROBE))
    status_path = "/api/v2/public/servers"

    def auth_headers(self, service: ServiceHandle) -> dict[str, str]:
        return {"Authorization": f"Bearer {service.secrets.get('api_key', '')}"}

    def describe(self, status: Any) -> str:
        servers, _ = _page(status)
        names = ", ".join(str(s["name"])[:40] for s in servers[:4] if s.get("name"))
        return f"Tracearr ({names})" if names else "Tracearr"

    def provider(self, capability: str, service: ServiceHandle) -> Any:
        if capability == WATCH_ALERTS:
            return TracearrAlerts(self, service)
        if capability == HEALTH_PROBE:
            return _Probe(self, service)
        return None


class TracearrAlerts:
    def __init__(self, connector: TracearrConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _people(self) -> list[Mapping[str, Any]]:
        """Each person and their accounts on the media servers."""
        found: list[Mapping[str, Any]] = []
        cursor = None
        for _ in range(USER_PAGES):
            page, meta = _page(
                await self.connector.get_json(
                    self.service, "/api/v2/public/users", pageSize=PAGE, cursor=cursor
                )
            )
            found += page
            cursor = meta.get("nextCursor")
            if not cursor:
                break
        return found

    async def alerts(self, since: datetime) -> Sequence[WatchAlert]:
        found: list[Mapping[str, Any]] = []
        cursor = None
        for _ in range(ALERT_PAGES):
            page, meta = _page(
                await self.connector.get_json(
                    self.service,
                    "/api/v2/public/violations",
                    acknowledged="false",
                    since=since.isoformat(),
                    pageSize=PAGE,
                    cursor=cursor,
                )
            )
            found += page
            cursor = meta.get("nextCursor")
            if not cursor:
                break
        if not found:
            return []
        accounts = {
            str(account.get("server_user_id")): str(account["external_user_id"])
            for person in await self._people()
            for account in rows(person.get("accounts"))
            if account.get("external_user_id")
        }
        return [alert for row in found if (alert := alert_of(row, accounts)) is not None]

    async def trust(self) -> Sequence[AccountTrust]:
        scores: dict[str, tuple[int, int]] = {}
        try:
            for number in range(1, USER_PAGES + 1):
                page, meta = _page(
                    await self.connector.get_json(
                        self.service, "/api/v1/public/users", page=number, pageSize=PAGE
                    )
                )
                for row in page:
                    score, alerts = row.get("trustScore"), row.get("totalViolations")
                    if isinstance(score, int):
                        scores[str(row.get("id"))] = (score, alerts if isinstance(alerts, int) else 0)
                total = meta.get("total")
                if len(page) < PAGE or (isinstance(total, int) and number * PAGE >= total):
                    break
        except ProviderNotFound:  # a Tracearr without its first API: alerts only
            return []
        out = []
        for person in await self._people():
            told = scores.get(str(person.get("id")))
            ids = tuple(
                str(a["external_user_id"]) for a in rows(person.get("accounts")) if a.get("external_user_id")
            )
            if told is not None and ids:
                out.append(AccountTrust(ids, max(0, min(100, told[0])), max(0, told[1])))
        return out
