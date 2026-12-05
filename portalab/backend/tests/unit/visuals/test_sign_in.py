"""Issue 545: the sign-in page's background — the administrator's choice (the posters' wall by default, the
neutral one, an animated background the packs already bring), a member's own only with the perk and among
the animated backgrounds they own, what the public page is answered, and the wall serving only its own
posters."""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any
from uuid import UUID, uuid4

import pytest

from portalab.capabilities.catalog import new_registry
from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.media_core import SIGN_IN_POSTERS
from portalab.capabilities.themes import COSMETICS
from portalab.capabilities.visuals import live_looks
from portalab.modules.media.sign_in_wall import SignInWall
from portalab.modules.visuals.sign_in import POSTER_PATH, SignInBackgrounds

LOOK = "aurora"
FREE = "snow"


@dataclass
class Value:
    value: Any


class Config:
    def __init__(self) -> None:
        self.portal: Any = "posters"
        self.members: dict[UUID, Any] = {}

    async def get(self, key: str, *, user_id: UUID | None = None, **_: Any) -> Value:
        assert key == "visuals.signInBackground"
        return Value(self.members.get(user_id, self.portal) if user_id else self.portal)


class Cosmetics:
    def __init__(self) -> None:
        self.sold_: dict[str, set[str]] = {"ambient": {LOOK}, "login_backdrop": {"signin"}}
        self.owned_: dict[tuple[UUID, str], set[str]] = {}

    async def sold(self, kind: str, field: str) -> frozenset[str]:
        return frozenset(self.sold_.get(kind, set()))

    async def owned(self, user_id: UUID, kind: str, field: str) -> frozenset[str]:
        return frozenset(self.owned_.get((user_id, kind), set()))

    async def equipped(self, user_id: UUID) -> dict[str, Any]:
        return {}

    async def details(self, kind: str, field: str) -> dict[str, dict[str, Any]]:
        return {key: {"product": f"{kind}_{key}", "price": 3000} for key in self.sold_.get(kind, set())}


class Wall:
    def __init__(self, drawn: list[UUID]) -> None:
        self.drawn = drawn

    async def wall(self) -> list[UUID]:
        return self.drawn

    async def poster(self, image_id: UUID, known: str | None = None) -> tuple[str, bytes | None] | None:
        return ('"tag"', b"jpeg") if image_id in self.drawn else None


class Packs:
    def __init__(self) -> None:
        self.live: set[str] = {LOOK}

    async def sign_in_look(self, look: str) -> dict[str, Any] | None:
        if look not in self.live:
            return None
        return {"element": {"type": "ambient", "look": look}, "files": {"/x.css": "[data-x]{}"}}


@pytest.fixture(autouse=True)
def _looks() -> Iterator[None]:
    live_looks.replace({"ambient": [LOOK, FREE, "weather", "none"]})
    yield
    live_looks.replace({})


def _service(drawn: list[UUID] | None = None) -> tuple[SignInBackgrounds, Config, Cosmetics, Packs]:
    registry = new_registry()
    config, cosmetics, packs = Config(), Cosmetics(), Packs()
    registry.provide(CONFIG, config, instance_ref="test", owner="test")
    registry.provide(COSMETICS, cosmetics, instance_ref="test", owner="test")
    registry.provide(SIGN_IN_POSTERS, Wall(drawn or []), instance_ref="test", owner="test")
    return SignInBackgrounds(packs, registry), config, cosmetics, packs


async def test_the_posters_wall_by_default_and_the_neutral_one_without_posters() -> None:
    image = uuid4()
    service, *_ = _service([image])
    assert await service.public(None) == {"kind": "posters", "posters": [f"{POSTER_PATH}{image}"]}
    empty, *_ = _service([])
    assert await empty.public(None) == {"kind": "neutral"}


async def test_a_remembered_background_or_else_the_administrators() -> None:
    service, config, _, packs = _service([])
    found = await service.public(LOOK)
    assert found["kind"] == "look" and found["look"] == LOOK and found["files"]
    config.portal = LOOK
    assert (await service.public("not-a-look"))["look"] == LOOK  # unknown: the administrator's
    assert (await service.public("weather"))["look"] == LOOK  # a member's own weather: never there
    packs.live.clear()  # drawn by Portalab itself: the look alone, nothing to load
    assert await service.public(None) == {"kind": "look", "look": LOOK}


async def test_a_member_chooses_only_with_the_perk_among_their_backgrounds() -> None:
    service, _, cosmetics, _ = _service()
    member = uuid4()
    assert await service.errors(LOOK, None) == []  # the administrator: any animated background
    assert await service.errors("nope", None) != []
    assert await service.errors(None, str(member)) == []  # back to the portal's
    assert "sold in the shop" in (await service.errors("neutral", str(member)))[0]  # no perk
    cosmetics.owned_[(member, "login_backdrop")] = {"signin"}
    assert await service.errors("neutral", str(member)) == []
    assert await service.errors(FREE, str(member)) == []  # nobody sells it: everyone's
    assert "buy it" in (await service.errors(LOOK, str(member)))[0]  # sold, not theirs
    cosmetics.owned_[(member, "profile_background")] = {LOOK}  # bought as a profile's background
    assert await service.errors(LOOK, str(member)) == []
    catalog = await service.catalog(member)
    assert catalog["unlocked"] and catalog["portal"] == "posters"
    keys = {look["key"] for look in catalog["looks"]}
    assert {LOOK, FREE} <= keys and not keys & {"weather", "none"}  # never what the page cannot draw


async def test_nobody_selling_the_perk_means_nobody_chooses() -> None:
    service, _, cosmetics, _ = _service()
    cosmetics.sold_.pop("login_backdrop")
    assert not await service.perk_unlocked(uuid4())
    assert (await service.catalog(uuid4()))["unlocked"] is False


async def test_the_wall_serves_only_the_posters_it_drew() -> None:
    drawn, other = uuid4(), uuid4()

    class Images:
        async def content(self, image_id: UUID, known: str | None = None) -> tuple[str, bytes | None]:
            return '"t"', b"jpeg"

    wall = SignInWall(None, None, Images())  # type: ignore[arg-type]
    wall._drawn = (0.0, (drawn,))
    assert await wall.poster(drawn) == ('"t"', b"jpeg")
    assert await wall.poster(other) is None  # the rest of the library never answers there
