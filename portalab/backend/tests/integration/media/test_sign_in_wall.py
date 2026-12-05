"""Issue 545: the sign-in page's wall of posters draws every kind of media of the library (never a title's
parts: an episode, a season, a track), as many of each kind as the others — the largest shelf does not fill
the wall — and serves only the posters it drew."""

from collections import Counter
from uuid import uuid4

import pytest
from sqlalchemy import select

from portalab.capabilities.media.testkit import library_record
from portalab.modules.media.models import Image, MediaObject
from portalab.modules.media.sign_in_wall import SignInWall
from tests.integration.media.conftest import MediaHarness
from tests.integration.privacy.conftest import NOW

pytestmark = pytest.mark.integration


async def test_the_wall_shows_every_kind_of_media_evenly(media: MediaHarness) -> None:
    plex = media.service(1, "plex")
    records = [library_record(f"g{i}", kind="game", title=f"Game {i}") for i in range(60)]
    records += [library_record(f"m{i}", title=f"Film {i}") for i in range(8)]
    records += [library_record(f"b{i}", kind="book", title=f"Book {i}") for i in range(8)]
    records += [library_record(f"e{i}", kind="episode", title=f"Episode {i}") for i in range(8)]
    await media.module.library.upsert(records, plex)
    async with media.database.unit_of_work() as uow:
        for row in (await uow.session.execute(select(MediaObject))).scalars():
            uow.session.add(
                Image(
                    object_id=row.id,
                    role="poster",
                    blob_key=str(uuid4()),
                    content_hash="x" * 64,
                    source_ref=row.title,
                    created_at=NOW,
                )
            )

    wall = SignInWall(media.database, media.module.gate, media.module.images)
    drawn = list(await wall.wall())
    async with media.database.session() as session:
        kinds = Counter(
            (
                await session.execute(
                    select(MediaObject.kind)
                    .join(Image, Image.object_id == MediaObject.id)
                    .where(Image.id.in_(drawn))
                )
            ).scalars()
        )
    assert "episode" not in kinds  # a title's parts never
    assert kinds["movie"] == 8 and kinds["book"] == 8  # the small shelves fully there
    assert kinds["game"] == len(drawn) - 16  # the large one does not crowd them out
    assert list(await wall.wall()) == drawn  # kept a while: one draw for every visitor
    assert await wall.poster(uuid4()) is None
