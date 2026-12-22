"""Issue 647 — « Une envie ? »: a wish said in a sentence, up to five titles of the library the assistant
picks, each with why. The model is asked twice (the criteria, then its choice among a numbered list the code
built); only available titles reach it, a number not on the list is dropped, and without the assistant the
page is told so."""

import json
from collections.abc import Awaitable, Callable, Mapping
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx
from fastapi import FastAPI
from sqlalchemy import select

from portalab.capabilities.ai import STRUCTURED, AIToolRegistry
from portalab.capabilities.media.testkit import library_record
from portalab.core.authz_port import Principal
from portalab.core.errors import PortalError
from portalab.modules.media.models import MediaObject, ObjectMetadata
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

CRITERIA = {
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


@dataclass
class FakeAi:
    """The ``ai.structured`` facade: answers each question with the next scripted object."""

    answers: list[dict[str, Any]]
    asked: list[tuple[str, str, Mapping[str, Any]]] = field(default_factory=list)
    off: set[str] = field(default_factory=set)
    many: int = 15
    uses: list[tuple[str, str]] = field(default_factory=list)

    def offers(self, feature: str) -> bool:
        return feature not in self.off

    def candidates(self, feature: str) -> int:
        return self.many

    async def used(self, principal: Principal, feature: str, outcome: str, latency_ms: int) -> None:
        self.uses.append((feature, outcome))

    async def ask(
        self,
        principal: Principal,
        system: str,
        user: str,
        schema: Mapping[str, Any],
        *,
        max_tokens: int = 400,
        on_answer: Callable[[], Awaitable[None]] | None = None,
    ) -> dict[str, Any]:
        self.asked.append((system, user, schema))
        if on_answer is not None:
            await on_answer()
        return self.answers.pop(0)


async def _library(media: MediaHarness) -> None:
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record(
                "g1",
                kind="game",
                title="Super Mario World",
                year=1990,
                genres=["Platform"],
                platform="Super Nintendo Entertainment System",
                overview="Mario explore Dinosaur Land pour sauver la princesse.",
            ),
            library_record(
                "g2",
                kind="game",
                title="Donkey Kong Country",
                year=1994,
                genres=["Platform"],
                platform="Super Nintendo Entertainment System",
                overview="Donkey Kong part reprendre ses bananes.",
                available=False,
            ),
            library_record(
                "g3",
                kind="game",
                title="Sonic the Hedgehog",
                year=1991,
                genres=["Platform"],
                platform="Sega Mega Drive/Genesis",
                overview="Sonic court contre le docteur Robotnik.",
            ),
            library_record(
                "g4",
                kind="game",
                title="Day of the Tentacle",
                year=1993,
                genres=["Comedy"],  # a game's genre in English, before the films' « Comédie »
                platform="PC (Microsoft Windows)",
                overview="Trois amis voyagent dans le temps pour arrêter un tentacule.",
            ),
            library_record(
                "m1",
                title="Pirates des Caraïbes",
                year=2003,
                genres=["Aventure"],
                overview="Le capitaine Jack Sparrow et ses pirates cherchent un trésor maudit.",
            ),
            library_record(
                "m2",
                title="Notting Hill",
                year=1999,
                genres=["Romance", "Comédie"],
                overview="Un libraire de Londres rencontre une star de cinéma.",
            ),
        ],
        one,
    )


def _provide(media: MediaHarness, fake: FakeAi) -> None:
    media.module.capabilities.provide(STRUCTURED, fake, instance_ref="test", owner="module:test")


async def test_without_the_assistant_the_page_is_told(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await login(client, "zoe")
    assert (await client.get("/api/v1/me/media/mood")).json() == {"available": False}
    refused = await client.post("/api/v1/me/media/mood", json={"wish": "un film drôle"})
    assert refused.status_code == 503 and refused.json()["code"] == "media.mood_unavailable"


async def test_picks_follow_the_wish_and_only_the_list(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi(
        [
            {
                **CRITERIA,
                "kind": "game",
                "kind_quote": "un jeu",
                "platform": "Super Nintendo",
                "platform_quote": "Super Nintendo",
                "genres_wanted": ["Platform"],
                "year_from": 2015,  # « rétro » said, but these words are not the wish's
                "year_to": 2020,
                "years_quote": "récent",
            },
            {
                "picks": [
                    {"n": 1, "why": "Le classique de la plateforme sur Super Nintendo."},
                    {"n": 7, "why": "Pas sur la liste."},
                    {"n": 1, "why": "Deux fois le même."},
                ]
            },
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    assert (await client.get("/api/v1/me/media/mood")).json() == {"available": True}

    answer = await client.post(
        "/api/v1/me/media/mood", json={"wish": "un jeu de plateforme rétro sur Super Nintendo"}
    )
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert [(c["title"], c["why"]) for c in body["items"]] == [
        ("Super Mario World", "Le classique de la plateforme sur Super Nintendo.")
    ]
    assert body["understood"]["kind"] == "game"
    assert body["understood"]["platform"] == "Super Nintendo Entertainment System"
    assert body["understood"]["year_from"] is None  # never a constraint the member did not say
    # the library's own words were offered, and the list the model chose from holds only what fits
    system, _, schema = fake.asked[0]
    assert "Super Nintendo Entertainment System" in system
    assert "Platform" in schema["properties"]["genres_wanted"]["items"]["enum"]
    _, listed, _ = fake.asked[1]
    assert "1. [video game] Super Mario World" in listed
    assert "Donkey Kong" not in listed  # not available
    assert "Sonic" not in listed  # another console


async def test_a_wish_told_by_its_themes_and_nothing_found(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    people: dict[str, UUID] = await users(app, media, "zoe")
    assert people
    await _library(media)
    fake = FakeAi(
        [
            {**CRITERIA, "themes": ["pirates", "trésor"]},
            {"picks": [{"n": 1, "why": "Des pirates et un trésor."}]},
            {**CRITERIA, "themes": ["dragons"]},
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    found = (await client.post("/api/v1/me/media/mood", json={"wish": "une histoire de pirates"})).json()
    assert [c["title"] for c in found["items"]] == ["Pirates des Caraïbes"]
    _, listed, _ = fake.asked[1]
    assert "Notting Hill" not in listed  # says nothing of pirates

    nothing = (await client.post("/api/v1/me/media/mood", json={"wish": "des dragons"})).json()
    assert nothing["items"] == [] and len(fake.asked) == 3  # no list to choose from: not asked again
    # issue 647: each wish is counted on the assistant's dashboard, as it went (never its words)
    assert fake.uses == [("media.mood", "ok"), ("media.mood", "empty")]


async def test_a_wish_is_a_short_sentence(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    _provide(media, FakeAi([]))
    await login(client, "zoe")
    assert (await client.post("/api/v1/me/media/mood", json={"wish": "a"})).status_code == 422
    assert (await client.post("/api/v1/me/media/mood", json={"wish": "x" * 301})).status_code == 422


def _events(text: str) -> list[tuple[str, dict[str, Any]]]:
    out = []
    for block in text.strip().split("\n\n"):
        lines = dict(line.split(": ", 1) for line in block.split("\n"))
        out.append((lines["event"], json.loads(lines["data"])))
    return out


async def test_the_answer_is_told_step_by_step(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi(
        [
            {**CRITERIA, "themes": ["pirates", "trésor"]},
            {"picks": [{"n": 1, "why": "Des pirates et un trésor."}]},
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    told = await client.post("/api/v1/me/media/mood/stream", json={"wish": "une histoire de pirates"})
    assert told.status_code == 200 and told.headers["content-type"].startswith("text/event-stream")
    events = _events(told.text)
    steps = [data for name, data in events if name == "step"]
    assert [s["step"] for s in steps] == ["model", "understand", "search", "choose", "write"]
    assert steps[3]["count"] == 1  # chosen among the one title the code found
    name, done = events[-1]
    assert name == "done" and [c["title"] for c in done["items"]] == ["Pirates des Caraïbes"]
    assert done["items"][0]["why"] == "Des pirates et un trésor."


@dataclass
class RefusingAi(FakeAi):
    """The member's allowance is spent: the assistant refuses once the answer is under way."""

    async def ask(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        raise PortalError("spent", code="ai.budget_exceeded")  # as the assistant's governor says it


async def test_a_refusal_while_streaming_ends_the_stream_with_its_code(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    _provide(media, RefusingAi([]))
    await login(client, "zoe")
    told = await client.post("/api/v1/me/media/mood/stream", json={"wish": "un jeu de plateforme"})
    assert told.status_code == 200
    events = _events(told.text)
    assert events[0] == ("step", {"step": "model"})
    assert events[-1] == ("error", {"code": "ai.budget_exceeded"})


async def test_the_admin_turns_it_off(app: FastAPI, client: httpx.AsyncClient, media: MediaHarness) -> None:
    await users(app, media, "zoe")
    _provide(media, FakeAi([], off={"media.mood"}))
    await login(client, "zoe")
    assert (await client.get("/api/v1/me/media/mood")).json() == {"available": False}
    for path in ("/api/v1/me/media/mood", "/api/v1/me/media/mood/stream"):
        refused = await client.post(path, json={"wish": "un film drôle"})
        assert refused.status_code == 503 and refused.json()["code"] == "media.mood_unavailable"


async def _rated(media: MediaHarness, ratings: dict[str, float]) -> None:
    """Films of the library with their audience's ratings (many votes each)."""
    one = media.service(1)
    media.library(one)
    await media.module.library.upsert(
        [
            library_record(
                f"r{n}", title=title, year=2000 + n, genres=["Comédie"], overview=f"{title}, un film."
            )
            for n, title in enumerate(ratings)
        ],
        one,
    )
    async with media.database.unit_of_work() as uow:
        for object_id, title in (await uow.session.execute(select(MediaObject.id, MediaObject.title))).all():
            uow.session.add(
                ObjectMetadata(
                    object_id=object_id,
                    provider="tmdb",
                    status="found",
                    language="fr",
                    data={"title": title, "vote_average": ratings[title], "vote_count": 5000, "_v": 4},
                    fetched_at=datetime(2026, 11, 16, tzinfo=UTC),
                )
            )


async def test_the_worst_films_when_asked_for(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """« Un film parmi les plus mauvais »: the lowest rated first, never a well rated one."""
    await users(app, media, "zoe")
    await _rated(media, {"Chef-d'œuvre": 8.4, "Moyen": 6.1, "Navet": 3.2, "Raté": 4.8})
    fake = FakeAi(
        [
            {
                **CRITERIA,
                "kind": "movie",
                "kind_quote": "un film",
                "rating": "worst",
                "rating_quote": "plus mauvais",
            },
            {"picks": [{"n": 1, "title": "Navet", "why": "Noté 3,2 sur 10."}]},
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    answer = await client.post(
        "/api/v1/me/media/mood", json={"wish": "Un film parmi les plus mauvais existant"}
    )
    assert answer.status_code == 200, answer.text
    assert answer.json()["understood"]["rating"] == "worst"
    _, listed, _ = fake.asked[1]
    lines = [line for line in listed.splitlines() if line[:1].isdigit()]
    assert [line.split("] ", 1)[1].split(" (", 1)[0] for line in lines] == ["Navet", "Raté", "Moyen"]
    assert "Chef-d'œuvre" not in listed and "rated 3.2/10" in lines[0]


async def test_the_assistant_suggests_titles_for_a_wish(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """The chat's « media.suggest »: the wish goes to « Une envie ? » (even when the Admin keeps that block
    off the media page), its picks come back with why and as cards."""
    people = await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi(
        [
            {**CRITERIA, "themes": ["pirates"]},
            {"picks": [{"n": 1, "title": "Pirates des Caraïbes", "why": "Des pirates et un trésor."}]},
        ],
        off={"media.mood"},
    )
    _provide(media, fake)
    registry = AIToolRegistry()
    media.module.ai_tools.register(registry)
    suggest = registry.get("media.suggest")
    assert suggest is not None and suggest.params_schema["required"] == ["wish"]
    zoe = Principal(channel="ai", acting_for=people["zoe"])
    result = await suggest.handler(zoe, {"wish": "une histoire de pirates"})
    assert result.state == "ok"
    assert [(i["title"], i["why"]) for i in result.data["items"]] == [
        ("Pirates des Caraïbes", "Des pirates et un trésor.")
    ]
    assert [(s.kind, s.title) for s in result.sources] == [("media", "Pirates des Caraïbes")]
    assert (await suggest.handler(zoe, {"wish": "x"})).state == "error"


async def test_a_genre_is_named_in_the_librarys_own_words(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi([{**CRITERIA}, {"picks": [{"n": 1, "title": "Notting Hill", "why": "Drôle et tendre."}]}])
    _provide(media, fake)
    await login(client, "zoe")
    answer = (await client.post("/api/v1/me/media/mood", json={"wish": "une comédie"})).json()
    assert answer["understood"]["genres"] == ["Comédie"]  # never « Comedy », the first name met


async def test_a_wish_keeps_to_the_kinds_ticked_unless_it_names_one(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    """Issue 659: with only films ticked on the media tab, a wish of any kind is searched among the films;
    a wish that names a kind of its own (« un jeu ») is searched among that kind."""
    await users(app, media, "zoe")
    await _library(media)
    fake = FakeAi(
        [
            {**CRITERIA},
            {"picks": [{"n": 1, "why": "Un bon film."}]},
            {**CRITERIA, "kind": "game", "kind_quote": "un jeu"},
            {"picks": [{"n": 1, "why": "Un bon jeu."}]},
        ]
    )
    _provide(media, fake)
    await login(client, "zoe")
    films = await client.post("/api/v1/me/media/mood", json={"wish": "un truc sympa", "kinds": ["movie"]})
    assert films.status_code == 200, films.text
    _, listed, _ = fake.asked[1]
    assert "[film]" in listed and "[video game]" not in listed
    games = await client.post("/api/v1/me/media/mood", json={"wish": "un jeu sympa", "kinds": ["movie"]})
    assert games.status_code == 200, games.text
    _, listed, _ = fake.asked[3]
    assert "[video game]" in listed and "[film]" not in listed
    assert games.json()["understood"]["kind"] == "game"
