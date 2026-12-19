"""Issue 650 — « Une envie ? » as questions: the answers make the same criteria as a wish (kept to what the
library holds), each choice says how many titles it leaves, and the model's question is kept to the topics
and choices the code offers."""

from collections import Counter
from uuid import uuid4

from portalab.modules.media.taste.features import Index, Trait, Work
from portalab.modules.media.taste.guide import Answer, Choice, MoodGuide, _era
from portalab.modules.media.taste.mood import Criteria


def _work(kind: str, title: str, year: int, *traits: Trait, quality: float = 7.0, votes: int = 100) -> Work:
    return Work(uuid4(), kind, title, year, True, quality, votes, set(traits))


def _index() -> Index:
    works = [
        _work("movie", "Interstellar", 2014, ("genre", "science fiction"), quality=8.6, votes=30000),
        _work("movie", "Kuzco", 2000, ("genre", "animation"), ("genre", "comedie")),
        _work("movie", "Plan 9", 1957, ("genre", "science fiction"), quality=4.0, votes=900),
        _work("movie", "Moon", 2009, ("genre", "science fiction"), quality=7.4, votes=50),
        _work("game", "Super Mario World", 1990, ("genre", "platform"), ("platform", "super nintendo")),
        _work("game", "Mario Kart 8", 2014, ("genre", "racing"), ("platform", "nintendo switch")),
    ]
    labels: dict[Trait, str] = {
        ("genre", "science fiction"): "Science-Fiction",
        ("genre", "animation"): "Animation",
        ("genre", "comedie"): "Comédie",
        ("genre", "platform"): "Platform",
        ("genre", "racing"): "Racing",
        ("platform", "super nintendo"): "Super Nintendo Entertainment System",
        ("platform", "nintendo switch"): "Nintendo Switch",
    }
    return Index({w.id: w for w in works}, labels, {}, Counter())


def _guide() -> MoodGuide:
    return MoodGuide(None)  # type: ignore[arg-type]  # reading answers needs no finder


def test_answers_make_criteria_kept_to_the_library() -> None:
    index = _index()
    read = _guide().read(
        [
            Answer("kind", [Choice("movie")]),
            Answer("genres", [Choice("Science-Fiction"), Choice("western")]),  # no western here
            Answer("length", [Choice("long")]),
            Answer("era", [Choice("1990"), Choice("2000")]),
            Answer("reputation", [Choice("hidden")]),
            Answer("audience", [Choice("teens")]),
            Answer("platform", [Choice("super nintendo")]),  # a film's answers have no console
            Answer(
                "mood", [Choice("mood-1", "Vertige spatial", themes=["espace", "étoiles"], genres=["Rock"])]
            ),
        ],
        index,
    )
    criteria = read.criteria
    assert read.kind == "movie" and criteria.kind == "movie"
    assert criteria.genres == ["science fiction"]  # the mood's « Rock » is not a genre of the library's
    assert (criteria.min_minutes, criteria.max_minutes) == (120, None)
    assert (criteria.year_from, criteria.year_to) == (1990, 2009)
    assert criteria.popularity == "hidden" and criteria.max_age == 13 and not criteria.for_kids
    assert criteria.platform is None
    assert {"espace", "etoiles", "vertige", "spatial"} <= criteria.themes
    # the titles' count needs neither a mood nor a length
    assert read.hard.themes == set() and read.hard.min_minutes is None
    assert [a.topic for a in read.answered] == [
        "kind",
        "mood",
        "genres",
        "length",
        "era",
        "reputation",
        "audience",
    ]


def test_without_a_kind_nothing_is_read_and_the_last_answer_counts() -> None:
    assert _guide().read([Answer("genres", [Choice("animation")])], _index()).kind is None
    read = _guide().read(
        [
            Answer("kind", [Choice("game")]),
            Answer("platform", [Choice("nintendo switch")]),
            Answer("platform", [Choice("Super Nintendo")]),
        ],
        _index(),
    )
    assert read.criteria.platform == "Super Nintendo Entertainment System"


def test_each_choice_says_how_many_titles_it_leaves() -> None:
    index = _index()
    movies = [w for w in index.works.values() if w.kind == "movie"]
    genres = MoodGuide.offered("genres", movies, index, {})
    assert [(c.id, c.label, c.count) for c in genres][:1] == [("science fiction", "Science-Fiction", 3)]
    era = MoodGuide.offered("era", movies, index, {})
    assert [(c.id, c.count) for c in era] == [("1950", 1), ("2000", 2), ("2010", 1)]
    reputation = {c.id: c.count for c in MoodGuide.offered("reputation", movies, index, {})}
    # Plan 9 is the one « so bad it's good »; a hidden gem is rated 6.8 at least
    assert reputation == {"best": 4, "popular": 4, "hidden": 3, "worst": 1}
    kids = {c.id: c.count for c in MoodGuide.offered("audience", movies, index, {movies[1].id: 6})}
    assert kids == {"kids": 1, "teens": 4, "adults": 4}


def test_a_hidden_gem_is_rated_well_and_the_viewers_age_counts() -> None:
    index = _index()
    hidden = Criteria(kind="movie", popularity="hidden")
    assert sorted(w.title for w in index.works.values() if hidden.fits(w, {})) == [
        "Interstellar",
        "Kuzco",
        "Moon",
    ]
    interstellar = next(w for w in index.works.values() if w.title == "Interstellar")
    teens = Criteria(kind="movie", max_age=13)
    assert not teens.fits(interstellar, {interstellar.id: 16})
    assert teens.fits(interstellar, {})  # unrated: not kept from teenagers


def test_the_models_question_is_kept_to_what_the_code_offers() -> None:
    left = {
        "mood": [],
        "genres": [Choice("science fiction", "Science-Fiction", 3), Choice("animation", "Animation", 1)],
        "era": [Choice("1990", "", 2), Choice("2000", "", 1)],
    }
    genres = {"science fiction": "Science-Fiction", "animation": "Animation"}
    question = MoodGuide.question(
        {"topic": "genres", "question": "  Quel genre   vous tente ? ", "choices": ["animation", "western"]},
        left,
        genres,
    )
    assert question is not None and question.topic == "genres" and question.multiple
    assert question.text == "Quel genre vous tente ?"
    # one valid choice is no choice: those the library offers instead
    assert [c.id for c in question.choices] == ["science fiction", "animation"]

    mood = MoodGuide.question(
        {
            "topic": "mood",
            "question": "Quelle ambiance ?",
            "moods": [
                {"label": "Évasion", "themes": ["voyage"], "genres": ["Science-Fiction", "Rock"]},
                {"label": "évasion", "themes": [], "genres": []},  # the same, twice
                {"label": "animation", "themes": [], "genres": []},  # a genre, no mood
                {"label": "Rire", "themes": ["drôle"], "genres": ["animation"]},
            ],
        },
        left,
        genres,
    )
    assert mood is not None and mood.topic == "mood"
    assert [(c.label, c.genres) for c in mood.choices] == [
        ("Évasion", ["science fiction"]),
        ("Rire", ["animation"]),
    ]
    # an unknown topic, or a mood the model could not word: the code's next topic, in its own words
    fallback = MoodGuide.question({"topic": "weather", "question": "Il fait beau ?"}, left, genres)
    assert fallback is not None and fallback.topic == "genres" and fallback.text is None
    assert MoodGuide.question({"topic": "mood", "moods": []}, {"mood": []}, genres) is None


def test_decades_and_recent_years_make_one_span() -> None:
    assert _era(["1980", "2000"]) == (1980, 2009)
    assert _era(["198"]) is None and _era(["abcd"]) is None
    span = _era(["2010", "recent"])
    assert span is not None and span[0] == 2010 and span[1] >= 2026


async def test_the_model_may_say_enough_once_two_questions_are_answered() -> None:
    class Ai:
        def __init__(self) -> None:
            self.uses: list[tuple[str, str]] = []

        async def ask(self, *args: object, **kwargs: object) -> dict[str, object]:
            return {"topic": "era", "question": "", "choices": [], "moods": [], "enough": True}

        async def used(self, principal: object, feature: str, outcome: str, latency: int) -> None:
            self.uses.append((feature, outcome))

    index = _index()
    left = {"era": [Choice("1990", "", 2), Choice("2000", "", 1)]}
    guide = _guide()
    one = guide.read([Answer("kind", [Choice("movie")]), Answer("length", [Choice("short")])], index)
    two = guide.read([*one.answered, Answer("audience", [Choice("kids")])], index)
    ai = Ai()
    asked = await guide._ask(ai, None, one, left, 4, index, "fr")  # type: ignore[arg-type]
    assert asked is not None and asked.topic == "era"
    assert await guide._ask(ai, None, two, left, 4, index, "fr") is None  # type: ignore[arg-type]
    assert ai.uses == [("media.mood.question", "ok")] * 2


def test_a_mood_narrows_the_titles_and_themes_are_the_librarys_keywords() -> None:
    works = [
        _work("movie", "Shutter Island", 2010, ("genre", "thriller"), ("keyword", "asylum")),
        _work(
            "movie", "Se7en", 1995, ("genre", "thriller"), ("genre", "crime"), ("keyword", "serial killer")
        ),
        _work("movie", "Zodiac", 2007, ("genre", "crime"), ("keyword", "serial killer")),
        _work("movie", "Mamma Mia", 2008, ("genre", "comedie"), ("keyword", "wedding")),
    ]
    labels: dict[Trait, str] = {
        ("genre", "thriller"): "Thriller",
        ("genre", "crime"): "Crime",
        ("genre", "comedie"): "Comédie",
        ("keyword", "asylum"): "asylum",
        ("keyword", "serial killer"): "serial killer",
        ("keyword", "wedding"): "wedding",
    }
    index = Index({w.id: w for w in works}, labels, {}, Counter())
    mood = Answer(
        "mood", [Choice("mood-1", "Se troubler", themes=["angoisse"], genres=["thriller", "crime"])]
    )
    read = _guide().read([Answer("kind", [Choice("movie")]), mood], index)
    pool = [w for w in works if read.hard.fits(w, {})]
    assert sorted(w.title for w in pool) == ["Se7en", "Shutter Island", "Zodiac"]  # no comedy left
    genres = MoodGuide.offered("genres", pool, index, {}, read.hard.also)
    assert [c.id for c in genres] == ["thriller", "crime"]
    themes = MoodGuide.offered("themes", pool, index, {})
    assert [(c.id, c.count) for c in themes] == [("serial killer", 2)]  # one title only tells nothing

    answered = _guide().read(
        [
            Answer("kind", [Choice("movie")]),
            mood,
            Answer("themes", [Choice("serial killer", "Tueurs en série"), Choice("dragons", "Dragons")]),
        ],
        index,
    )
    assert answered.criteria.keywords == ["serial killer"] == answered.hard.keywords
    assert answered.answered[-1].choices == [Choice("serial killer", "Tueurs en série")]
    assert sorted(w.title for w in works if answered.hard.fits(w, {})) == ["Se7en", "Zodiac"]


def test_a_question_that_lists_its_choices_gets_the_pages_words_and_themes_their_labels() -> None:
    left = {
        "genres": [Choice("drame", "Drame", 3), Choice("comedie", "Comédie", 2)],
        "themes": [Choice("serial killer", "serial killer", 2), Choice("asylum", "asylum", 2)],
    }
    listed = MoodGuide.question(
        {"topic": "genres", "question": "Quel genre : Comédie, Drame, Action, Horreur, Crime ?"}, left, {}
    )
    assert listed is not None and listed.text is None
    themes = MoodGuide.question(
        {
            "topic": "themes",
            "question": "Quel sujet ?",
            "themes": [
                {"id": "serial killer", "label": "Tueurs en série"},
                {"id": "asylum", "label": "Asile"},
                {"id": "pirates", "label": "Pirates"},  # not offered
            ],
        },
        left,
        {},
    )
    assert themes is not None and themes.multiple
    assert [(c.id, c.label, c.count) for c in themes.choices] == [
        ("serial killer", "Tueurs en série", 2),
        ("asylum", "Asile", 2),
    ]
