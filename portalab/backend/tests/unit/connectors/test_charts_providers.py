"""Issue 549 — the databases' lists: TMDB's films and series, Hardcover's books (told in the member's language
when an edition has it), IGDB's games; each list asked as the database tells it, its answer mapped to
ranked works, a list or a season it does not tell answered with none."""

from collections.abc import Mapping
from datetime import UTC, date, datetime
from typing import Any

from portalab.connectors.hardcover import image_ref as hardcover_image
from portalab.connectors.hardcover.charts import HardcoverCharts
from portalab.connectors.igdb import image_ref as igdb_image
from portalab.connectors.igdb.charts import IgdbCharts, body
from portalab.connectors.tmdb.charts import TmdbCharts, map_results, query


def test_tmdb_asks_each_list_as_it_tells_it() -> None:
    today = date(2026, 12, 6)
    assert query("movie", "trending", None, today) == ("/3/trending/movie/week", {})
    assert query("series", "popular", None, today) == ("/3/discover/tv", {"sort_by": "vote_count.desc"})
    path, params = query("series", "timeless", None, today) or ("", {})
    assert path == "/3/discover/tv" and params["first_air_date.lte"] == "2001-12-31"
    _, params = query("movie", "theme", "christmas", today) or ("", {})
    assert params["with_keywords"] == "207317"
    assert query("movie", "theme", "easter", today) is None
    assert query("book", "trending", None, today) is None


def test_tmdb_s_answer_as_ranked_works() -> None:
    document = {
        "results": [
            {"id": 771, "title": "Maman, j'ai raté l'avion !", "original_title": "Home Alone",
             "release_date": "1990-11-16", "poster_path": "/home.jpg"},
            {"id": 1, "name": "", "poster_path": "/x.jpg"},  # no name: left out
            {"id": "2", "title": "Not an id"},
            {"id": 84773, "name": "Les Anneaux de pouvoir", "first_air_date": "2022-09-01",
             "poster_path": "https://elsewhere/x.jpg"},
        ]
    }  # fmt: skip
    first, second = map_results(document, "movie")
    assert (first.title, first.year, first.ids, first.image, first.titles) == (
        "Maman, j'ai raté l'avion !", 1990, {"tmdb": "771"}, "/home.jpg", ("Home Alone",),
    )  # fmt: skip
    assert second.image is None  # only TMDB's own image paths
    assert map_results({"status": "nope"}, "movie") == []


class _Tmdb:
    def __init__(self) -> None:
        self.asked: list[tuple[str, dict[str, Any]]] = []

    async def get_json(self, service: Any, path: str, **params: Any) -> Any:
        self.asked.append((path, params))
        return {
            "results": [
                {"id": 7 + params["page"], "title": f"Page {params['page']}"},
                {"id": 8, "title": "Twice"},
            ]
        }


async def test_tmdb_s_two_pages_once_each_work() -> None:
    tmdb = _Tmdb()
    entries = await TmdbCharts(tmdb, None, lambda language: "fr-FR").chart("movie", "popular", "fr")  # type: ignore[arg-type]
    assert [e.title for e in entries] == ["Page 1", "Page 2"]  # a work twice told once
    assert [p["page"] for _, p in tmdb.asked] == [1, 2] and tmdb.asked[0][1]["language"] == "fr-FR"
    assert await TmdbCharts(tmdb, None, str).chart("movie", "theme", "fr", "easter") == []  # type: ignore[arg-type]


class _Hardcover:
    def __init__(self) -> None:
        self.asked: list[tuple[str, Mapping[str, Any]]] = []

    async def graphql(self, service: Any, document: str, variables: Mapping[str, Any]) -> Mapping[str, Any]:
        self.asked.append((document.split("(")[0].split()[-1], variables))
        if "books_trending" in document:
            return {"books_trending": {"ids": [999596, 312460, 5]}}
        if "editions" in document:
            return {"editions": [{"book_id": 999596, "title": "Un chant de Noël"},
                                 {"book_id": 999596, "title": "Cantique de Noël"}]}  # fmt: skip
        return {
            "books": [
                {"id": 312460, "title": "Dune", "release_year": 1965, "image": {"url": "https://elsewhere/x.jpg"},
                 "contributions": [{"contribution": None, "author": {"name": "Frank Herbert"}}]},
                {"id": 999596, "title": "A Christmas Carol", "release_year": 1843,
                 "image": {"url": "https://assets.hardcover.app/edition/1/carol.jpg"},
                 "contributions": [{"contribution": "Illustrator", "author": {"name": "John Leech"}},
                                   {"contribution": None, "author": {"name": "Charles Dickens"}}]},
            ]
        }  # fmt: skip


async def test_hardcover_s_trending_in_its_order_and_in_french() -> None:
    hardcover = _Hardcover()
    entries = await HardcoverCharts(hardcover, None, hardcover_image).chart("book", "trending", "fr")  # type: ignore[arg-type]
    carol, dune = entries  # in the trending list's order; an id it no longer has left out
    assert (carol.title, carol.titles, carol.creators) == (
        "Un chant de Noël", ("A Christmas Carol",), ("Charles Dickens",)  # its most held French edition
    )  # fmt: skip
    assert carol.image == "/edition/1/carol.jpg" and dune.image is None  # Hardcover's own host only
    assert (dune.title, dune.titles, dune.ids) == ("Dune", (), {"hardcover": "312460"})
    assert hardcover.asked[-1][1]["language"] == "fr"


async def test_hardcover_s_other_lists() -> None:
    hardcover = _Hardcover()
    charts = HardcoverCharts(hardcover, None, hardcover_image)  # type: ignore[arg-type]
    await charts.chart("book", "theme", "en", "christmas")
    assert hardcover.asked == [("Tagged", {"limit": 40, "tag": "Christmas"})]  # no titles asked in English
    await charts.chart("book", "timeless", "en")
    assert hardcover.asked[-1][1]["year"] <= datetime.now(UTC).year - 30
    assert await charts.chart("book", "theme", "en", "easter") == []
    assert await charts.chart("movie", "popular", "en") == []


def test_igdb_asks_each_list_as_it_tells_it() -> None:
    now = datetime(2026, 12, 6, tzinfo=UTC)
    assert "sort total_rating_count desc; limit 200;" in (body("popular", None, now) or "")
    timeless = body("timeless", None, now) or ""
    assert f"first_release_date < {int(datetime(2006, 12, 6, tzinfo=UTC).timestamp())}" in timeless
    assert "keywords = (832)" in (body("theme", "christmas", now) or "")
    assert body("theme", "summer", now) is None and body("trending", None, now) is None


class _Igdb:
    def __init__(self) -> None:
        self.asked: list[tuple[str, str]] = []

    async def query(self, service: Any, endpoint: str, text: str) -> Any:
        self.asked.append((endpoint, text))
        if endpoint == "popularity_primitives":
            return [{"game_id": 1020, "value": 0.6}, {"game_id": 17269, "value": 0.7}, {"game_id": "x"}]
        return [
            {"id": 17269, "name": "Roblox", "first_release_date": 1157068800,
             "cover": {"image_id": "cociyw"}},
            {"id": 1020, "name": "Grand Theft Auto V", "cover": {"image_id": "../bad"},
             "involved_companies": [{"developer": True, "company": {"name": "Rockstar North"}},
                                    {"developer": False, "company": {"name": "Rockstar Games"}}]},
        ]  # fmt: skip


async def test_igdb_s_trending_in_its_order() -> None:
    igdb = _Igdb()
    gta, roblox = await IgdbCharts(igdb, None, igdb_image).chart("game", "trending", "fr")  # type: ignore[arg-type]
    assert (gta.title, gta.creators, gta.image, gta.year) == (
        "Grand Theft Auto V",
        ("Rockstar North",),
        None,
        None,
    )
    assert (roblox.ids, roblox.image, roblox.year) == ({"igdb": "17269"}, "cociyw", 2006)
    assert "where id = (1020,17269)" in igdb.asked[1][1]
    assert await IgdbCharts(igdb, None, igdb_image).chart("book", "popular", "fr") == []  # type: ignore[arg-type]
