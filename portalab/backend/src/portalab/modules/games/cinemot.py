"""Issue 265: the day's title to find — a film or a series of the library, the same for every member that
day, guessed letter by letter in a few tries (each letter told right, in the title elsewhere, or absent). Its
kind, year and genres are given; the title is the server's until the game is over.

Issue 518: three levels, chosen before the first guess — easy (two more tries, the director and the two main
actors given, each word's first letter shown), normal (one more try, the director given), hard (as before) —
the score multiplied by the level. The letters found earn clue points (a place found: 2, a letter known to be
elsewhere: 1, each once) that unlock clues one after the other: actors from the least billed, the director,
the tagline with the title masked, a letter revealed. A clue not yet unlocked never leaves the server."""

import random
import re
import secrets
import unicodedata
from datetime import date
from typing import Any
from uuid import UUID

from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert

from portalab.core.db import Database
from portalab.core.errors import ValidationFailed
from portalab.core.ids import new_id
from portalab.core.time import Clock, utc_now
from portalab.modules.games.common import Shared
from portalab.modules.games.models import GameSession, Puzzle
from portalab.modules.games.pool import Item, NoTitles, Pool
from portalab.modules.games.solo import NotNow

GAME = "cinemot"

LEVELS = ("easy", "normal", "hard")
EXTRA_TRIES = {"easy": 2, "normal": 1, "hard": 0}
FACTOR = {"easy": 1, "normal": 2, "hard": 3}
# the clues given from the start, then those unlocked in order (a clue the title lacks is skipped)
GIVEN: dict[str, tuple[str, ...]] = {
    "easy": ("director", "actor1", "actor2"),
    "normal": ("director",),
    "hard": (),
}
LADDER: dict[str, tuple[str, ...]] = {
    "easy": ("actor3", "tagline", "letter", "letter"),
    "normal": ("actor3", "actor2", "actor1", "tagline", "letter"),
    "hard": ("actor3", "director", "actor2", "tagline", "actor1"),
}
# the clue points each unlock needs, rung after rung
RUNGS: dict[str, tuple[int, ...]] = {
    "easy": (3, 6, 10, 15),
    "normal": (3, 6, 10, 14, 19),
    "hard": (4, 8, 13, 18, 24),
}
CAST = 3


def word_of(title: str) -> str | None:
    """A title as letters to find: capitals without accents, its words kept apart — none with figures or
    signs that cannot be typed."""
    plain = unicodedata.normalize("NFKD", title)
    plain = "".join(c for c in plain if not unicodedata.combining(c)).upper()
    plain = re.sub(r"['\u2019\-:,.!?&]", " ", plain)
    words = plain.split()
    if not words or any(not w.isascii() or not w.isalpha() for w in words):
        return None
    return " ".join(words)


def marks(word: str, guess: str) -> str:
    """Per letter: ``c`` in its place, ``p`` in the word elsewhere, ``a`` absent (each letter of the word
    told once)."""
    out = ["a"] * len(guess)
    left: dict[str, int] = {}
    for at, (w, g) in enumerate(zip(word, guess, strict=True)):
        if w == g:
            out[at] = "c"
        else:
            left[w] = left.get(w, 0) + 1
    for at, g in enumerate(guess):
        if out[at] != "c" and left.get(g, 0) > 0:
            out[at] = "p"
            left[g] -= 1
    return "".join(out)


def clue_points(guesses: list[dict[str, str]]) -> int:
    """The clue points the guesses earned: 2 per place found, 1 per letter known to be elsewhere — each
    counted once, however often it is told again."""
    right: set[int] = set()
    elsewhere: set[str] = set()
    for guess in guesses:
        for at, (letter, mark) in enumerate(zip(guess["letters"], guess["marks"], strict=False)):
            if mark == "c":
                right.add(at)
            elif mark == "p":
                elsewhere.add(letter)
    return 2 * len(right) + len(elsewhere)


def mask(text: str | None, word: str) -> str | None:
    """A sentence with the title's words hidden (its short words left: « le », « of »…)."""
    if not text:
        return None
    hidden = {w for w in word.split() if len(w) >= 3}

    def hide(found: re.Match[str]) -> str:
        return "…" if word_of(found.group(0)) in hidden else found.group(0)

    return re.sub(r"[^\W\d_]+", hide, text)[:240]


def clues_of(
    cast: list[str], crew: list[str], tagline: str | None, overview: str | None, word: str
) -> dict[str, Any]:
    """What a title's clues are drawn from, stored with the day's puzzle."""
    told = tagline or (overview.split(". ")[0] if overview else None)
    return {"cast": cast[:CAST], "crew": crew[:2], "tagline": mask(told, word)}


def _value(key: str, clues: dict[str, Any]) -> Any:
    if key == "director":
        return clues.get("crew") or None
    if key.startswith("actor"):
        cast = clues.get("cast") or []
        at = int(key[-1]) - 1
        return cast[at] if at < len(cast) else None
    if key == "tagline":
        return clues.get("tagline")
    return None


def ladder(level: str, clues: dict[str, Any]) -> tuple[list[str], list[str]]:
    """The clues given and those to unlock, in order, for a level — without those the title lacks."""
    given = [k for k in GIVEN[level] if _value(k, clues)]
    rungs = [k for k in LADDER[level] if k == "letter" or (_value(k, clues) and k not in given)]
    return given, rungs


class Cinemot:
    def __init__(self, database: Database, pool: Pool, shared: Shared, *, clock: Clock | None = None) -> None:
        self.database = database
        self.pool = pool
        self.shared = shared
        self.clock = clock
        self.rng: random.Random = secrets.SystemRandom()

    async def puzzle(self, day: date) -> Puzzle:
        async with self.database.session() as session:
            found = await session.get(Puzzle, (GAME, day))
        if found is not None:
            if "clues" not in found.payload:  # a day drawn before the clues (issue 518)
                found = await self._with_clues(found)
            return found
        config = self.shared.open(GAME)
        rules = config.cinemot
        fit = []
        for item in await self.pool.items(config):
            word = word_of(item.title)
            letters = len(word.replace(" ", "")) if word else 0
            if word and rules.min_letters <= letters <= rules.max_letters and len(word.split()) <= 4:
                fit.append((item, word))
        if not fit:
            raise NoTitles("No title fits the day's puzzle.")
        item, word = self.rng.choice(fit)
        payload = {
            "word": word,
            "title": item.title,
            "year": item.year,
            "kind": item.kind,
            "poster": item.poster,
            "genres": list(item.genres[:2]),
            "clues": self._clues(item, word),
        }
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(Puzzle)
                .values(game=GAME, day=day, object_id=item.id, payload=payload)
                .on_conflict_do_nothing()
            )
        async with self.database.session() as session:
            stored = await session.get(Puzzle, (GAME, day))
        assert stored is not None
        return stored

    @staticmethod
    def _clues(item: Item, word: str) -> dict[str, Any]:
        return clues_of(
            [p.name for p in item.cast], [p.name for p in item.crew], item.tagline, item.overview, word
        )

    async def _with_clues(self, puzzle: Puzzle) -> Puzzle:
        item = next((i for i in await self.pool.all() if i.id == puzzle.object_id), None)
        word = str(puzzle.payload["word"])
        clues = self._clues(item, word) if item else {"cast": [], "crew": [], "tagline": None}
        async with self.database.unit_of_work() as uow:
            row = await uow.session.get(Puzzle, (puzzle.game, puzzle.day), with_for_update=True)
            assert row is not None
            if "clues" not in row.payload:
                row.payload = {**row.payload, "clues": clues}
            payload = dict(row.payload)
        puzzle.payload = payload
        return puzzle

    async def _mine(self, user: UUID) -> tuple[GameSession, Puzzle]:
        now = utc_now(self.clock)
        day = await self.shared.today(now)
        puzzle = await self.puzzle(day)
        async with self.database.unit_of_work() as uow:
            await uow.session.execute(
                insert(GameSession)
                .values(
                    id=new_id(),
                    user_id=user,
                    game=GAME,
                    mode="daily",
                    day=day,
                    status="playing",
                    state={"guesses": []},
                    score=0,
                    correct=0,
                    rounds=self.shared.config().cinemot.tries,
                    started_at=now,
                    updated_at=now,
                )
                .on_conflict_do_nothing(
                    index_elements=["user_id", "game", "day"], index_where=text("day IS NOT NULL")
                )
            )
        async with self.database.session() as session:
            row = (
                await session.execute(
                    select(GameSession).where(
                        GameSession.user_id == user, GameSession.game == GAME, GameSession.day == day
                    )
                )
            ).scalar_one()
        return row, puzzle

    @staticmethod
    def _level(row: GameSession) -> str | None:
        level = row.state.get("level")
        if level in LEVELS:
            return str(level)
        return "hard" if row.state.get("guesses") else None  # a game begun before the levels: as it was

    @staticmethod
    def _open(row: GameSession, level: str) -> bool:
        """Whether this level may still be chosen: before the first guess, and no harder than the easiest one
        whose clues were seen."""
        if row.status != "playing" or row.state.get("guesses"):
            return False
        easiest = row.state.get("easiest")
        return easiest not in LEVELS or LEVELS.index(level) <= LEVELS.index(easiest)

    @staticmethod
    def _initials(word: str) -> dict[str, str]:
        out: dict[str, str] = {}
        at = 0
        for part in word.split():
            out[str(at)] = part[0]
            at += len(part)
        return out

    def _view(self, row: GameSession, puzzle: Puzzle) -> dict[str, Any]:
        word = str(puzzle.payload["word"])
        guesses = row.state.get("guesses", [])
        level = self._level(row)
        done = row.status == "done"
        tries = self.shared.config().cinemot.tries
        out: dict[str, Any] = {
            "id": str(row.id),
            "day": puzzle.day.isoformat(),
            "pattern": [len(w) for w in word.split()],
            "hints": {k: puzzle.payload.get(k) for k in ("kind", "year", "genres")},
            "guesses": guesses,
            "tries": row.rounds,
            "status": row.status,
            "won": row.correct > 0,
            "score": row.score,
            "level": level,
            "levels": [
                {"key": k, "tries": tries + EXTRA_TRIES[k], "factor": FACTOR[k], "open": self._open(row, k)}
                for k in LEVELS
            ],
            "clues": [],
            "points": clue_points(guesses),
            "next_at": None,
            "left": 0,
            "revealed": {},
        }
        if level is not None:
            clues = puzzle.payload.get("clues") or {}
            given, rungs = ladder(level, clues)
            reached = len(rungs) if done else self._reached(level, rungs, out["points"])
            out["clues"] = [
                {"key": k, "value": _value(k, clues)} for k in (*given, *rungs[:reached]) if k != "letter"
            ]
            out["next_at"] = RUNGS[level][reached] if reached < len(rungs) else None
            out["left"] = len(rungs) - reached
            revealed = self._initials(word) if level == "easy" else {}
            out["revealed"] = {**revealed, **row.state.get("revealed", {})}
        if done:
            out["answer"] = {
                "title": puzzle.payload["title"],
                "year": puzzle.payload.get("year"),
                "poster": puzzle.payload.get("poster"),
                "id": str(puzzle.object_id),
                "word": word,
            }
        return out

    @staticmethod
    def _reached(level: str, rungs: list[str], points: int) -> int:
        return sum(1 for need in RUNGS[level][: len(rungs)] if points >= need)

    async def today(self, user: UUID) -> dict[str, Any]:
        self.shared.open(GAME)
        row, puzzle = await self._mine(user)
        return self._view(row, puzzle)

    async def choose(self, user: UUID, level: str) -> dict[str, Any]:
        """The level of my day's game, chosen (or changed) before my first guess."""
        if level not in LEVELS:
            raise ValidationFailed("Unknown level.", code="games.level")
        self.shared.open(GAME)
        row, puzzle = await self._mine(user)
        async with self.database.unit_of_work() as uow:
            current = (
                await uow.session.execute(
                    select(GameSession).where(GameSession.id == row.id).with_for_update()
                )
            ).scalar_one()
            if current.status != "playing" or current.state.get("guesses"):
                raise NotNow("The level is chosen before the first guess.")
            easiest = current.state.get("easiest")
            if easiest in LEVELS and LEVELS.index(level) > LEVELS.index(easiest):
                # an easier level's clues seen: no harder one (its score) any more
                raise NotNow("Only an easier level can be chosen now.")
            if easiest not in LEVELS or LEVELS.index(level) < LEVELS.index(easiest):
                easiest = level
            current.state = {**current.state, "level": level, "easiest": easiest}
            current.rounds = self.shared.config().cinemot.tries + EXTRA_TRIES[level]
            current.updated_at = utc_now(self.clock)
            return self._view(current, puzzle)

    def _reveal(
        self, level: str, puzzle: Puzzle, word: str, guesses: list[dict[str, str]], known: dict[str, str]
    ) -> dict[str, str]:
        """The letters revealed by the « letter » clues unlocked so far: places not found yet, in the day's
        order (the same for everyone)."""
        _, rungs = ladder(level, puzzle.payload.get("clues") or {})
        wanted = rungs[: self._reached(level, rungs, clue_points(guesses))].count("letter")
        if len(known) >= wanted:
            return known
        found = {at for g in guesses for at, m in enumerate(g["marks"]) if m == "c"}
        given = self._initials(str(puzzle.payload["word"])) if level == "easy" else {}
        # the same order for everyone that day: a game's draw, not a secret
        order = random.Random(puzzle.day.toordinal()).sample(range(len(word)), len(word))  # noqa: S311
        out = dict(known)
        for at in order:
            if len(out) >= wanted:
                break
            if at not in found and str(at) not in given and str(at) not in out:
                out[str(at)] = word[at]
        return out

    async def guess(self, user: UUID, text: str) -> dict[str, Any]:
        self.shared.open(GAME)
        row, puzzle = await self._mine(user)
        word = str(puzzle.payload["word"]).replace(" ", "")
        letters = (word_of(text) or "").replace(" ", "")
        if len(letters) != len(word):
            raise ValidationFailed(f"The title has {len(word)} letters.", code="games.letters")
        now = utc_now(self.clock)
        async with self.database.unit_of_work() as uow:
            current = (
                await uow.session.execute(
                    select(GameSession).where(GameSession.id == row.id).with_for_update()
                )
            ).scalar_one()
            guesses = list(current.state.get("guesses", []))
            level = self._level(current)
            if level is None:  # no level chosen: the normal one
                level = "normal"
                current.rounds = self.shared.config().cinemot.tries + EXTRA_TRIES[level]
            if current.status != "playing" or len(guesses) >= current.rounds:
                raise NotNow("Today's title is over.")
            told = marks(word, letters)
            guesses.append({"letters": letters, "marks": told})
            revealed = self._reveal(level, puzzle, word, guesses, dict(current.state.get("revealed", {})))
            current.state = {**current.state, "guesses": guesses, "level": level, "revealed": revealed}
            current.updated_at = now
            solved = told == "c" * len(word)
            if solved or len(guesses) >= current.rounds:
                current.status = "done"
                current.finished_at = now
                current.correct = int(solved)
                current.score = (current.rounds - len(guesses) + 1) * 100 * FACTOR[level] if solved else 0
                await self.shared.played(
                    uow.session,
                    user,
                    key=str(current.id),
                    game=GAME,
                    mode="daily",
                    score=current.score,
                    correct=current.correct,
                    rounds=len(guesses),
                    won=solved,
                    at=now,
                    level=level,
                )
            return self._view(current, puzzle)
