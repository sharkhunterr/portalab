"""Issue 629: « Discover »'s rails made for the member, so that the page is not the same on every visit.

- What they follow (#299): a person (« With Christopher Nolan »), a followed title's saga, a genre — the
  library's titles they have not seen yet, only when there are enough of them.
- A saga they started (« Continue Harry Potter »): what is left of it, in its order — a game franchise too.
- The best rated games of one of the library's platforms.
- What the members watch most here lately (two members at least per title: nobody's own viewing told) and
  the genre the most watched right now.
- Lower down, « to see again »: their favourites not seen for months.

Which rails come, and their titles' order, change a few times a day (the same within a visit)."""

import math
import random
import time
from collections import defaultdict
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from uuid import UUID

from sqlalchemy import func, select

from portalab.core.db import Database
from portalab.core.time import Clock, utc_now
from portalab.modules.media.discovery.genres import keys_of
from portalab.modules.media.feed import Followed, _is_object
from portalab.modules.media.models import Activity
from portalab.modules.media.taste.features import FAMILY, Index, Trait, Work, fold, genres_of
from portalab.modules.media.taste.service import INTEREST_KINDS, Pick, Taste, TasteService

SIZE = 20  # a rail's titles at most
SLOT_HOURS = 4  # the rails and their order change every four hours
# a rail only with that many titles not seen yet
LEAST = {"person": 3, "title": 2, "genre": 4, "saga": 1, "platform": 4, "hot": 4, "server": 3, "rewatch": 4}
PEOPLE = ("director", "creator", "cast", "author", "narrator", "writer")
TOP = 4  # rails from what the member follows or started, at most
FOLLOWED = 3  # …of which from their follows
SAGAS = 2  # …and sagas started
COHORT = 2  # a title « popular here » when two members at least played it
SERVER_DAYS = 30
HOT_DAYS = 14
KEPT = 600.0  # the server's activity, read again after ten minutes
AGAIN = timedelta(days=180)  # « to see again »: not seen for six months
FAVOURITE = 0.9  # …and loved: seen through, liked


@dataclass(slots=True)
class Rail:
    key: str  # unique on the page: « person:christopher nolan »
    type: str  # person, title, genre, saga, platform, hot, server, rewatch
    name: str | None  # what it is about, as shown — a genre of « Discover » for ``hot`` (« scifi »)
    slot: str  # where it goes: top, middle, bottom
    picks: list[Pick]


@dataclass(slots=True)
class Server:
    """What the members played lately: per work, how many members and plays (30 days), and who played it in
    the last two weeks."""

    members: dict[UUID, int] = field(default_factory=dict)
    plays: dict[UUID, int] = field(default_factory=dict)
    recent: dict[UUID, set[UUID]] = field(default_factory=dict)


def _shuffled(works: Sequence[Work], rng: random.Random, *, order: str = "quality") -> list[Work]:
    """The best first, a little shuffled (a rail is not the same twice); a saga in its order."""
    if order == "saga":
        return sorted(works, key=lambda w: (w.year or 9999, fold(w.title)))
    return sorted(
        works,
        key=lambda w: -((w.quality + 0.4 * math.log1p(w.votes) / 8.5) * (0.85 + 0.3 * rng.random())),
    )


def compose(
    index: Index,
    taste: Taste,
    follows: Sequence[Followed],
    server: Server,
    *,
    kind: str | None,
    rng: random.Random,
    now: datetime,
    hidden: frozenset[UUID] = frozenset(),
) -> list[Rail]:
    """The member's rails: from the library's traits, their taste, what they follow and what is played."""
    families = {FAMILY[k] for i in taste.interests for k in INTEREST_KINDS.get(i, ())} or set(FAMILY.values())
    copies = {(index.works[w].family, fold(index.works[w].title)) for w in taste.known if w in index.works}

    def offered(work: Work) -> bool:
        return (
            work.available
            and work.id not in hidden
            and work.family in families
            and (kind is None or work.kind == kind)
            and taste.verdicts.get(work.id) != "dislike"
        )

    def fresh(work: Work) -> bool:
        return offered(work) and work.id not in taste.known and (work.family, fold(work.title)) not in copies

    holders: dict[Trait, list[Work]] = defaultdict(list)
    for work in index.works.values():
        if fresh(work):
            for trait in work.traits:
                holders[trait].append(work)

    def rail(
        key: str, type_: str, name: str | None, slot: str, works: Sequence[Work], order: str
    ) -> Rail | None:
        if len(works) < LEAST[type_]:
            return None
        picks = [Pick(w, 0.0, None) for w in _shuffled(works, rng, order=order)[:SIZE]]
        return Rail(key, type_, name, slot, picks)

    top: list[Rail] = []
    used: set[Trait] = set()
    # what I follow: a person, a title's saga, a genre — a few of them, not always the same
    candidates: list[Rail] = []
    for follow in rng.sample(list(follows), len(follows)):
        found: Rail | None = None
        if follow.kind == "person":
            key = fold(follow.ref)
            credited = {w.id: w for role in PEOPLE for w in holders.get((role, key), ())}
            found = rail(f"person:{key}", "person", follow.label, "top", list(credited.values()), "quality")
            used.update((role, key) for role in PEOPLE)
        elif follow.kind == "title" and _is_object(follow.ref):
            followed = index.works.get(UUID(follow.ref))
            # its saga (a film's TMDB collection, a book's series, a game's franchise), else its franchise
            own = followed and sorted(
                (t for t in followed.traits if t[0] in ("saga", "franchise")), reverse=True
            )
            for trait in (own or [])[:1]:
                works = [w for w in holders.get(trait, ()) if followed is None or w.id != followed.id]
                label = index.labels.get(trait, trait[1])
                found = rail(f"saga:{trait[1]}", "title", label, "top", works, "saga")
                used.add(trait)
        elif follow.kind == "genre":
            tagged = {w.id: w for key in genres_of(follow.ref) for w in holders.get(("genre", key), ())}
            found = rail(
                f"genre:{fold(follow.ref)}", "genre", follow.label, "top", list(tagged.values()), "quality"
            )
        if found is not None:
            candidates.append(found)
    top.extend(candidates[:FOLLOWED])
    # a saga I started: what is left of it, the sagas I loved most likelier
    started: dict[Trait, float] = defaultdict(float)
    for work_id, weight in taste.weights.items():
        loved = index.works.get(work_id)
        if loved is None or weight <= 0.3:
            continue
        for trait in loved.traits:
            if trait[0] == "saga" and trait not in used:
                started[trait] += weight
    ranked = sorted(started.items(), key=lambda p: -p[1] * (0.6 + 0.8 * rng.random()))
    sagas = 0
    for trait, _ in ranked:
        if sagas >= SAGAS or len(top) >= TOP:
            break
        found = rail(
            f"saga:{trait[1]}",
            "saga",
            index.labels.get(trait, trait[1]),
            "top",
            holders.get(trait, []),
            "saga",
        )
        if found is not None:
            top.append(found)
            sagas += 1
    middle: list[Rail] = []
    # the best rated games of one of the library's platforms (the ones I play likelier)
    if kind in (None, "game") and "games" in families:
        played: dict[Trait, float] = defaultdict(float)
        for work_id, weight in taste.weights.items():
            game = index.works.get(work_id)
            if game is not None and game.kind == "game" and weight > 0:
                for trait in game.traits:
                    if trait[0] == "platform":
                        played[trait] += weight
        platforms = sorted(
            t
            for t, works in holders.items()
            if t[0] == "platform" and sum(w.kind == "game" for w in works) >= LEAST["platform"]
        )
        if platforms:
            trait = rng.choices(platforms, weights=[1.0 + played.get(t, 0.0) for t in platforms])[0]
            found = rail(
                f"platform:{trait[1]}",
                "platform",
                index.labels.get(trait, trait[1]),
                "middle",
                [w for w in holders[trait] if w.kind == "game"],
                "quality",
            )
            if found is not None:
                middle.append(found)
    # the genre the most watched here right now (two members at least), one of the first three
    genres: dict[str, set[UUID]] = defaultdict(set)
    for work_id, members in server.recent.items():
        watched = index.works.get(work_id)
        if watched is None:
            continue
        for key in {k for t in watched.traits if t[0] == "genre" for k in keys_of(index.labels.get(t, t[1]))}:
            genres[key].update(members)
    hot = sorted(((len(m), k) for k, m in genres.items() if len(m) >= COHORT), reverse=True)[:3]
    if hot:
        genre = rng.choice(hot)[1]
        of_genre = {
            w.id: w
            for t, held in holders.items()
            if t[0] == "genre" and genre in keys_of(index.labels.get(t, t[1]))
            for w in held
        }
        found = rail(f"hot:{genre}", "hot", genre, "middle", list(of_genre.values()), "quality")
        if found is not None:
            middle.append(found)
    # popular here: the titles the most members played lately, the ones I have not seen first
    here = sorted(
        (
            index.works[w]
            for w, members in server.members.items()
            if members >= COHORT and w in index.works and offered(index.works[w])
        ),
        key=lambda w: (w.id in taste.known, -server.members[w.id], -server.plays.get(w.id, 0), str(w.id)),
    )
    if len(here) >= LEAST["server"]:
        middle.append(Rail("server", "server", None, "middle", [Pick(w, 0.0, None) for w in here[:SIZE]]))
    rng.shuffle(middle)
    bottom: list[Rail] = []
    # to see again: what I loved and have not seen for months
    again = [
        index.works[w]
        for w, weight in taste.weights.items()
        if weight >= FAVOURITE
        and w in index.works
        and offered(index.works[w])
        and (seen := taste.last.get(w)) is not None
        and now - seen >= AGAIN
    ]
    if len(again) >= LEAST["rewatch"]:
        again.sort(key=lambda w: -taste.weights[w.id] * (0.5 + w.quality / 10) * (0.8 + 0.4 * rng.random()))
        bottom.append(Rail("rewatch", "rewatch", None, "bottom", [Pick(w, 0.0, None) for w in again[:SIZE]]))
    return top + middle + bottom


class Rails:
    def __init__(self, database: Database, taste: TasteService, *, clock: Clock | None = None) -> None:
        self.database = database
        self.taste = taste
        self.clock = clock
        self._server: tuple[float, Server] | None = None

    async def server(self) -> Server:
        """What the members played lately — read again every ten minutes."""
        if self._server is not None and time.monotonic() < self._server[0]:
            return self._server[1]
        now = utc_now(self.clock)
        hot = now - timedelta(days=HOT_DAYS)
        out = Server()
        async with self.database.session() as session:
            rows = await session.execute(
                select(Activity.work_id, Activity.user_id, func.count(), func.max(Activity.started_at))
                .where(
                    Activity.counted.is_(True),
                    Activity.work_id.is_not(None),
                    Activity.user_id.is_not(None),
                    Activity.started_at >= now - timedelta(days=SERVER_DAYS),
                )
                .group_by(Activity.work_id, Activity.user_id)
            )
            for work, user, plays, last in rows.all():
                out.members[work] = out.members.get(work, 0) + 1
                out.plays[work] = out.plays.get(work, 0) + int(plays)
                if last is not None and last >= hot:
                    out.recent.setdefault(work, set()).add(user)
        self._server = (time.monotonic() + KEPT, out)
        return out

    async def rails(
        self,
        user: UUID,
        follows: Sequence[Followed],
        *,
        kind: str | None = None,
        hidden: frozenset[UUID] = frozenset(),
    ) -> list[Rail]:
        index = await self.taste.index()
        taste = await self.taste.taste(user, index)
        now = utc_now(self.clock)
        # the same rails within a visit, others a few hours later
        rng = random.Random(f"{user}:{now:%Y-%m-%d}:{now.hour // SLOT_HOURS}:{kind or 'all'}")  # noqa: S311
        return compose(index, taste, follows, await self.server(), kind=kind, rng=rng, now=now, hidden=hidden)
