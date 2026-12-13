"""Issue 620: « Discover »'s genres — one vocabulary over every kind of works.

The libraries name genres their own way and in their own language: TMDB « Comédie » or « Action & Adventure »,
Grimmory « Bande Dessinée », RomM « Shoot'em Up / Vertical » — and RomM files a game's platform among its
genres (« Atari 2600 »). A genre here is one of the names below (« comedy »: « Comédie », « Comedy »,
« Humour »…), each name of the library read in parts (« Science-Fiction & Fantastique » is two); what is
none of them (a platform, a shelf) is no genre. A genre's tile tells how many titles it has, of which kinds,
and a few of its best known posters — of every kind in turn."""

import random
import re
import time
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import Float, Integer, String, case, cast, column, func, select, values

from portalab.core.db import Database
from portalab.core.time import utc_now
from portalab.modules.media.matching import fold
from portalab.modules.media.models import Image, MediaObject, ObjectMetadata, ObjectTag
from portalab.modules.media.restrictions import excluded
from portalab.modules.media.taste.features import not_a_game

# a genre's names, as the libraries spell them (folded when read)
CANON: dict[str, tuple[str, ...]] = {
    "action": ("action",),
    "adventure": ("aventure", "adventure"),
    "comedy": ("comédie", "comedie", "comedy", "humour", "humor", "humor & comedy"),
    "drama": ("drame", "drama"),
    "thriller": ("thriller", "mystery thriller", "suspense"),
    "crime": ("crime", "policier", "polar", "roman policier", "detective"),
    "mystery": ("mystère", "mystere", "mystery"),
    "horror": ("horreur", "horror", "épouvante"),
    "scifi": ("science-fiction", "science fiction", "sci-fi", "sci fi", "sf"),
    "fantasy": ("fantastique", "fantasy"),
    "animation": ("animation",),
    "family": (
        "familial",
        "family",
        "kids",
        "jeunesse",
        "children",
        "childrens",
        "enfants",
        "juvenile fiction",
    ),
    "romance": ("romance", "romantique"),
    "history": ("histoire", "history", "historical", "historique", "roman historique", "historical fiction"),
    "war": ("guerre", "war", "war & politics"),
    "biography": ("biographie", "biography", "biographies", "memoir"),
    "documentary": ("documentaire", "documentary"),
    "music": ("musique", "music", "musical", "comédie musicale"),
    "western": ("western",),
    "comics": (
        "comics",
        "comic book",
        "bande dessinée",
        "bd",
        "roman graphique",
        "graphic novel",
        "graphic novels",
    ),
    "manga": ("manga", "shonen", "shōnen", "seinen", "shojo", "shōjo"),
    "sport": ("sport", "sports"),
    "platform": ("platform", "platformer", "plateforme", "plates-formes"),
    "shooter": ("shooter", "shoot'em up", "shoot 'em up", "shoot them up", "fps"),
    "fighting": ("fighting", "combat", "beat'em up", "beat 'em up", "versus fighting"),
    "racing": ("racing", "course", "driving"),
    "puzzle": ("puzzle", "réflexion", "reflexion", "thinking"),
    "rpg": ("role-playing (rpg)", "role playing game", "role-playing", "rpg", "jeu de rôle"),
    "strategy": (
        "strategy",
        "stratégie",
        "turn-based strategy (tbs)",
        "real time strategy (rts)",
        "tactical",
    ),
    "simulation": ("simulator", "simulation"),
    "arcade": ("arcade",),
}
ALIASES: dict[str, str] = {fold(name): key for key, names in CANON.items() for name in names}
KINDS = ("movie", "series", "book", "audiobook", "game")
FAMILY = {"movie": "video", "series": "video", "book": "books", "audiobook": "books", "game": "games"}
SHOWN = 4  # a tile's posters
DRAWN = 8  # a kind's best known titles a tile's posters are drawn from, in turn day after day
READ = 30  # a kind's titles read to find them (a series' volumes kept to one)
# a game's name that is no poster of a genre: a homebrew, an unlicensed cartridge, a compilation
_NOT_SHOWN = re.compile(r"^\W|\b\d+\s*(?:games?\s*)?in\s*(?:1|one)\b|\bpak\b", re.IGNORECASE)
FEW = 3  # a genre with fewer titles is no tile
KEPT = 600.0  # the library's genre names, read again after ten minutes
_PARTS = re.compile(r"\s*&\s*|\s*/\s*|,\s*|\s+(?:et|and)\s+", re.IGNORECASE)


def keys_of(value: str) -> set[str]:
    """The genres one name of a library tells: « Action & Adventure » two, « Atari 2600 » none."""
    whole = ALIASES.get(fold(value))
    if whole:
        return {whole}
    return {key for part in _PARTS.split(value) if (key := ALIASES.get(fold(part)))}


@dataclass(slots=True)
class Shown:
    id: UUID
    kind: str
    title: str
    image_id: UUID


@dataclass(slots=True)
class Tile:
    key: str
    count: int
    kinds: dict[str, int]
    shown: list[Shown] = field(default_factory=list)


class Genres:
    def __init__(self, database: Database) -> None:
        self.database = database
        self._names: tuple[float, dict[str, list[str]]] | None = None
        self._tiles: dict[tuple[str, frozenset[UUID]], tuple[float, list[Tile]]] = {}

    async def names(self, session: Any) -> dict[str, list[str]]:
        """Each genre's names in the library, as ``lower(value)`` reads them."""
        if self._names is not None and time.monotonic() < self._names[0]:
            return self._names[1]
        rows = await session.execute(
            select(func.lower(ObjectTag.value)).where(ObjectTag.tag_kind == "genre").distinct()
        )
        out: dict[str, list[str]] = defaultdict(list)
        for (value,) in rows:
            for key in keys_of(str(value)):
                out[key].append(str(value))
        named = {key: sorted(found) for key, found in out.items()}
        self._names = (time.monotonic() + KEPT, named)
        return named

    async def raw(self, genre: str) -> list[str] | None:
        """A genre's names in the library — ``None``: not one of the genres (a library's own name)."""
        key = genre.strip().lower()
        if key not in CANON:
            return None
        async with self.database.session() as session:
            return (await self.names(session)).get(key, [])

    async def tiles(self, hidden: frozenset[UUID], kind: str | None = None) -> list[Tile]:
        """The genres of the library (of one kind), the most telling first: a genre weighs its share of each
        family's titles (films and series, books and audiobooks, games), so the many games do not drown the
        films. Kept ten minutes per kind and per what a profile may not see."""
        asked = (kind or "", hidden)
        kept = self._tiles.get(asked)
        if kept is not None and time.monotonic() < kept[0]:
            return kept[1]
        tiles = await self._read(hidden, kind)
        if len(self._tiles) > 50:
            self._tiles.clear()
        self._tiles[asked] = (time.monotonic() + KEPT, tiles)
        return tiles

    async def _read(self, hidden: frozenset[UUID], kind: str | None) -> list[Tile]:
        async with self.database.session() as session:
            named = await self.names(session)
            pairs = [(value, key) for key, found in named.items() for value in found]
            if not pairs:
                return []
            table = values(column("name", String), column("key", String), name="genre_names").data(pairs)
            scope: list[Any] = [
                MediaObject.status == "active",
                MediaObject.parent_id.is_(None),
                MediaObject.kind == kind if kind else MediaObject.kind.in_(KINDS),
            ]
            if hidden:
                scope.append(excluded(MediaObject.id, hidden))
            tagged = (
                select(table.c.key, MediaObject.id, MediaObject.kind)
                .select_from(ObjectTag)
                .join(table, table.c.name == func.lower(ObjectTag.value))
                .join(MediaObject, MediaObject.id == ObjectTag.object_id)
                .where(ObjectTag.tag_kind == "genre", *scope)
                .distinct()
                .subquery()
            )
            counted = await session.execute(
                select(tagged.c.key, tagged.c.kind, func.count()).group_by(tagged.c.key, tagged.c.kind)
            )
            kinds: dict[str, dict[str, int]] = defaultdict(dict)
            for key, of, count in counted:
                kinds[key][of] = int(count)
            totals: dict[str, int] = {
                str(of): int(n)
                for of, n in await session.execute(
                    select(MediaObject.kind, func.count()).where(*scope).group_by(MediaObject.kind)
                )
            }
            tiles = [
                Tile(key, sum(by.values()), dict(sorted(by.items(), key=lambda kv: -kv[1])))
                for key, by in kinds.items()
                if sum(by.values()) >= FEW
            ]
            family_totals: dict[str, int] = defaultdict(int)
            for of, n in totals.items():
                family_totals[FAMILY.get(of, of)] += n
            weight: dict[str, float] = {}
            for tile in tiles:
                by_family: dict[str, int] = defaultdict(int)
                for of, n in tile.kinds.items():
                    by_family[FAMILY.get(of, of)] += n
                weight[tile.key] = sum(n / max(1, family_totals[f]) for f, n in by_family.items())
            tiles.sort(key=lambda tile: (-weight[tile.key], tile.key))
            await self._show(session, tiles, tagged)
        return tiles

    @staticmethod
    async def _show(session: Any, tiles: list[Tile], tagged: Any) -> None:
        """A few posters of each genre — its best known titles (the most voted, the best rated), the
        available ones first, a kind after the other."""
        if not tiles:
            return
        votes = cast(ObjectMetadata.data["vote_count"].astext, Integer)
        rating = case(
            (
                func.jsonb_typeof(MediaObject.effective["rating"]) == "number",
                cast(MediaObject.effective["rating"].astext, Float),
            ),
            else_=None,
        )
        known = case((MediaObject.effective["series"].astext.isnot(None), 2), else_=0) + case(
            (MediaObject.effective["overview"].astext.isnot(None), 1), else_=0
        )  # a game: of a franchise (Mario, Sonic…), described
        score = func.coalesce(votes, rating * 100, known)
        rank = (
            func.row_number()
            .over(
                partition_by=(tagged.c.key, tagged.c.kind),
                order_by=(MediaObject.available.desc(), score.desc(), func.md5(cast(MediaObject.id, String))),
            )
            .label("rank")
        )
        ranked = (
            select(
                tagged.c.key,
                MediaObject.id,
                MediaObject.kind,
                MediaObject.title,
                MediaObject.effective["series"].astext.label("series"),
                Image.id.label("image"),
                rank,
            )
            .select_from(tagged)
            .join(MediaObject, MediaObject.id == tagged.c.id)
            .join(Image, (Image.object_id == MediaObject.id) & (Image.role == "poster"))
            .outerjoin(
                ObjectMetadata,
                (ObjectMetadata.object_id == MediaObject.id) & (ObjectMetadata.status == "found"),
            )
            .where(tagged.c.key.in_([tile.key for tile in tiles]))
            .subquery()
        )
        rows = await session.execute(
            select(ranked.c.key, ranked.c.id, ranked.c.kind, ranked.c.title, ranked.c.series, ranked.c.image)
            .where(ranked.c.rank <= READ)
            .order_by(ranked.c.key, ranked.c.kind, ranked.c.rank)
        )
        found: dict[str, dict[str, list[tuple[Shown, str]]]] = defaultdict(lambda: defaultdict(list))
        for key, object_id, of, title, series, image in rows:
            if of == "game" and (not_a_game(title) or _NOT_SHOWN.search(title)):
                continue
            found[key][of].append((Shown(object_id, of, title, image), fold(series or "") or str(object_id)))
        today = utc_now().date().isoformat()
        taken: set[UUID] = set()
        for tile in tiles:  # the first tiles choose first: a title shown once
            queues = []
            for of in tile.kinds:
                seen: set[str] = set()
                drawn = []
                for shown, series in found[tile.key].get(of, []):
                    if shown.id not in taken and series not in seen:
                        seen.add(series)
                        drawn.append(shown)
                drawn = drawn[:DRAWN]
                random.Random(f"{today}:{tile.key}:{of}").shuffle(drawn)  # noqa: S311  # nosec B311 — a display's variety
                queues.append(drawn)
            while len(tile.shown) < SHOWN and any(queues):
                for queue in queues:
                    if queue and len(tile.shown) < SHOWN:
                        shown = queue.pop(0)
                        tile.shown.append(shown)
                        taken.add(shown.id)
