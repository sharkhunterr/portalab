"""Public campaign API (T024): what is active now for me (audience-filtered) and my effective theme overlay;
a campaign's public view (name, windows, modifier summary) for ``campaigns.read``."""

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel
from sqlalchemy import select

from portalab.core.authorization import require
from portalab.core.authz_port import Principal
from portalab.core.errors import Unavailable
from portalab.core.time import utc_now
from portalab.modules.campaigns.definitions.schema import CampaignDefinition
from portalab.modules.campaigns.definitions.service import CampaignNotFound
from portalab.modules.campaigns.models import Campaign, CampaignVersion, Occurrence
from portalab.modules.campaigns.module import CampaignsModule
from portalab.modules.campaigns.permissions import READ

router = APIRouter(prefix="/api/v1", tags=["campaigns"])
SELF = "users.self.manage"


def campaigns_module(request: Request) -> CampaignsModule:
    module = getattr(request.app.state, "campaigns_module", None)
    if not isinstance(module, CampaignsModule):
        raise Unavailable("Campaigns are not available.", code="campaigns.unavailable")
    return module


Module = Annotated[CampaignsModule, Depends(campaigns_module)]
Me = Annotated[Principal, require(SELF)]
Reader = Annotated[Principal, require(READ)]


class CampaignBoostOut(BaseModel):
    value: str
    factor: float


class CampaignSummaryOut(BaseModel):
    key: str
    name: str
    ends_at: datetime | None
    names: dict[str, str] = {}  # issue 523: its names per language (the member's picks it)
    # 027: what it multiplies (XP, Coins…) and by how much — shown with the member's progression
    boosts: list[CampaignBoostOut] = []


class CampaignListItemOut(BaseModel):
    """Issue 529: a campaign as the overview lists it — what it is, whether it runs, is to come or is over,
    its dates (the window running, the next one, else the last one) and what it multiplies."""

    key: str
    name: str
    names: dict[str, str] = {}
    description: str = ""
    status: Literal["live", "upcoming", "ended"]
    starts_at: datetime | None = None
    ends_at: datetime | None = None
    boosts: list[CampaignBoostOut] = []


class CampaignPresentationOut(BaseModel):
    campaigns: list[CampaignSummaryOut]
    theme: dict[str, str] | None


def _user(principal: Principal) -> UUID:
    user = principal.acting_for or principal.user_id
    assert user is not None
    return user


@router.get("/campaigns/active", response_model=list[CampaignSummaryOut])
async def active(principal: Me, module: Module) -> list[CampaignSummaryOut]:
    out = []
    for c in await module.presentation.active_for_user(_user(principal)):
        view = await module.presentation.public_view(c.key)
        boosts = [CampaignBoostOut.model_validate(m) for m in (view or {}).get("modifiers") or []]
        names = dict((view or {}).get("names") or {})
        out.append(CampaignSummaryOut(key=c.key, name=c.name, names=names, ends_at=c.ends_at, boosts=boosts))
    return out


@router.get("/campaigns/active/presentation", response_model=CampaignPresentationOut)
async def presentation(principal: Me, module: Module) -> CampaignPresentationOut:
    return CampaignPresentationOut.model_validate(await module.presentation.presentation(_user(principal)))


ENDED_SHOWN = 12  # the overview keeps the most recent ended campaigns


@router.get("/campaigns", response_model=list[CampaignListItemOut])
async def campaigns(_: Reader, module: Module) -> list[CampaignListItemOut]:
    """Issue 529: every published campaign — running, to come, over — as the overview lists them; each one's
    page (``/campaigns/{key}``) keeps the details. Seen by whoever may read a campaign's page."""
    now = utc_now(module.clock)
    running = {c.key: c for c in await module.resolver.at(now)}
    async with module.database.session() as session:
        rows = list(
            (
                await session.execute(select(Campaign).where(Campaign.state.not_in(("draft", "archived"))))
            ).scalars()
        )
        ids = [r.id for r in rows]
        versions = {
            (v.campaign_id, v.version): v
            for v in (
                await session.execute(select(CampaignVersion).where(CampaignVersion.campaign_id.in_(ids)))
            ).scalars()
        }
        occurrences: dict[UUID, list[Occurrence]] = {}
        for o in (
            await session.execute(
                select(Occurrence)
                .where(
                    Occurrence.campaign_id.in_(ids),
                    Occurrence.status.in_(("planned", "active", "ended")),
                )
                .order_by(Occurrence.start_at)
            )
        ).scalars():
            occurrences.setdefault(o.campaign_id, []).append(o)
    out: list[CampaignListItemOut] = []
    for row in rows:
        version = versions.get((row.id, row.current_version))
        if version is None:
            continue
        definition = CampaignDefinition.model_validate(version.definition)
        windows = occurrences.get(row.id, [])
        current = next((w for w in windows if w.start_at <= now < w.end_at and w.status != "ended"), None)
        upcoming = next((w for w in windows if w.start_at > now and w.status == "planned"), None)
        past = [w for w in windows if w.end_at <= now or w.status == "ended"]
        status: Literal["live", "upcoming", "ended"]
        start: datetime | None
        end: datetime | None
        if row.key in running:
            active = running[row.key]
            status, start, end = (
                "live",
                active.started_at,
                active.ends_at or (current.end_at if current else None),
            )
        elif upcoming is not None and row.state != "ended":
            status, start, end = "upcoming", upcoming.start_at, upcoming.end_at
        else:
            last = past[-1] if past else None
            status, start, end = "ended", last.start_at if last else None, last.end_at if last else None
        boosts: list[CampaignBoostOut] = []
        for entry in (e for m in definition.modifiers for e in _modifier(m)):
            boost = CampaignBoostOut(value=entry["value"], factor=entry["factor"])
            if boost not in boosts:
                boosts.append(boost)
        out.append(
            CampaignListItemOut(
                key=row.key,
                name=definition.name(),
                names=dict(definition.names),
                description=definition.description,
                status=status,
                starts_at=start,
                ends_at=end,
                boosts=boosts,
            )
        )
    far = datetime.max.replace(tzinfo=now.tzinfo)
    live = sorted((c for c in out if c.status == "live"), key=lambda c: (c.ends_at or far, c.key))
    soon = sorted((c for c in out if c.status == "upcoming"), key=lambda c: (c.starts_at or far, c.key))
    over = sorted(
        (c for c in out if c.status == "ended"),
        key=lambda c: (c.ends_at is None, -(c.ends_at.timestamp() if c.ends_at else 0), c.key),
    )
    return [*live, *soon, *over[:ENDED_SHOWN]]


@router.get("/campaigns/{key}")
async def campaign(_: Reader, key: str, module: Module) -> dict[str, Any]:
    now = utc_now(module.clock)
    async with module.database.session() as session:
        row = (await session.execute(select(Campaign).where(Campaign.key == key))).scalar_one_or_none()
        if row is None or row.state in ("draft", "archived"):
            raise CampaignNotFound("This campaign does not exist.")
        version = await session.get(CampaignVersion, (row.id, row.current_version))
        windows = (
            await session.execute(
                select(Occurrence)
                .where(
                    Occurrence.campaign_id == row.id,
                    Occurrence.end_at > now,
                    Occurrence.status.in_(("planned", "active")),
                )
                .order_by(Occurrence.start_at)
                .limit(5)
            )
        ).scalars()
    assert version is not None
    definition = CampaignDefinition.model_validate(version.definition)
    return {
        "key": row.key,
        "name": definition.name(),
        "names": dict(definition.names),  # issue 523: named in the member's language
        "description": definition.description,
        "state": row.state,
        "timezone": row.timezone,
        "windows": [{"start_at": w.start_at.isoformat(), "end_at": w.end_at.isoformat()} for w in windows],
        "modifiers": [entry for m in definition.modifiers for entry in _modifier(m)],
        # 027: what else it brings — shop reductions, its own achievements and quests
        "discounts": [
            {
                "percent": d.percent,
                "products": len(d.products),
                "categories": list(d.categories),
                "seasons": list(d.seasons),
                "everything": d.everything,
            }
            for d in definition.discounts
        ],
        "free_themes": list(definition.free_themes),  # issue 525: interface themes lent while it runs
        "free_ambients": list(definition.free_ambients),  # and animated backgrounds
        "achievements": [_nested(n) for n in definition.achievements],
        # issue 523: its objectives as the member sees them — texts, rewards, period — keyed as Gamification
        # knows them (``<campaign>.<key>``), so the page joins the member's progress
        "quests": [_quest(row.key, n) for n in definition.quests],
    }


def _modifier(m: Any) -> list[dict[str, Any]]:
    """A boost and what it applies to (kinds, genres, activities, titles) — one entry per value it
    multiplies; whom it targets stays private — only whether it is for every member."""
    when = m.when
    return [
        {
            "value": gain.value,
            "factor": gain.factor,
            "kinds": list(when.media_kind),
            "genres": list(when.genre),
            "activities": list(when.activity),
            "titles": list(when.title_contains),
            "everyone": when.audience.kind == "all",
        }
        for gain in m.all_gains()
    ]


def _quest(campaign: str, n: Any) -> dict[str, Any]:
    definition = n.definition if isinstance(n.definition, dict) else {}
    rewards = [
        {"value": str(r.get("value")), "amount": int(r.get("amount") or 0)}
        for r in definition.get("rewards") or []
        if isinstance(r, dict) and r.get("value") in ("xp", "coins", "contribution")
    ]
    translations = {
        str(lang): {"label": str(text.get("label") or ""), "description": str(text.get("description") or "")}
        for lang, text in (definition.get("translations") or {}).items()
        if isinstance(text, dict)
    }
    return {
        **_nested(n),
        "id": f"{campaign}.{n.key}",
        "kind": str(definition.get("kind") or "quest"),
        "description": str(definition.get("description") or ""),
        "icon": definition.get("icon") if isinstance(definition.get("icon"), str) else None,
        "period": definition.get("period") if isinstance(definition.get("period"), str) else None,
        "rewards": rewards,
        "gifts": [str(u.get("label")) for u in definition.get("unlocks") or [] if isinstance(u, dict)],
        "translations": translations,
    }


def _nested(n: Any) -> dict[str, Any]:
    definition = n.definition if isinstance(n.definition, dict) else {}
    label = definition.get("label") or (definition.get("names") or {}).get("en") or n.key
    return {"key": n.key, "label": str(label)}
