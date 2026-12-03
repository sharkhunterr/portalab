"""Campaign content (T024; R9): campaign-scoped achievements (and quests, Slice C of 013) exposed while the
campaign is active — as 013 ``DefinitionSource`` (achievements evaluated and granted by Gamification's
ledger, no parallel reward path) and as ``CampaignContentProvider``."""

from collections.abc import Sequence
from datetime import datetime
from typing import Any

from sqlalchemy import select

from portalab.capabilities.campaigns import ScopedDefinition
from portalab.capabilities.economy import ExternalDefinition
from portalab.modules.campaigns.definitions.schema import CampaignDefinition
from portalab.modules.campaigns.models import Campaign, CampaignVersion
from portalab.modules.campaigns.resolver.active import ActiveResolver


class CampaignContent:
    def __init__(self, resolver: ActiveResolver) -> None:
        self.resolver = resolver

    async def _scoped(self, at: datetime, kind: str) -> list[ScopedDefinition]:
        out = []
        for campaign in await self.resolver.at(at):
            for nested in getattr(campaign.definition, kind):
                out.append(
                    ScopedDefinition(
                        f"{campaign.key}.{nested.key}",
                        campaign.key,
                        campaign.version,
                        dict(nested.definition),
                        campaign.started_at,
                        dict(campaign.definition.names),
                    )
                )
        return out

    async def achievements_active_at(self, at: datetime) -> Sequence[ScopedDefinition]:
        return await self._scoped(at, "achievements")

    async def quests_active_at(self, at: datetime) -> Sequence[ScopedDefinition]:
        return await self._scoped(at, "quests")

    async def quests(self, at: datetime) -> Sequence[ExternalDefinition]:
        """013 ``DefinitionSource`` (slice C): campaign quests and challenges, only while active."""
        return [
            ExternalDefinition(
                item.key,
                item.version,
                item.definition,
                item.active_from or at,
                None,
                f"campaign:{item.campaign}:{item.version}",
                dict(item.names),
            )
            for item in await self.quests_active_at(at)
        ]

    async def achievements(self, at: datetime) -> Sequence[ExternalDefinition]:
        """013 ``DefinitionSource``."""
        return [
            ExternalDefinition(
                item.key,
                item.version,
                item.definition,
                item.active_from or at,
                None,
                f"campaign:{item.campaign}:{item.version}",
                dict(item.names),
            )
            for item in await self.achievements_active_at(at)
        ]

    async def quest_names(self) -> dict[str, dict[str, Any]]:
        """Issue 523: every campaign's objectives, active or not (each campaign's latest version) — their
        label, texts per language and campaign — so a journal names one after its campaign ended."""
        out: dict[str, dict[str, Any]] = {}
        async with self.resolver.database.session() as session:
            rows = (
                await session.execute(
                    select(Campaign.key, CampaignVersion.definition)
                    .join(CampaignVersion, CampaignVersion.campaign_id == Campaign.id)
                    .order_by(CampaignVersion.version)
                )
            ).all()
        for key, raw in rows:
            try:
                definition = CampaignDefinition.model_validate(raw)
            except Exception:  # noqa: S112 — an old version that no longer reads names nothing
                continue
            for nested in definition.quests:
                body = nested.definition if isinstance(nested.definition, dict) else {}
                out[f"{key}.{nested.key}"] = {
                    "label": str(body.get("label") or nested.key),
                    "translations": body.get("translations") or {},
                    "campaign": {"key": key, "names": dict(definition.names)},
                }
        return out
