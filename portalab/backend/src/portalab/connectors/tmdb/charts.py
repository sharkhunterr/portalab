"""Issue 549: TMDB's lists of films and series — the week's trending, the best known of all times (the most
voted), the timeless (the best rated, a vote floor, 25 years old and more) and a season's (TMDB keywords);
issue 629: the most popular on a streaming platform in a country (its watch providers)."""

import asyncio
from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime
from typing import Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import ChartEntry, streaming_theme

# a season's TMDB keywords (``/search/keyword``)
KEYWORDS = {"christmas": "207317", "halloween": "3335", "valentine": "160404", "summer": "13088"}
PAGES = 2  # 40 titles a list
AGE = 25  # a timeless title's years at least


def query(kind: str, name: str, theme: str | None, today: date) -> tuple[str, dict[str, Any]] | None:
    """The TMDB path and parameters of one list of one kind — ``None``: a list TMDB does not tell."""
    media = "movie" if kind == "movie" else "tv"
    if kind not in ("movie", "series"):
        return None
    if name == "trending":
        return f"/3/trending/{media}/week", {}
    if name == "popular":
        return f"/3/discover/{media}", {"sort_by": "vote_count.desc"}
    if name == "timeless":
        released = "primary_release_date.lte" if media == "movie" else "first_air_date.lte"
        return f"/3/discover/{media}", {
            "sort_by": "vote_average.desc",
            "vote_count.gte": 3000 if media == "movie" else 800,
            released: f"{today.year - AGE}-12-31",
        }
    if name == "provider" and (platform := streaming_theme(theme)) is not None:
        return f"/3/discover/{media}", {
            "with_watch_providers": platform[0],
            "watch_region": platform[1],
            "with_watch_monetization_types": "flatrate",
            "sort_by": "popularity.desc",
            "vote_count.gte": 20 if media == "movie" else 5,
        }
    if name == "theme" and theme in KEYWORDS:
        return f"/3/discover/{media}", {
            "with_keywords": KEYWORDS[theme],
            "sort_by": "popularity.desc",
            "vote_count.gte": 50 if media == "movie" else 10,
        }
    return None


def map_results(document: Any, kind: str) -> list[ChartEntry]:
    results = document.get("results") if isinstance(document, Mapping) else None
    out: list[ChartEntry] = []
    for item in results if isinstance(results, list) else []:
        if not isinstance(item, Mapping) or not isinstance(item.get("id"), int):
            continue
        title = item.get("title") or item.get("name")
        if not isinstance(title, str) or not title.strip():
            continue
        day = str(item.get("release_date") or item.get("first_air_date") or "")
        original = item.get("original_title") or item.get("original_name")
        poster = item.get("poster_path")
        out.append(
            ChartEntry(
                kind=kind,
                title=title.strip()[:300],
                ids={"tmdb": str(item["id"])},
                year=int(day[:4]) if day[:4].isdigit() else None,
                image=poster if isinstance(poster, str) and poster.startswith("/") else None,
                titles=(str(original)[:300],) if isinstance(original, str) and original != title else (),
            )
        )
    return out


class TmdbCharts:
    def __init__(self, connector: Any, service: ServiceHandle, language: Any) -> None:
        self.connector, self.service, self._language = connector, service, language

    def kinds(self) -> Sequence[str]:
        return ("movie", "series")

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        asked = query(kind, name, theme, datetime.now(UTC).date())
        if asked is None:
            return []
        path, params = asked
        out: list[ChartEntry] = []
        seen: set[str] = set()
        told = self._language(language)
        documents = await asyncio.gather(
            *(
                self.connector.get_json(self.service, path, language=told, page=page, **params)
                for page in range(1, PAGES + 1)
            )
        )
        for document in documents:  # in the pages' order
            for entry in map_results(document, kind):
                if entry.ids["tmdb"] not in seen:
                    seen.add(entry.ids["tmdb"])
                    out.append(entry)
        return out
