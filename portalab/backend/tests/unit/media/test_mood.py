"""Issue 647 — « Une envie ? »: what the model says of a wish is kept only where the wish says it (no year
range, no length, no platform, no « for the children » it did not say), as the library knows it (its own
genres and platforms); the model's answer is read as a JSON object, bare, fenced or after its thoughts."""

from collections import Counter
from uuid import uuid4

import pytest

from portalab.capabilities.ai import AIError
from portalab.modules.ai.facades.structured import parse_object
from portalab.modules.media.taste.features import Index, Trait, Work
from portalab.modules.media.taste.mood import MoodFinder, said, theme_weights, words


def _work(kind: str, title: str, *traits: Trait, available: bool = True) -> Work:
    return Work(uuid4(), kind, title, 2000, available, 7.0, 100, set(traits))


def _index() -> Index:
    works = [
        _work("movie", "Interstellar", ("genre", "science fiction")),
        _work("movie", "Kuzco", ("genre", "animation"), ("genre", "comedie")),
        _work("game", "Super Mario World", ("genre", "platform"), ("platform", "super nintendo")),
        _work("game", "Mario Kart 8", ("genre", "racing"), ("platform", "nintendo switch")),
        _work("book", "Astérix légionnaire", ("genre", "bande dessinee"), available=False),
    ]
    labels: dict[Trait, str] = {
        ("genre", "science fiction"): "Science-Fiction",
        ("genre", "animation"): "Animation",
        ("genre", "comedie"): "Comédie",
        ("genre", "platform"): "Platform",
        ("genre", "racing"): "Racing",
        ("genre", "bande dessinee"): "Bande dessinée",
        ("platform", "super nintendo"): "Super Nintendo Entertainment System",
        ("platform", "nintendo switch"): "Nintendo Switch",
    }
    return Index({w.id: w for w in works}, labels, {}, Counter())


def _raw(**given: object) -> dict[str, object]:
    raw: dict[str, object] = {
        "kind": "any",
        "kind_quote": None,
        "platform": None,
        "platform_quote": None,
        "genres_wanted": [],
        "genres_excluded": [],
        "max_minutes": None,
        "max_minutes_quote": None,
        "year_from": None,
        "year_to": None,
        "years_quote": None,
        "for_kids": False,
        "rating": None,
        "rating_quote": None,
        "like_titles": [],
        "themes": [],
        "keywords_en": [],
    }
    raw.update(given)
    return raw


def _finder() -> MoodFinder:
    return MoodFinder(None, None, None, None)  # type: ignore[arg-type]  # only its pure parts here


def test_the_library_vocabulary_is_its_available_titles() -> None:
    genres, platforms = MoodFinder.vocabulary(_index())
    assert set(genres["movie"]) == {"Science-Fiction", "Animation", "Comédie"}
    assert genres["book"] == []  # an unavailable title files nothing
    assert set(platforms) == {"Super Nintendo Entertainment System", "Nintendo Switch"}


def test_constraints_are_kept_only_when_the_wish_says_them() -> None:
    index = _index()
    wish = "quelque chose comme Interstellar, de la science-fiction qui fait réfléchir"
    criteria = _finder().read_criteria(
        _raw(
            kind="movie",
            kind_quote="film",  # not in the wish
            genres_wanted=["Science-Fiction", "Policier"],  # « Policier »: not a genre of the library
            year_from=2010,
            year_to=2020,
            years_quote="science-fiction",  # words of the wish, but no years in them
            max_minutes=100,
            max_minutes_quote="pas trop long",  # not in the wish
            like_titles=["Interstellar", "Gravity"],  # « Gravity »: never written by the member
            for_kids=True,  # no child in the wish
            themes=["espace", "temps"],
        ),
        wish,
        index,
        ["Super Nintendo Entertainment System"],
    )
    assert criteria.kind == "any"
    assert criteria.genres == ["science fiction"]
    assert criteria.year_from is None and criteria.year_to is None and criteria.max_minutes is None
    assert [w.title for w in criteria.like] == ["Interstellar"]
    assert criteria.for_kids is False
    assert {"espace", "temps"} <= criteria.themes


def test_said_constraints_are_kept() -> None:
    index = _index()
    platforms = ["Super Nintendo Entertainment System", "Nintendo Switch"]
    wish = "un jeu de plateforme des années 90 sur Super Nintendo, pas trop long, pour mon fils"
    criteria = _finder().read_criteria(
        _raw(
            kind="game",
            kind_quote="un jeu",
            platform="Super Nintendo",
            platform_quote="Super Nintendo",
            genres_wanted=["Platform"],
            year_from=1990,
            year_to=1999,
            years_quote="années 90",
            max_minutes=100,
            max_minutes_quote="pas trop long",
            for_kids=True,
        ),
        wish,
        index,
        platforms,
    )
    assert criteria.kind == "game"
    assert criteria.platform == "Super Nintendo Entertainment System"  # as the library names it
    assert (criteria.year_from, criteria.year_to, criteria.max_minutes) == (1990, 1999, 100)
    assert criteria.for_kids is True
    understood = criteria.understood(index)
    assert understood["genres"] == ["Platform"] and understood["kind"] == "game"


def test_out_of_range_numbers_are_dropped() -> None:
    wish = "un film des années 80 de 9000 minutes"
    criteria = _finder().read_criteria(
        _raw(
            year_from=1980,
            year_to=1989,
            years_quote="années 80",
            max_minutes=9000,
            max_minutes_quote="minutes",
        ),
        wish,
        _index(),
        [],
    )
    assert (criteria.year_from, criteria.year_to) == (1980, 1989)
    assert criteria.max_minutes is None


def test_said_and_words() -> None:
    assert said("Pas trop long", "un truc pas trop long ce soir")
    assert not said("court", "un truc pas trop long ce soir")
    assert not said(None, "x") and not said("", "x")
    assert "pirates" in words("Une histoire de pirates !") and "une" not in words("Une histoire")


def test_pick_list_names_each_candidate_by_number() -> None:
    index = _index()
    found = [(w, "Un résumé.") for w in index.works.values() if w.kind == "game"]
    lines = MoodFinder.pick_list(index, found).splitlines()
    assert lines[0].startswith(
        "1. [video game] Super Mario World (2000, Super Nintendo Entertainment System, rated 7.0/10)"
    )
    assert MoodFinder.pick_schema(2)["properties"]["picks"]["items"]["properties"]["n"]["maximum"] == 2


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ('{"picks": []}', {"picks": []}),
        ('```json\n{"kind": "movie"}\n```', {"kind": "movie"}),
        ('<think>hmm {"no": 1}</think>\n{"kind": "game"}', {"kind": "game"}),
    ],
)
def test_parse_object(text: str, expected: dict[str, object]) -> None:
    assert parse_object(text) == expected


@pytest.mark.parametrize("text", ["no json here", "[1, 2]", '{"broken": '])
def test_parse_object_refuses(text: str) -> None:
    with pytest.raises(AIError):
        parse_object(text)


@pytest.mark.parametrize(
    ("wish", "kind"),
    [
        ("un polar à écouter pendant mes trajets", "audiobook"),
        ("something to read on the train", "book"),
        ("un truc à jouer à deux", "game"),
        ("un jeu de course à plusieurs", "game"),
        ("un film pour ce soir", "movie"),  # no verb: the model's kind, said in the wish
        ("un livre à lire ou à écouter", "any"),  # two verbs: no kind forced
        ("un livre sur les jeux olympiques", "book"),  # « jeux » never overrides a kind said
    ],
)
def test_the_verb_says_the_kind(wish: str, kind: str) -> None:
    raw = (
        _raw(kind="movie", kind_quote="un film")
        if "film" in wish
        else _raw(kind="book", kind_quote="un livre")
        if "olympiques" in wish
        else _raw()
    )
    assert _finder().read_criteria(raw, wish, _index(), []).kind == kind


def test_a_kind_is_said_with_a_word_for_it() -> None:
    wish = "une histoire de pirates, peu importe le format"
    raw = _raw(kind="book", kind_quote="histoire")
    assert _finder().read_criteria(raw, wish, _index(), []).kind == "any"
    raw = _raw(kind="book", kind_quote="une BD")
    assert _finder().read_criteria(raw, "une BD de pirates", _index(), []).kind == "book"


@pytest.mark.parametrize(
    ("wish", "kind", "quote", "expected"),
    [
        # « romantique » is no « roman », a comedy is no series: the words must name that very kind
        ("Une comédie romantique de Noël", "series", "comédie romantique", "any"),
        ("Une comédie romantique de Noël", "book", "romantique", "any"),
        ("Un bon roman policier", "book", "roman", "book"),
        ("Une série à regarder en famille", "series", "série", "series"),
        ("Une série à regarder en famille", "movie", "série", "any"),
        ("Un film de Noël", "movie", "film", "movie"),
    ],
)
def test_a_kind_is_said_with_a_word_for_that_kind(wish: str, kind: str, quote: str, expected: str) -> None:
    raw = _raw(kind=kind, kind_quote=quote)
    assert _finder().read_criteria(raw, wish, _index(), []).kind == expected


@pytest.mark.parametrize(
    ("wish", "rating", "quote", "expected"),
    [
        ("Un film parmi les plus mauvais existant", "worst", "les plus mauvais", "worst"),
        ("Un vrai navet pour rire", "worst", "navet", "worst"),
        ("Les meilleurs films de science-fiction", "best", "meilleurs", "best"),
        # a model that reads « culte » as « the best », or says it unasked, is not followed
        ("Un film culte des années 80", "best", "culte", None),
        ("Un film de Noël", "worst", None, None),
        ("Un film de Noël", "worst", "un film", None),
    ],
)
def test_the_best_or_the_worst_only_when_said(
    wish: str, rating: str, quote: str | None, expected: str | None
) -> None:
    raw = _raw(rating=rating, rating_quote=quote)
    criteria = _finder().read_criteria(raw, wish, _index(), [])
    assert criteria.rating == expected
    assert criteria.understood(_index())["rating"] == expected


def test_the_list_tells_each_rating_when_there_are_enough_votes() -> None:
    index = _index()
    work = next(w for w in index.works.values() if w.title == "Interstellar")
    few = Work(uuid4(), "movie", "Rare", 2001, True, 4.0, 3, {("genre", "comedie")})
    lines = MoodFinder.pick_list(index, [(work, ""), (few, "")]).splitlines()
    assert "rated 7.0/10" in lines[0] and "rated" not in lines[1]


def test_a_title_to_follow_is_said_as_such() -> None:
    raw = _raw(like_titles=["Interstellar"])
    assert _finder().read_criteria(raw, "une histoire comme Interstellar", _index(), []).like
    assert not _finder().read_criteria(raw, "Interstellar ou rien", _index(), []).like  # no « like »


def test_a_pick_is_checked_against_its_title_and_line() -> None:
    from portalab.modules.media.taste.mood import _same, _speaks_of_another

    titles = ["wipeout 64", "snowboard kids", "rush"]
    assert _same("wipeout 64", titles[0]) and _same("wipeout", titles[0]) and not _same("rush", titles[0])
    assert _same("film monstres cie 2001", "monstres cie")  # as the list wrote it: kind and year around
    assert not _same("film rio 2 2014", "rio 3")
    # the line of Wipeout 64 speaks of Snowboard Kids: another title's line
    assert _speaks_of_another("snowboard kids est un jeu de glisse", 0, titles)
    assert not _speaks_of_another("wipeout 64 file a toute vitesse", 0, titles)
    assert not _speaks_of_another("une course a plusieurs", 0, titles)  # « rush »: too short to tell


def test_to_watch_is_a_film_or_a_series() -> None:
    criteria = _finder().read_criteria(_raw(), "un truc drôle à regarder ce soir", _index(), [])
    assert criteria.kind == "any" and criteria.watch
    assert not _finder().read_criteria(_raw(), "un truc à écouter", _index(), []).watch


def test_a_genre_written_in_full_is_kept_even_when_the_model_left_it_out() -> None:
    criteria = _finder().read_criteria(
        _raw(genres_wanted=[], themes=["noel"]), "Une comédie romantique de Noël", _index(), []
    )
    assert criteria.genres == ["comedie"]
    excluded = _finder().read_criteria(
        _raw(genres_excluded=["Comédie"]), "Un film d'animation, pas de comédie", _index(), []
    )
    assert "comedie" not in excluded.genres
    assert excluded.excluded == ["comedie"]


def test_a_rare_theme_word_counts_more_than_a_common_one() -> None:
    hits = [{"amour", "noel"}] + [{"amour"}] * 60 + [set()] * 40
    weight = theme_weights({"amour", "noel", "absent"}, hits)
    assert weight["noel"] == 1.0  # in one title out of a hundred and one
    assert 0 < weight["amour"] < 0.2  # in most of them
    assert weight["absent"] == 0.0


def test_a_platform_is_said_with_a_consoles_name_and_retro_is_the_game_library() -> None:
    platforms = ["Super Nintendo Entertainment System", "Nintendo Entertainment System"]
    retro = _finder().read_criteria(
        _raw(kind="game", kind_quote="jeu", platform="NES, SNES", platform_quote="rétro"),
        "Un jeu de plateforme rétro",
        _index(),
        platforms,
    )
    assert retro.kind == "game" and retro.platform is None  # « rétro » names no console
    assert retro.year_to is None  # every game of the library is « rétro », whatever its year
    said_one = _finder().read_criteria(
        _raw(kind="game", kind_quote="jeu", platform="Super Nintendo", platform_quote="Super Nintendo"),
        "Un jeu rétro sur Super Nintendo",
        _index(),
        platforms,
    )
    assert said_one.platform == "Super Nintendo Entertainment System"
    film = _finder().read_criteria(_raw(kind="movie", kind_quote="film"), "Un film rétro", _index(), [])
    assert film.year_to is None and film.kind == "movie"  # a film said stays a film
    guessed = _finder().read_criteria(
        _raw(year_to=1995, years_quote="rétro"), "Un truc rétro", _index(), platforms
    )
    assert guessed.kind == "game" and guessed.year_to is None  # « rétro »: a game, never a time
    nineties = _finder().read_criteria(
        _raw(kind="game", kind_quote="jeu", year_from=1990, year_to=1999, years_quote="rétro des années 90"),
        "Un jeu rétro des années 90",
        _index(),
        platforms,
    )
    assert (nineties.year_from, nineties.year_to) == (1990, 1999)  # a time said besides it holds
