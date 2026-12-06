"""#548 — a season's « info » section lists its episodes with what an app shows of them: their still, a short
summary and their length (the series lists its seasons the same way)."""

import httpx
import pytest
from fastapi import FastAPI
from sqlalchemy import text

from portalab.capabilities.media.testkit import library_record
from tests.integration.identity.helpers import login
from tests.integration.media.conftest import MediaHarness, users

pytestmark = pytest.mark.integration


async def test_episodes_carry_still_summary_and_length(
    app: FastAPI, client: httpx.AsyncClient, media: MediaHarness
) -> None:
    await users(app, media, "zoe")
    await media.module.library.upsert(
        [
            library_record("s", kind="series", title="Dark", ids={"tvdb": "334824"}),
            library_record("s1", kind="season", title="Season 1", parent="s", position=1),
            library_record(
                "e1",
                kind="episode",
                title="Secrets",
                parent="s1",
                position=1,
                duration_s=3000,
                overview="A boy goes missing. " * 40,
            ),
            library_record("e2", kind="episode", title="Lies", parent="s1", position=2),
        ],
        media.service(1),
    )
    async with media.database.session() as session:
        season = (
            await session.execute(text("SELECT id FROM media.objects WHERE kind = 'season'"))
        ).scalar_one()
    await login(client, "zoe")
    response = await client.get(f"/api/v1/media/{season}/sections/info")
    assert response.status_code == 200
    children = response.json()["data"]["children"]
    assert [c["title"] for c in children] == ["Secrets", "Lies"]
    first, second = children
    assert first["duration_s"] == 3000 and len(first["overview"]) == 400
    assert second["overview"] is None and second["duration_s"] is None
    assert "image_id" in first and first["image_id"] is None  # no still ingested here
