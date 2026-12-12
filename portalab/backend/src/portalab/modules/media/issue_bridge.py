"""#619: Media's side of the problems reported on titles in a request service (Seerr) and kept in step with
the portal's tickets — which library title a service's title is (its strong ids, same kind), what a library
title is known by there (an episode's or a season's own page: its series, with the season and episode), and
which member an account of the service is (verified links only), both ways. Nothing is created here."""

from collections.abc import Mapping
from uuid import UUID

from sqlalchemy import select

from portalab.capabilities.media import TitleIds
from portalab.core.db import Database
from portalab.modules.media.common import strong_ids
from portalab.modules.media.models import ExternalId, MediaObject, UserLink
from portalab.modules.media.requests.service import known_title

UP = 3  # an episode → its season → its series


class MediaIssueBridge:
    def __init__(self, database: Database) -> None:
        self.database = database

    async def title_of(self, kind: str, ids: Mapping[str, str]) -> TitleIds | None:
        strong = strong_ids(ids)
        if not strong or kind not in ("movie", "series"):
            return None
        async with self.database.session() as session:
            found = await known_title(session, strong, kind)
            if found is None:
                return None
            row = await session.get(MediaObject, found)
        if row is None:
            return None
        return TitleIds(
            kind="movie" if kind == "movie" else "series",
            ids={**strong, "portalab": str(found)},
            title=row.title,
        )

    async def ids_of(self, object_id: UUID) -> TitleIds | None:
        async with self.database.session() as session:
            row = await session.get(MediaObject, object_id)
            season = episode = 0
            for _ in range(UP):
                if row is None or row.kind in ("movie", "series"):
                    break
                if row.kind == "episode":
                    episode = int(row.position or 0)
                elif row.kind == "season":
                    season = int(row.position or 0)
                row = await session.get(MediaObject, row.parent_id) if row.parent_id else None
            if row is None or row.kind not in ("movie", "series") or row.status != "active":
                return None
            rows = (
                await session.execute(
                    select(ExternalId.scheme, ExternalId.value).where(ExternalId.object_id == row.id)
                )
            ).all()
        ids = strong_ids({scheme: value for scheme, value in rows})
        if not ids:
            return None
        if episode and not season:
            episode = 0  # an episode whose season is unknown: the whole series
        return TitleIds(
            kind="movie" if row.kind == "movie" else "series",
            ids=ids,
            title=row.title,
            season=season,
            episode=episode,
        )

    async def member_of(self, service_id: UUID, account: str) -> UUID | None:
        if not account:
            return None
        async with self.database.session() as session:
            return (
                await session.execute(
                    select(UserLink.user_id).where(
                        UserLink.service_id == service_id,
                        UserLink.external_user_id == account,
                        UserLink.verified.is_(True),
                    )
                )
            ).scalar_one_or_none()

    async def account_of(self, service_id: UUID, member: UUID) -> str | None:
        async with self.database.session() as session:
            return (
                await session.execute(
                    select(UserLink.external_user_id).where(
                        UserLink.user_id == member,
                        UserLink.service_id == service_id,
                        UserLink.verified.is_(True),
                    )
                )
            ).scalar_one_or_none()
