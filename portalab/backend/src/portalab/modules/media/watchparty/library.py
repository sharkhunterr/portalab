"""Spec 033: the libraries' titles a watch party is drawn from — films or series present (``available``) in a
connected library, with what its filters read of them — and what each participant has already seen."""

import time
from collections import Counter
from collections.abc import Iterable
from typing import Any
from uuid import UUID

from sqlalchemy import Float, Integer, cast, func, select
from sqlalchemy.orm import aliased

from portalab.core.db import Database
from portalab.modules.media.models import MediaObject, ObjectMetadata, ObjectTag, UserProgress
from portalab.modules.media.restrictions import TitleGate
from portalab.modules.media.taste.features import fold
from portalab.modules.media.watchparty.rules import Candidate, genre_keys

CACHE_S = 60.0  # the libraries change slowly; the live count is asked on every filter change


class Library:
    def __init__(self, database: Database, gate: TitleGate) -> None:
        self.database = database
        self.gate = gate
        self._cache: dict[str, tuple[float, list[Candidate]]] = {}
        self._labels: dict[str, dict[str, str]] = {}  # a folded genre or language → a name as written

    async def candidates(self, kind: str) -> list[Candidate]:
        cached = self._cache.get(kind)
        if cached is not None and time.monotonic() - cached[0] < CACHE_S:
            return cached[1]
        ages = await self.gate.rated_ages()
        async with self.database.session() as session:
            rows = (
                await session.execute(
                    select(
                        MediaObject.id,
                        MediaObject.title,
                        MediaObject.year,
                        MediaObject.effective["genres"],
                        MediaObject.effective["rating"],
                        ObjectMetadata.data["genres"],
                        ObjectMetadata.data["countries"],
                        ObjectMetadata.data["languages"],
                        cast(ObjectMetadata.data["vote_average"].astext, Float),
                        cast(ObjectMetadata.data["runtime_min"].astext, Integer),
                        cast(ObjectMetadata.data["seasons"].astext, Integer),
                    )
                    .outerjoin(
                        ObjectMetadata,
                        (ObjectMetadata.object_id == MediaObject.id) & (ObjectMetadata.status == "found"),
                    )
                    .where(
                        MediaObject.kind == kind,
                        MediaObject.status == "active",
                        MediaObject.parent_id.is_(None),
                        MediaObject.merged_into.is_(None),
                        MediaObject.available.is_(True),
                    )
                )
            ).all()
            tags: dict[UUID, list[str]] = {}
            for object_id, value in await session.execute(
                select(ObjectTag.object_id, ObjectTag.value)
                .join(MediaObject, MediaObject.id == ObjectTag.object_id)
                .where(ObjectTag.tag_kind == "genre", MediaObject.kind == kind)
            ):
                tags.setdefault(object_id, []).append(value)
        out = []
        labels: dict[str, str] = {}
        for row in rows:
            object_id, title, year, own_genres, own_rating, genres, countries, languages, average = row[:9]
            runtime, seasons = row[9], row[10]
            names = [*_strings(own_genres), *_strings(genres), *tags.get(object_id, [])]
            for name in names:
                for key in genre_keys([name]):
                    labels.setdefault(key, name.strip() if len(genre_keys([name])) == 1 else key.capitalize())
            for name in _strings(languages):
                labels.setdefault(fold(name), name.strip())
            rating = average or _number(own_rating)
            out.append(
                Candidate(
                    id=object_id,
                    title=title,
                    year=year,
                    genres=genre_keys(names),
                    countries=frozenset(c.upper() for c in _strings(countries)),
                    languages=frozenset(fold(v) for v in _strings(languages)),
                    rating=round(float(rating), 1) if rating is not None else None,
                    runtime=runtime if runtime and runtime > 0 else None,
                    seasons=seasons if seasons and seasons > 0 else None,
                    age=ages.get(object_id),
                )
            )
        self._cache[kind] = (time.monotonic(), out)
        self._labels[kind] = labels
        return out

    async def facets(self, kind: str) -> dict[str, Any]:
        """The values the filters may offer for this kind: genres, countries, languages (most common first)
        and the span of years."""
        found = await self.candidates(kind)
        genres: Counter[str] = Counter(g for c in found for g in c.genres)
        countries: Counter[str] = Counter(x for c in found for x in c.countries)
        languages: Counter[str] = Counter(x for c in found for x in c.languages)
        years = [c.year for c in found if c.year]
        labels = self._labels.get(kind, {})

        def options(counted: Counter[str], limit: int) -> list[dict[str, str]]:
            return [{"key": k, "label": labels.get(k, k.capitalize())} for k, _ in counted.most_common(limit)]

        return {
            "total": len(found),
            "genres": options(genres, 60),
            "countries": [c for c, _ in countries.most_common(40)],
            "languages": options(languages, 30),
            "year_min": min(years) if years else None,
            "year_max": max(years) if years else None,
        }

    async def seen_by_all(self, kind: str, users: Iterable[UUID], titles: Iterable[UUID]) -> set[UUID]:
        """The titles every one of ``users`` has seen: a film finished; a series whose every known episode
        was finished."""
        users, titles = list(set(users)), list(set(titles))
        if not users or not titles:
            return set()
        async with self.database.session() as session:
            if kind == "movie":
                rows = await session.execute(
                    select(UserProgress.object_id, func.count(func.distinct(UserProgress.user_id)))
                    .where(
                        UserProgress.object_id.in_(titles),
                        UserProgress.user_id.in_(users),
                        UserProgress.state == "finished",
                    )
                    .group_by(UserProgress.object_id)
                )
                return {object_id for object_id, count in rows.all() if count == len(users)}
            season, episode = aliased(MediaObject), aliased(MediaObject)
            totals: dict[UUID, int] = {
                series_id: count
                for series_id, count in (
                    await session.execute(
                        select(season.parent_id, func.count(episode.id))
                        .join(episode, episode.parent_id == season.id)
                        .where(season.parent_id.in_(titles), episode.status == "active")
                        .group_by(season.parent_id)
                    )
                ).all()
                if series_id is not None
            }
            done = await session.execute(
                select(season.parent_id, UserProgress.user_id, func.count())
                .join(episode, episode.parent_id == season.id)
                .join(UserProgress, UserProgress.object_id == episode.id)
                .where(
                    season.parent_id.in_(titles),
                    UserProgress.user_id.in_(users),
                    UserProgress.state == "finished",
                )
                .group_by(season.parent_id, UserProgress.user_id)
            )
            finished: Counter[UUID] = Counter()
            for series_id, _user, count in done.all():
                if totals.get(series_id) and count >= totals[series_id]:
                    finished[series_id] += 1
            return {series_id for series_id, count in finished.items() if count == len(users)}


def _strings(raw: Any) -> list[str]:
    if isinstance(raw, str):
        return [raw]
    return [str(v) for v in raw if isinstance(v, str)] if isinstance(raw, list) else []


def _number(raw: Any) -> float | None:
    try:
        return float(raw) if raw is not None and not isinstance(raw, bool) else None
    except (TypeError, ValueError):
        return None
