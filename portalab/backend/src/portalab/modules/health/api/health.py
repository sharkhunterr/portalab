"""Health API (T011, T014, T022): overview, detail sections, history."""

from dataclasses import replace
from datetime import datetime, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from portalab.capabilities.administration import CONFIG_WRITER_CAPABILITY
from portalab.capabilities.health import MetricValue, watched
from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import NotFound, Unavailable, ValidationFailed
from portalab.core.time import require_aware, utc_now
from portalab.modules.health.api.common import Module, tier_of
from portalab.modules.health.infra.hosts import summary
from portalab.modules.health.permissions import INFRASTRUCTURE_READ, SERVICES_MANAGE, SERVICES_READ
from portalab.modules.health.settings import SETTINGS

router = APIRouter(prefix="/api/v1", tags=["health"])
MAX_RANGE = timedelta(days=93)


@router.get("/services/health")
async def overview(_: Annotated[Principal, require(SERVICES_READ)], module: Module) -> dict[str, Any]:
    states = {view.service_id: view for view in await module.reader.all()}
    items = []
    for info in await module.state.services():
        if not watched(info):
            continue  # switched off (or not on yet): not watched, never « unknown »
        view = states.get(info.id)
        rule = module.state.rule(info)
        items.append(
            {
                "id": info.id,
                "name": info.name,
                "connector": info.connector,
                "state": view.state if view else "unknown",
                "since": view.since.isoformat() if view else None,
                "availability": view.availability if view else None,
                "link": info.link,  # 027: where members open it (public address), when there is one
                # 027: how much it matters, and whether its trouble counts in the portal's health
                "importance": info.importance,
                "degrades_portal": rule.degrades_portal,
                "as_of": view.as_of.isoformat() if view else utc_now(module.state.clock).isoformat(),
            }
        )
    return {"items": items}


async def _known(module: Any, service_id: str) -> None:
    if await module.state.service_info(service_id) is None and await module.reader.get(service_id) is None:
        raise NotFound("No such service.", code="service.not_found")


@router.get("/services/{service_id}/health")
async def detail(
    principal: Annotated[Principal, require(SERVICES_READ)], service_id: str, request: Request, module: Module
) -> dict[str, Any]:
    await _known(module, service_id)
    return await module.detail.detail(service_id, await tier_of(request, principal))


@router.get("/services/{service_id}/health/history")
async def history(
    principal: Annotated[Principal, require(SERVICES_READ)],
    service_id: str,
    request: Request,
    module: Module,
    start: Annotated[datetime | None, Query(alias="from")] = None,
    end: Annotated[datetime | None, Query(alias="to")] = None,
) -> dict[str, Any]:
    await _known(module, service_id)
    now = utc_now(module.state.clock)
    try:
        upper = require_aware(end) if end else now
        lower = require_aware(start) if start else upper - timedelta(days=1)
    except ValueError as exc:
        raise ValidationFailed("Instants must carry a time zone offset.") from exc
    if lower >= upper or upper - lower > MAX_RANGE:
        raise ValidationFailed("The range must be positive and at most 93 days.", code="health.invalid_range")
    tier = await tier_of(request, principal)
    result = await module.history.history(
        service_id, lower, upper, with_metrics=tier.infrastructure or tier.manage
    )
    if tier.infrastructure or tier.manage:
        result["errors"] = await module.history.recent_errors(service_id)
    return result


# --- servers (#49 Glances, #50 Unraid) ------------------------------------------------------------------
@router.get("/infrastructure/hosts")
async def hosts(
    principal: Annotated[Principal, require(SERVICES_READ)], request: Request, module: Module
) -> dict[str, Any]:
    """Every server the portal watches: the full report for ``infrastructure.read``, else a summary
    (whether it is fine, how full its storage is)."""
    tier = await tier_of(request, principal)
    entries = await module.hosts.all()
    if tier.infrastructure or tier.manage:
        return {"items": entries, "full": True}
    return {"items": [summary(e) for e in entries], "full": False}


@router.get("/infrastructure/hosts/{service_id}")
async def host(
    _: Annotated[Principal, require(INFRASTRUCTURE_READ)], service_id: str, module: Module
) -> dict[str, Any]:
    entry = await module.hosts.report(service_id)
    if entry is None:
        raise NotFound("This service does not report a server.", code="service.no_host")
    return entry


# --- the servers at a glance, for the phone app's status sheet -----------------------------------------
PULSE_SPAN = timedelta(hours=1)
PULSE_POINTS = 60
MAX_SERVERS = 64


class PulseHiddenBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    hidden: list[Annotated[str, StringConstraints(min_length=1, max_length=64)]] = Field(
        max_length=MAX_SERVERS
    )


@router.get("/infrastructure/pulse")
async def servers_pulse(
    principal: Annotated[Principal, require(SERVICES_READ)], request: Request, module: Module
) -> dict[str, Any]:
    """Each enabled server that reports metrics (Glances, Unraid) and that the administrator shows: how full
    its storage is (any member, as in the hosts' summary) and, for ``infrastructure.read`` (the tiers of
    006), its processor and memory now and over the last hour (for a small chart). A server with nothing to
    say is left out; no server, no items. Administrators (``services.manage``) also get every server that
    could be shown and whether it is (``servers``), to choose."""
    tier = await tier_of(request, principal)
    deep = bool(tier.infrastructure or tier.manage)
    history = module.infra_history
    hidden = set(module.config.pulse_hidden)
    now = utc_now(module.state.clock)
    items: list[dict[str, Any]] = []
    servers: list[dict[str, Any]] = []
    for service_id in history.services():
        info = await module.state.service_info(service_id)
        name = info.name if info else service_id
        servers.append({"service_id": service_id, "name": name, "shown": service_id not in hidden})
        if service_id in hidden:
            continue
        wanted = ("cpu", "ram", "storage") if deep else ("storage",)
        current = await history.current(service_id, wanted)
        values: dict[str, float | None] = dict.fromkeys(("cpu", "ram", "storage"))
        for metric, value in current.items():
            values[metric] = round(value.value, 1) if isinstance(value, MetricValue) else None
        trends: dict[str, list[float]] = {"cpu": [], "ram": []}
        if deep:
            series = await history.series(service_id, ("cpu", "ram"), now - PULSE_SPAN, points=PULSE_POINTS)
            trends = {m: [round(value, 1) for _, value in series.get(m, [])] for m in ("cpu", "ram")}
        if all(v is None for v in values.values()) and not any(trends.values()):
            continue
        items.append(
            {
                "service_id": service_id,
                "name": name,
                "cpu": values["cpu"],
                "ram": values["ram"],
                "storage": values["storage"],
                "cpu_trend": trends["cpu"],
                "ram_trend": trends["ram"],
            }
        )
    out: dict[str, Any] = {"items": items, "as_of": now.isoformat()}
    if tier.manage:
        out["servers"] = servers
    return out


@router.put("/infrastructure/pulse/hidden")
async def hide_servers(
    principal: Annotated[Principal, require(SERVICES_MANAGE)], body: PulseHiddenBody, module: Module
) -> dict[str, Any]:
    """Which servers the status sheet leaves out (all of them: no « Servers » there at all)."""
    providers = module.state.capabilities.system_providers(CONFIG_WRITER_CAPABILITY)
    if not providers:
        raise Unavailable("Settings cannot be changed right now.", code="admin.unavailable")
    value = sorted(set(body.hidden))
    await providers[0].provider.set_global(
        principal, SETTINGS["pulse_hidden"], value, reason="status sheet servers"
    )
    module.config = replace(module.config, pulse_hidden=value)  # this process at once; others on refresh
    return {"hidden": value}
