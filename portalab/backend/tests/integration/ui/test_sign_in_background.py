"""Issue 545: the sign-in page's background is answered without a session — the administrator's (the neutral
one when no media server gives posters), whatever a browser asks for — and a poster outside the wall's draw
never answers (the rest of the library stays closed)."""

from uuid import uuid4

import httpx
from fastapi import FastAPI

from tests.ui_fixtures import UiHarness


async def test_the_sign_in_page_gets_its_background_without_a_session(
    app: FastAPI, client: httpx.AsyncClient, ui: UiHarness
) -> None:
    answer = await client.get("/api/v1/auth/sign-in-background")
    assert answer.status_code == 200, answer.text
    assert answer.json()["kind"] in ("neutral", "posters")
    asked = await client.get("/api/v1/auth/sign-in-background", params={"look": "nothing-like-it"})
    assert asked.status_code == 200 and asked.json()["kind"] in ("neutral", "posters")
    assert (await client.get("/api/v1/auth/sign-in-background", params={"look": "../x"})).status_code == 422
    poster = await client.get(f"/api/v1/auth/sign-in-background/posters/{uuid4()}")
    assert poster.status_code == 404  # never a poster that is not on the wall
    assert (await client.get("/api/v1/visuals/sign-in-backgrounds")).status_code == 401
