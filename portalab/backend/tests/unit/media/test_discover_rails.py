"""Issue 629 — « Discover » not the same on every visit: a list's rail drawn from the whole list and shuffled
a little (what the member saw last), the streaming platforms' lists, and the rails made for the member —
what they follow, the sagas they started, a console's best games, the genre of the moment and what is
popular here, what to see again — each only with enough titles they have not seen."""

import random
from collections import Counter
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid4

from portalab.capabilities.media import ChartEntry, streaming_theme
from portalab.connectors.tmdb.charts import query
from portalab.modules.media.discovery.charts import Placed, vary
from portalab.modules.media.discovery.rails import Rail, Server, compose
from portalab.modules.media.feed import Followed
from portalab.modules.media.taste.features import Index, Trait, Work
from portalab.modules.media.taste.service import Taste

NOW = datetime(2026, 12, 15, 12, tzinfo=UTC)


# --- the lists' rails ---------------------------------------------------------------------------------------
def _placed(n: int, held: int) -> list[Placed]:
    out = []
    for i in range(n):
        entry = ChartEntry("movie", f"Film {i}", {"tmdb": str(i)})
        out.append(Placed(entry, "tmdb", uuid4(), True) if i < held else Placed(entry, "tmdb"))
    return out


def test_a_rail_is_drawn_from_the_whole_list_the_seen_last() -> None:
    placed = _placed(40, held=10)
    seen = {p.object_id for p in placed[:2] if p.object_id is not None}
    rail = vary(placed, "zoe:2026-12-15:3:popular:movie:", seen, 24)
    assert len(rail) == 24
    # the library's titles first (not the seen ones), then the others — the seen ones last
    assert all(p.object_id is not None and p.object_id not in seen for p in rail[:8])
    assert all(p.object_id is None for p in rail[8:24])
    whole = vary(placed, "zoe:2026-12-15:3:popular:movie:", seen, 40)
    assert [p.object_id for p in whole[-2:]] and {p.object_id for p in whole[-2:]} == seen
    # the same within a visit, another later
    assert vary(placed, "zoe:2026-12-15:3:popular:movie:", seen, 24) == rail
    later = [vary(placed, f"zoe:2026-12-15:{slot}:popular:movie:", seen, 24) for slot in range(4, 10)]
    assert any([p.entry.title for p in other] != [p.entry.title for p in rail] for other in later)


def test_a_rail_keeps_its_first_titles_likelier_first() -> None:
    placed = _placed(40, held=0)
    firsts = Counter(vary(placed, f"seed-{n}", set(), 24)[0].entry.title for n in range(200))
    tops = sum(count for title, count in firsts.items() if int(title.split()[1]) < 12)
    assert tops > 150  # the top of the list still leads, most of the time


def test_a_streaming_platforms_list() -> None:
    assert streaming_theme("netflix:FR") == ("8", "FR")
    assert streaming_theme("max:US") == ("1899", "US")
    for wrong in (None, "", "netflix", "netflix:fr", "netflix:FRA", "hulu:US", "netflix:É1"):
        assert streaming_theme(wrong) is None
    path, params = query("series", "provider", "canal:FR", date(2026, 12, 15)) or ("", {})
    assert path == "/3/discover/tv"
    assert params["with_watch_providers"] == "381" and params["watch_region"] == "FR"
    assert params["sort_by"] == "popularity.desc"
    assert query("movie", "provider", "nope:FR", date(2026, 12, 15)) is None
    assert query("book", "provider", "netflix:FR", date(2026, 12, 15)) is None


# --- the rails made for the member --------------------------------------------------------------------------
class _Library:
    def __init__(self) -> None:
        self.works: dict[UUID, Work] = {}
        self.labels: dict[Trait, str] = {}
        self.ids: dict[str, UUID] = {}

    def add(
        self, title: str, kind: str = "movie", *, year: int = 2000, quality: float = 7.0, **traits: object
    ) -> UUID:
        work = Work(uuid4(), kind, title, year, True, quality, 100)
        for role, names in traits.items():
            for name in names if isinstance(names, list | tuple) else [names]:
                key = str(name).casefold().replace("-", " ")
                trait = (role, key)
                work.traits.add(trait)
                self.labels.setdefault(trait, str(name))
        self.works[work.id] = work
        self.ids[title] = work.id
        return work.id

    def index(self) -> Index:
        return Index(self.works, self.labels, {}, Counter())


def _taste(
    weights: dict[UUID, float] | None = None,
    *,
    last: dict[UUID, datetime] | None = None,
    verdicts: dict[UUID, str] | None = None,
    interests: list[str] | None = None,
) -> Taste:
    weights = weights or {}
    return Taste(
        weights=weights,
        verdicts=verdicts or {},
        known=set(weights) | set(verdicts or {}),
        affinity={},
        support={},
        opposed=Counter(),
        families=set(),
        interests=interests or [],
        last=last or {},
    )


def _rails(
    library: _Library, taste: Taste, follows: list[Followed] | None = None, **kw: object
) -> list[Rail]:
    server = kw.pop("server", Server())
    assert isinstance(server, Server)
    return compose(
        library.index(),
        taste,
        follows or [],
        server,
        kind=kw.pop("kind", None),  # type: ignore[arg-type]
        rng=random.Random(7),  # noqa: S311
        now=NOW,
        hidden=kw.pop("hidden", frozenset()),  # type: ignore[arg-type]
    )


def _follow(kind: str, ref: str, label: str | None = None) -> Followed:
    return Followed(kind, ref, label or ref, NOW)  # type: ignore[arg-type]


def test_a_followed_person_only_with_enough_titles_not_seen() -> None:
    library = _Library()
    for n, title in enumerate(("Inception", "Interstellar", "Tenet", "Dunkerque")):
        library.add(title, year=2010 + n, director="Christopher Nolan", genre="Science-Fiction")
    library.add("Love Actually", genre="Romance")
    seen = _taste({library.ids["Inception"]: 1.0})
    rails = _rails(library, seen, [_follow("person", "Christopher Nolan")])
    nolan = next(r for r in rails if r.type == "person")
    assert (nolan.key, nolan.name, nolan.slot) == ("person:christopher nolan", "Christopher Nolan", "top")
    assert {p.work.title for p in nolan.picks} == {"Interstellar", "Tenet", "Dunkerque"}  # never what I saw
    # two not seen: too few for a rail
    seen = _taste({library.ids["Inception"]: 1.0, library.ids["Tenet"]: 1.0})
    assert not [
        r for r in _rails(library, seen, [_follow("person", "Christopher Nolan")]) if r.type == "person"
    ]
    # of one kind only; a title kept from the profile (its age rating) is not told
    assert not [r for r in _rails(library, _taste(), [_follow("person", "Christopher Nolan")], kind="book")]
    hidden = frozenset({library.ids["Interstellar"], library.ids["Tenet"]})
    assert not [
        r
        for r in _rails(library, _taste(), [_follow("person", "Christopher Nolan")], hidden=hidden)
        if r.type == "person"
    ]


def test_a_followed_title_s_saga_and_a_followed_genre() -> None:
    library = _Library()
    first = library.add("La Communauté de l'anneau", year=2001, saga="Le Seigneur des anneaux")
    library.add("Le Retour du roi", year=2003, saga="Le Seigneur des anneaux")
    library.add("Les Deux Tours", year=2002, saga="Le Seigneur des anneaux")
    for n in range(4):
        library.add(f"Western {n}", genre="western")
    rails = _rails(
        library, _taste(), [_follow("title", str(first), "La Communauté"), _follow("genre", "Western")]
    )
    saga = next(r for r in rails if r.type == "title")
    assert saga.name == "Le Seigneur des anneaux"
    assert [p.work.title for p in saga.picks] == ["Les Deux Tours", "Le Retour du roi"]  # in its order
    western = next(r for r in rails if r.type == "genre")
    assert western.name == "Western" and len(western.picks) == 4


def test_a_saga_started_and_what_is_left_of_it() -> None:
    library = _Library()
    one = library.add("Harry Potter à l'école des sorciers", year=2001, saga="Harry Potter")
    library.add("Harry Potter et la Chambre des secrets", year=2002, saga="Harry Potter")
    library.add("Harry Potter et le Prisonnier d'Azkaban", year=2004, saga="Harry Potter")
    library.add("Matrix", year=1999, saga="Matrix")
    library.add("Matrix Reloaded", year=2003, saga="Matrix")
    rails = _rails(library, _taste({one: 1.0}))
    assert [(r.type, r.name) for r in rails if r.slot == "top"] == [("saga", "Harry Potter")]
    assert [p.work.year for p in rails[0].picks] == [2002, 2004]
    # glanced at only: not started
    assert not [r for r in _rails(library, _taste({one: 0.2})) if r.type == "saga"]


def test_a_console_s_best_games() -> None:
    library = _Library()
    for n in range(5):
        library.add(f"Jeu GBA {n}", "game", quality=6 + n / 2, platform="Game Boy Advance")
    library.add("Jeu NES", "game", platform="NES")
    rails = _rails(library, _taste())
    console = next(r for r in rails if r.type == "platform")
    assert console.name == "Game Boy Advance" and console.slot == "middle" and len(console.picks) == 5
    # no games in my interests: none
    assert not [r for r in _rails(library, _taste(interests=["movies"])) if r.type == "platform"]


def test_popular_here_and_the_genre_of_the_moment() -> None:
    library = _Library()
    films = [library.add(f"SF {n}", genre="Science-Fiction") for n in range(5)]
    alone = library.add("Vu par un seul", genre="Drame")
    zoe, alex, leo = uuid4(), uuid4(), uuid4()
    server = Server(
        members={films[0]: 3, films[1]: 2, films[2]: 2, alone: 1},
        plays={films[0]: 9, films[1]: 2, films[2]: 4, alone: 30},
        recent={films[0]: {zoe, alex}, films[1]: {leo}, alone: {zoe}},
    )
    taste = _taste({films[0]: 1.0})
    rails = _rails(library, taste, server=server)
    here = next(r for r in rails if r.type == "server")
    # two members at least (nobody's own viewing told); what I saw last
    assert [p.work.title for p in here.picks] == ["SF 2", "SF 1", "SF 0"]
    hot = next(r for r in rails if r.type == "hot")
    assert hot.name == "scifi" and {p.work.title for p in hot.picks} == {"SF 1", "SF 2", "SF 3", "SF 4"}
    # one member alone does not make a genre of the moment
    lonely = Server(members={}, plays={}, recent={alone: {zoe}})
    assert not [r for r in _rails(library, taste, server=lonely) if r.type in ("hot", "server")]


def test_to_see_again_what_i_loved_long_ago() -> None:
    library = _Library()
    old = [library.add(f"Favori {n}", quality=8.0) for n in range(4)]
    recent = library.add("Vu hier", quality=9.0)
    meh = library.add("Bof", quality=8.0)
    weights = {**dict.fromkeys(old, 1.2), recent: 1.2, meh: 0.4}
    last = {**dict.fromkeys(old, NOW - timedelta(days=400)), recent: NOW - timedelta(days=1)}
    last[meh] = NOW - timedelta(days=400)
    rails = _rails(library, _taste(weights, last=last))
    again = next(r for r in rails if r.type == "rewatch")
    assert again.slot == "bottom" and {p.work.title for p in again.picks} == {f"Favori {n}" for n in range(4)}
    # one disliked since: not offered again — and then too few
    disliked = _taste(weights, last=last, verdicts={old[0]: "dislike"})
    assert not [r for r in _rails(library, disliked) if r.type == "rewatch"]


def test_the_rails_change_with_the_visit() -> None:
    library = _Library()
    for person in ("Nolan", "Villeneuve", "Fincher", "Scott", "Spielberg"):
        for n in range(3):
            library.add(f"{person} {n}", director=person)
    follows = [_follow("person", p) for p in ("Nolan", "Villeneuve", "Fincher", "Scott", "Spielberg")]
    told = {
        tuple(
            r.key
            for r in compose(
                library.index(),
                _taste(),
                follows,
                Server(),
                kind=None,
                rng=random.Random(seed),  # noqa: S311
                now=NOW,
            )
        )
        for seed in range(12)
    }
    assert len(told) > 1 and all(len(keys) == 3 for keys in told)  # three of my follows, not always the same
