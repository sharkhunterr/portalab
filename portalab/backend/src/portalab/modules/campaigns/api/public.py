"""Public campaign API (T024): what is active now for me (audience-filtered) and my effective theme overlay;
a campaign's public view (name, windows, modifier summary) for ``campaigns.read``."""

from datetime import datetime
from typing import Annotated, Any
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
