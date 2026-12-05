"""Issue 545: the public sign-in page's wall of posters — drawn at random from the library, every kind of
media at once (films, series, books, audiobooks, games, albums… — never an episode, a season or a track: a
title's parts), as many of each kind as the others so the largest shelf does not fill the wall. Shown to
every visitor (the owner's choice: anonymous visitors included), so never a title rated 16 or more. The draw
is kept a while (a few queries for every visitor) and only a poster of the current or the previous draw is
served: the wall's addresses never open the rest of the library."""

import asyncio
import math
import secrets
import time
from collections.abc import Sequence
from itertools import chain, zip_longest
from uuid import UUID

from sqlalchemy import distinct, func, select

from portalab.capabilities.media_core import BASELINE, default_media_types
from portalab.core.db import Database
from portalab.modules.media.models import Image, MediaObject
from portalab.modules.media.restrictions import TitleGate

DRAW = 40  # posters on the wall
MINIMUM = 12  # fewer: no wall (the neutral background)
KEEP_S = 600.0  # a draw is kept ten minutes
ADULT = 16  # the visitors' wall leaves out the titles rated this age or more


class SignInWall:
    def __init__(self, database: Database, gate: TitleGate, images: object) -> None:
        self.database = database
        self.gate = gate
        self.images = images  # ``ImageService``: ``content(image_id, known)``
        self._drawn: tuple[float, tuple[UUID, ...]] | None = None
        self._before: frozenset[UUID] = frozenset()  # the previous draw — a page still showing it
        self._lock = asyncio.Lock()

    async def wall(self) -> Sequence[UUID]:
        if self._drawn is not None and time.monotonic() - self._drawn[0] < KEEP_S:
            return self._drawn[1]
        async with self._lock:
            if self._drawn is not None and time.monotonic() - self._drawn[0] < KEEP_S:
                return self._drawn[1]
            drawn = await self._draw()
            self._before = frozenset(self._drawn[1]) if self._drawn is not None else frozenset()
            self._drawn = (time.monotonic(), drawn)
            return drawn

    async def _draw(self) -> tuple[UUID, ...]:
        try:
            ages = await self.gate.rated_ages()
        except Exception:
            ages = {}
        adult = {object_id for object_id, age in ages.items() if age is not None and age >= ADULT}
        parts = {kind for kind, parents, _ in BASELINE if parents} | {  # episodes, seasons, tracks…
            kind.kind for kind in default_media_types.all() if kind.parent_kinds
        }
        shown = (
            MediaObject.status == "active",
            MediaObject.available.is_(True),
            MediaObject.kind.not_in(parts),
        )
        async with self.database.session() as session:
            kinds = list(
                (
                    await session.execute(
                        select(distinct(MediaObject.kind))
                        .join(Image, (Image.object_id == MediaObject.id) & (Image.role == "poster"))
                        .where(*shown)
                    )
                ).scalars()
            )
            share = math.ceil(DRAW * 2 / max(len(kinds), 1))  # some are left out for their rating
            shelves = []
            for kind in kinds:
                shelves.append(
                    (
                        await session.execute(
                            select(Image.id, MediaObject.id)
                            .join(MediaObject, MediaObject.id == Image.object_id)
                            .where(Image.role == "poster", MediaObject.kind == kind, *shown)
                            .order_by(func.random())
                            .limit(share)
                        )
                    ).all()
                )
        # one of each kind in turn, the titles rated too high left out, then mixed
        turns = [row for row in chain.from_iterable(zip_longest(*shelves)) if row is not None]
        kept = [image_id for image_id, object_id in turns if object_id not in adult][:DRAW]
        secrets.SystemRandom().shuffle(kept)
        return tuple(kept) if len(kept) >= MINIMUM else ()

    async def poster(self, image_id: UUID, known: str | None = None) -> tuple[str, bytes | None] | None:
        drawn = self._drawn[1] if self._drawn is not None else ()
        if image_id not in drawn and image_id not in self._before:
            return None
        try:
            tag, content = await self.images.content(image_id, known)  # type: ignore[attr-defined]
        except Exception:
            return None
        return str(tag), content
