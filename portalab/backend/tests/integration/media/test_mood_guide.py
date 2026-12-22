"""Issue 650 — « Une envie ? » as questions: the kind first (the code's own question), then the assistant's,
each with the choices the library holds and how many titles each leaves; once enough is known, the titles
are found and chosen as for a wish said in a sentence. Each question asked and each proposal is counted on
the assistant's dashboard."""

from typing import Any

import httpx
from fastapi import FastAPI

from portalab.capabilities.ai import AIError
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users
from tests.integration.media.test_mood import FakeAi, _events, _library, _provide

GUIDE = "/api/v1/me/media/mood/guide"


def _ask(topic: str, **given: Any) -> dict[str, Any]:
    return {"topic": topic, "question": "", "choices": [], "moods": [], "enough": False, **given}


async def test_the_kind_comes_first_without_the_assistant(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([])
    _provide(media, fake)
    await login(client, "zoe")
    first = (await client.post(GUIDE, json={"answers": []})).json()
    assert first["question"]["topic"] == "kind" and first["question"]["text"] is None
    # only the kinds the library has, each with its available titles
    assert [(c["id"], c["count"]) for c in first["question"]["choices"]] == [("movie", 2), ("game", 3)]
    assert fake.asked == [] and fake.uses == []


async def test_the_assistant_asks_with_the_librarys_choices(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([_ask("platform", question="Sur quelle console jouez-vous ?", choices=["xbox"])])
    _provide(media, fake)
    await login(client, "zoe")
    step = await client.post(GUIDE, json={"answers": [{"topic": "kind", "choices": [{"id": "game"}]}]})
    assert step.status_code == 200, step.text
    body = step.json()
    question = body["question"]
    assert question["topic"] == "platform" and question["text"] == "Sur quelle console jouez-vous ?"
    assert not question["multiple"] and body["matching"] == 3
    # « xbox » is no console of the library's: those it has, each with its titles
    choices = {c["label"]: c["count"] for c in question["choices"]}
    assert choices == {
        "Super Nintendo Entertainment System": 1,
        "Sega Mega Drive/Genesis": 1,
        "PC (Microsoft Windows)": 1,
    }
    system, state, schema = fake.asked[0]
    assert "one short question at a time" in system
    assert "Kind: video game" in state and "Titles that fit so far: 3" in state
    assert "Donkey Kong" not in state  # titles are never listed, only the library's words
    # all three in the 1990s, none rated: neither years nor ratings would tell them apart
    assert set(schema["properties"]["topic"]["enum"]) == {"mood", "genres", "platform"}
    assert fake.uses == [("media.mood.question", "ok")]

    # one console left with a single title: nothing more to ask, and the model is not asked
    snes = next(c for c in question["choices"] if c["label"].startswith("Super Nintendo"))
    done = (
        await client.post(
            GUIDE,
            json={
                "answers": [
                    {"topic": "kind", "choices": [{"id": "game"}]},
                    {"topic": "platform", "choices": [snes]},
                ]
            },
        )
    ).json()
    assert done["question"] is None and done["matching"] == 1
    assert done["understood"]["platform"] == "Super Nintendo Entertainment System"
    assert len(fake.asked) == 1


async def test_when_the_model_fails_the_code_asks_its_own_question(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([])

    async def broken(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise AIError("down")

    fake.ask = broken  # type: ignore[method-assign]
    _provide(media, fake)
    await login(client, "zoe")
    body = (
        await client.post(GUIDE, json={"answers": [{"topic": "kind", "choices": [{"id": "movie"}]}]})
    ).json()
    # the first topic the code would ask (a mood is the model's to word): the genres, in the page's words
    assert body["question"]["topic"] == "genres" and body["question"]["text"] is None
    assert {c["label"] for c in body["question"]["choices"]} == {"Aventure", "Romance", "Comédie"}
    assert fake.uses == [("media.mood.question", "error")]


async def test_a_mood_then_the_titles_proposed(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi(
        [
            _ask(
                "mood",
                question="Quelle ambiance ?",
                moods=[
                    {"label": "Aventure en mer", "themes": ["pirates", "trésor"], "genres": ["aventure"]},
                    {"label": "Romantique", "themes": ["amour"], "genres": ["romance"]},
                ],
            ),
            {"picks": [{"n": 1, "title": "Pirates des Caraïbes", "why": "Des pirates et un trésor."}]},
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    kind = {"topic": "kind", "choices": [{"id": "movie"}]}
    mood = (await client.post(GUIDE, json={"answers": [kind]})).json()["question"]
    assert mood["topic"] == "mood" and mood["multiple"]
    assert [(c["label"], c["genres"], c["count"]) for c in mood["choices"]] == [
        ("Aventure en mer", ["aventure"], None),
        ("Romantique", ["romance"], None),
    ]
    answers = [kind, {"topic": "mood", "choices": [mood["choices"][0]]}]
    # the mood's genres narrow the titles: one adventure film, nothing more is worth asking
    after = (await client.post(GUIDE, json={"answers": answers})).json()
    assert after["question"] is None and after["matching"] == 1 and len(fake.asked) == 1

    told = await client.post(f"{GUIDE}/stream", json={"answers": answers})
    assert told.status_code == 200, told.text
    events = _events(told.text)
    assert [name for name, _ in events][:2] == ["step", "step"] and events[-1][0] == "done"
    done = events[-1][1]
    assert [c["title"] for c in done["items"]] == ["Pirates des Caraïbes"]
    assert done["understood"]["kind"] == "movie" and done["understood"]["genres"] == ["Aventure"]
    _, wish, _ = fake.asked[-1]
    assert "Kind: film" in wish and "Aventure en mer" in wish
    assert "Notting Hill" not in wish  # neither of the mood's genres, nor its words
    assert fake.uses == [("media.mood.question", "ok"), ("media.mood.guide", "ok")]


async def test_answers_are_bounded_and_the_feature_may_be_off(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    fake = FakeAi([], off={"media.mood"})
    _provide(media, fake)
    await login(client, "zoe")
    assert (await client.post(GUIDE, json={"answers": [{"topic": "weather"}]})).status_code == 422
    many = [{"topic": "kind", "choices": [{"id": "movie"}]}] * 11
    assert (await client.post(GUIDE, json={"answers": many})).status_code == 422
    long = [{"topic": "mood", "choices": [{"id": "m", "label": "x" * 61}]}]
    assert (await client.post(GUIDE, json={"answers": long})).status_code == 422
    refused = await client.post(GUIDE, json={"answers": []})
    assert refused.status_code == 503 and refused.json()["code"] == "media.mood_unavailable"
    assert (await client.post(f"{GUIDE}/stream", json={"answers": []})).status_code == 503


async def test_the_next_question_is_told_step_by_step(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([_ask("genres", question="Quel genre ?", choices=["platform", "comedie"])])
    _provide(media, fake)
    await login(client, "zoe")
    told = await client.post(
        f"{GUIDE}/ask", json={"answers": [{"topic": "kind", "choices": [{"id": "game"}]}]}
    )
    assert told.status_code == 200, told.text
    events = _events(told.text)
    assert [name for name, _ in events] == ["step", "step", "done"]
    assert [data["step"] for _, data in events[:2]] == ["model", "question"]
    done = events[-1][1]
    assert done["question"]["topic"] == "genres" and done["matching"] == 3
    assert [c["id"] for c in done["question"]["choices"]] == ["platform", "comedie"]


async def test_the_kinds_ticked_on_the_page_are_the_only_ones_offered(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """Issue 659: the kind question keeps to the kinds ticked on the media tab; one of them the library
    holds is that kind, not asked."""
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([])

    async def broken(*args: Any, **kwargs: Any) -> dict[str, Any]:
        raise AIError("down")

    fake.ask = broken  # type: ignore[method-assign]
    _provide(media, fake)
    await login(client, "zoe")
    both = (await client.post(GUIDE, json={"answers": [], "kinds": ["movie", "game"]})).json()
    assert [c["id"] for c in both["question"]["choices"]] == ["movie", "game"]
    # films and books ticked, no book in the library: films, without asking
    films = (await client.post(GUIDE, json={"answers": [], "kinds": ["movie", "book"]})).json()
    assert films["question"]["topic"] == "genres" and films["matching"] == 2
    assert films["understood"]["kind"] == "movie"
    bad = await client.post(GUIDE, json={"answers": [], "kinds": ["Movie; drop"]})
    assert bad.status_code == 422
