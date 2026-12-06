"""Issue 549: IGDB's lists of games — what its visitors are playing now, the most rated of all times, the
timeless (the best rated, a ratings floor, 20 years old and more) and a season's (its keywords, a theme).
Popular and timeless lists are long: a retro library holds many of their games."""

from collections.abc import Mapping, Sequence
from datetime import UTC, datetime
from typing import Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import ChartEntry

PLAYING = 3  # IGDB's popularity type « Playing »
# a main game, a standalone expansion, a remake, a remaster, an expanded game, a port
TYPES = "(0,4,8,9,10,11)"
AGE = 20  # a timeless game's years at least
RATED = "total_rating_count"
_FIELDS = "fields id, name, first_release_date, cover.image_id, involved_companies.developer,"
_FIELDS += " involved_companies.company.name;"
# a season: IGDB keywords (« christmas », « halloween ») or a theme (« Romance »)
SEASONS = {"christmas": "keywords = (832)", "halloween": "keywords = (1207)", "valentine": "themes = (44)"}


def body(name: str, theme: str | None, now: datetime) -> str | None:
    """The Apicalypse query on ``games`` of one list — ``None``: a list IGDB does not tell (or ``trending``,
    asked of its popularity first)."""
    kept = f"version_parent = null & game_type = {TYPES}"
    if name == "popular":
        return f"{_FIELDS} where {kept} & total_rating_count != null; sort {RATED} desc; limit 200;"
    if name == "timeless":
        before = int(now.replace(year=now.year - AGE).timestamp())
        return (
            f"{_FIELDS} where {kept} & total_rating_count > 300 & total_rating > 85"
            f" & first_release_date < {before}; sort total_rating desc; limit 200;"
        )
    if name == "theme" and theme in SEASONS:
        return (
            f"{_FIELDS} where {kept} & {SEASONS[theme]} & total_rating_count > 5;"
            " sort total_rating_count desc; limit 100;"
        )
    return None


def map_games(games: Any, image_ref: Any) -> list[ChartEntry]:
    out: list[ChartEntry] = []
    for game in games if isinstance(games, list) else []:
        if not isinstance(game, Mapping) or not isinstance(game.get("id"), int):
            continue
        name = game.get("name")
        if not isinstance(name, str) or not name.strip():
            continue
        released = game.get("first_release_date")
        year = (
            datetime.fromtimestamp(released, UTC).year
            if isinstance(released, int) and not isinstance(released, bool) and released > 0
            else None
        )
        studios = tuple(
            dict.fromkeys(
                str(c["company"]["name"])[:120]
                for c in game.get("involved_companies") or []
                if isinstance(c, Mapping)
                and c.get("developer")
                and isinstance(c.get("company"), Mapping)
                and c["company"].get("name")
            )
        )[:2]
        out.append(
            ChartEntry(
                kind="game",
                title=name.strip()[:300],
                ids={"igdb": str(game["id"])},
                year=year,
                image=image_ref(game.get("cover")),
                creators=studios,
            )
        )
    return out


class IgdbCharts:
    def __init__(self, connector: Any, service: ServiceHandle, image_ref: Any) -> None:
        self.connector, self.service, self.image_ref = connector, service, image_ref

    def kinds(self) -> Sequence[str]:
        return ("game",)

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        if kind != "game":
            return []
        if name == "trending":
            primitives = await self.connector.query(
                self.service,
                "popularity_primitives",
                f"fields game_id, value; where popularity_type = {PLAYING}; sort value desc; limit 40;",
            )
            ids = [
                p["game_id"]
                for p in primitives or []
                if isinstance(p, Mapping) and isinstance(p.get("game_id"), int)
            ]
            if not ids:
                return []
            games = await self.connector.query(
                self.service, "games", f"{_FIELDS} where id = ({','.join(map(str, ids))}); limit {len(ids)};"
            )
            by_id = {g.get("id"): g for g in games or [] if isinstance(g, Mapping)}
            return map_games([by_id[i] for i in ids if i in by_id], self.image_ref)  # in the list's order
        query = body(name, theme, datetime.now(UTC))
        if query is None:
            return []
        return map_games(await self.connector.query(self.service, "games", query), self.image_ref)
