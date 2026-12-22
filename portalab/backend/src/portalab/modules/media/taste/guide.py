"""Issue 650: « Une envie ? » as questions — for a member who does not know what to look for.

First the kind (a film, a series, a book, an audiobook, a game: only those the library has), then the
assistant asks one question at a time, the next one chosen from the answers so far: a mood, genres that
tempt, a console, a length, years, the titles' reputation, who watches. Each question and its choices come
from the model as data, and the code keeps them to what the library holds:

- the topics are the code's (``TOPICS_OF`` a kind), the model only chooses which one comes next and words it;
- the genres, consoles and decades offered are those of the titles the member may open that still fit the
  answers, each with how many there are (a choice no title has is not offered);
- a mood the model offers is a label, theme words and genres of the library's own list (checked again when
  it comes back as an answer).

The answers make the same ``Criteria`` as a wish said in a sentence, and the titles are found and chosen the
same way (``MoodFinder.choose``). Nothing is kept between questions: each request carries the answers so
far, so an earlier answer is changed by sending the answers up to it again."""

import datetime as dt
import time
from collections import Counter
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from portalab.capabilities.ai import FEATURE_MOOD_QUESTION, AIError
from portalab.core.authz_port import Principal
from portalab.modules.media.observability import log
from portalab.modules.media.taste.features import KINDS, Index, Work, fold
from portalab.modules.media.taste.mood import (
    HIDDEN_ABOVE,
    KIDS_AGE,
    KIDS_GENRES,
    KIND_NAMES,
    RATED_VOTES,
    WORST_BELOW,
    Criteria,
    MoodFinder,
    Progress,
    step,
    words,
)

# the questions a kind may get, in the order the code asks them when the model cannot choose
TOPICS_OF: dict[str, tuple[str, ...]] = {
    "movie": ("mood", "genres", "themes", "length", "era", "reputation", "audience"),
    "series": ("mood", "genres", "themes", "era", "reputation", "audience"),
    "book": ("mood", "genres", "themes", "era", "reputation", "audience"),
    "audiobook": ("mood", "genres", "themes", "era", "reputation"),
    "game": ("mood", "genres", "themes", "platform", "era", "reputation", "audience"),
}
TOPICS = ("kind", "mood", "genres", "themes", "platform", "length", "era", "reputation", "audience")
# several choices may be ticked; one for the others
MULTIPLE = frozenset({"mood", "genres", "themes", "era"})
MAX_QUESTIONS = 6  # after the kind: then the titles are proposed
MAX_WORDS = 18  # a longer question lists its choices (they are buttons): the page's own words instead
THEMES_OFFERED = 40  # the library's keywords the model chooses themes among, most titles first
ENOUGH_AFTER = 2  # the model may stop asking once this many questions are answered
FEW = 5  # this few titles left: asking more would not help
MAX_CHOICES = 8
OFFERED = 25  # the genres (or consoles) the model chooses among, most titles first
MAX_MOODS = 6
MAX_QUESTION = 140
MAX_LABEL = 40
RECENT_YEARS = 3
# a length (minutes, from and to), a reputation (a Criteria field and its value), the youngest viewer's age
LENGTHS: dict[str, tuple[int | None, int | None]] = {
    "short": (None, 90),
    "normal": (90, 120),
    "long": (120, None),
}
REPUTATIONS = {
    "best": ("rating", "best"),
    "popular": ("popularity", "popular"),
    "hidden": ("popularity", "hidden"),
    "worst": ("rating", "worst"),
}
TEENS_AGE = 13
AUDIENCES = ("kids", "teens", "adults")
# how the model reads each topic and the answers (the question it writes is in the member's language)
_TOPIC_NAMES = {
    "mood": "the mood or feeling they are after",
    "genres": "genres that tempt them",
    "themes": "themes or subjects within those genres",
    "platform": "the console or system they play on",
    "length": "how long a film",
    "era": "when it came out",
    "reputation": "acclaimed, popular, a hidden gem, or a so-bad-it's-good",
    "audience": "who watches, reads or plays with them (the youngest one's age)",
}
_FIXED_NAMES = {
    "length": {"short": "short (under 1 h 30)", "normal": "1 h 30 to 2 h", "long": "long (over 2 h)"},
    "reputation": {
        "best": "the best rated",
        "popular": "the most popular",
        "hidden": "hidden gems, little known",
        "worst": "so bad it's good",
    },
    "audience": {"kids": "with children under 10", "teens": "with teenagers", "adults": "adults only"},
}


@dataclass(slots=True)
class Choice:
    id: str
    label: str = ""  # empty for the code's own choices (a length, a reputation…): the page words them
    count: int | None = None  # how many titles it leaves (unknown for a mood or a length)
    themes: list[str] = field(default_factory=list)  # a mood's words
    genres: list[str] = field(default_factory=list)  # a mood's genres (folded keys)


@dataclass(slots=True)
class Answer:
    topic: str
    choices: list[Choice]


@dataclass(slots=True)
class Question:
    topic: str
    text: str | None  # the model's words; None: the page's own
    multiple: bool
    choices: list[Choice]


@dataclass(slots=True)
class GuideStep:
    question: Question | None  # None: enough is known, the titles may be proposed
    matching: int  # the titles the member may open that fit the answers so far
    understood: dict[str, Any]


@dataclass(slots=True)
class _Read:
    """The answers, kept to what the library holds: the criteria, and those without a mood or a length (a
    title's count needs neither its overview nor its length)."""

    kind: str | None
    criteria: Criteria
    hard: Criteria
    answered: list[Answer]


class MoodGuide:
    def __init__(self, finder: MoodFinder) -> None:
        self.finder = finder

    # --- the answers ----------------------------------------------------------------------------------
    @staticmethod
    def kind_genres(index: Index, kind: str) -> dict[str, str]:
        """A kind's genres (folded key → name), those of its available titles."""
        out: dict[str, str] = {}
        for work in index.works.values():
            if work.available and work.kind == kind:
                for trait in work.traits:
                    if trait[0] == "genre" and trait[1] not in out:
                        out[trait[1]] = index.labels.get(trait, trait[1])
        return out

    @staticmethod
    def present(index: Index, within: Iterable[str] = ()) -> Counter[str]:
        """The kinds the library holds titles of (and how many), kept to those ticked on the page (issue
        659: none ticked, every kind)."""
        present = Counter(w.kind for w in index.works.values() if w.available)
        kept = {k for k in within if k in KINDS}
        return Counter({k: n for k, n in present.items() if n and (not kept or k in kept)})

    def read(self, answers: Sequence[Answer], index: Index, within: Iterable[str] = ()) -> _Read:
        """The answers as criteria — an unknown topic or choice is left out, the last answer to a topic
        counts, and the kind comes first (a topic another kind would get is dropped; one kind ticked on the
        page is that kind, not asked)."""
        by_topic: dict[str, Answer] = {}
        for answer in answers:
            if answer.topic in TOPICS:
                by_topic[answer.topic] = answer
        kind_answer = by_topic.pop("kind", None)
        kind = next((c.id for c in (kind_answer.choices if kind_answer else []) if c.id in KINDS), None)
        present = self.present(index, within)
        if kind is None and len(present) == 1:
            kind = next(iter(present))
        criteria, hard = Criteria(), Criteria()
        answered: list[Answer] = []
        if kind is None:
            return _Read(None, criteria, hard, answered)
        criteria.kind = hard.kind = kind
        answered.append(Answer("kind", [Choice(kind)]))
        genres = self.kind_genres(index, kind)
        for topic in TOPICS_OF[kind]:
            given = by_topic.get(topic)
            if given is None:
                continue
            kept = self._apply(topic, given.choices, criteria, hard, genres, index)
            answered.append(Answer(topic, kept))
        return _Read(kind, criteria, hard, answered)

    def _apply(
        self,
        topic: str,
        choices: Sequence[Choice],
        criteria: Criteria,
        hard: Criteria,
        genres: Mapping[str, str],
        index: Index,
    ) -> list[Choice]:
        """One answer into the criteria; the choices it kept (none: « no preference »)."""
        ids = [c.id for c in choices]
        if topic == "mood":
            kept = []
            for choice in choices[:MAX_MOODS]:
                label = " ".join(choice.label.split())[:MAX_LABEL]
                themes = [w for t in choice.themes[:8] for w in words(t)][:8]
                keys = [g for g in (fold(g) for g in choice.genres[:3]) if g in genres]
                if not label:
                    continue
                kept.append(Choice(choice.id[:60], label, themes=themes, genres=keys))
                criteria.themes |= set(themes) | set(words(label))
                criteria.genres += [g for g in keys if g not in criteria.genres]
                # the titles counted, and the choices offered after it, are of the mood's genres
                hard.also += [g for g in keys if g not in hard.also]
            return kept
        if topic == "themes":
            kept = []
            for choice in choices[:MAX_CHOICES]:
                keyword = fold(choice.id)
                if ("keyword", keyword) not in index.labels or keyword in {c.id for c in kept}:
                    continue
                named = " ".join(choice.label.split())[:MAX_LABEL] or index.labels[("keyword", keyword)]
                kept.append(Choice(keyword, named))
            for target in (criteria, hard):
                target.keywords += [c.id for c in kept if c.id not in target.keywords]
            return kept
        if topic == "genres":
            keys = [g for g in dict.fromkeys(fold(i) for i in ids) if g in genres][:MAX_CHOICES]
            for target in (criteria, hard):
                target.genres += [g for g in keys if g not in target.genres]
            return [Choice(g, genres[g]) for g in keys]
        if topic == "platform":
            known = {t[1] for t in index.labels if t[0] == "platform"}
            key = next((fold(i) for i in ids if fold(i) in known), None)
            if key is None:
                return []
            label = index.labels.get(("platform", key), key)
            criteria.platform = hard.platform = label
            return [Choice(key, label)]
        if topic == "length":
            key = next((i for i in ids if i in LENGTHS), None)
            if key is None:
                return []
            criteria.min_minutes, criteria.max_minutes = LENGTHS[key]
            return [Choice(key)]
        if topic == "era":
            years = _era(ids)
            if years is None:
                return []
            criteria.year_from, criteria.year_to = hard.year_from, hard.year_to = years
            return [Choice(i) for i in dict.fromkeys(ids) if i == "recent" or _decade(i) is not None]
        if topic == "reputation":
            key = next((i for i in ids if i in REPUTATIONS), None)
            if key is None:
                return []
            name, value = REPUTATIONS[key]
            for target in (criteria, hard):
                setattr(target, name, value)
            return [Choice(key)]
        if topic == "audience":
            key = next((i for i in ids if i in AUDIENCES), None)
            if key is None:
                return []
            for target in (criteria, hard):
                target.for_kids = key == "kids"
                target.max_age = TEENS_AGE if key == "teens" else None
            return [Choice(key)]
        return []

    # --- the titles that fit, and each choice's share of them -----------------------------------------
    async def _pool(self, principal: Principal, hard: Criteria, index: Index) -> tuple[list[Work], Any]:
        blocked = await self.finder.gate.blocked(principal)
        ages = await self.finder.gate.rated_ages()
        pool = [
            work
            for work in index.works.values()
            if work.available and work.id not in blocked and hard.fits(work, ages)
        ]
        return pool, ages

    @staticmethod
    def offered(
        topic: str,
        pool: Sequence[Work],
        index: Index,
        ages: Mapping[UUID, int | None],
        first: Sequence[str] = (),
    ) -> list[Choice]:
        """What a topic offers among the titles that still fit, most titles first (a decade in time order,
        the mood's genres before the others: ``first``); none a title has. A mood is the model's to offer."""
        if topic == "genres":
            counts = Counter(t for w in pool for t in w.traits if t[0] == "genre")
            ranked = sorted(counts.most_common(OFFERED), key=lambda c: c[0][1] not in first)
            return [Choice(t[1], index.labels.get(t, t[1]), n) for t, n in ranked]
        if topic == "themes":
            counts = Counter(t for w in pool for t in w.traits if t[0] == "keyword")
            telling = [(t, n) for t, n in counts.most_common() if 2 <= n < len(pool)][:THEMES_OFFERED]
            return [Choice(t[1], index.labels.get(t, t[1]), n) for t, n in telling]
        if topic == "platform":
            counts = Counter(t for w in pool for t in w.traits if t[0] == "platform")
            return [Choice(t[1], index.labels.get(t, t[1]), n) for t, n in counts.most_common(OFFERED)]
        if topic == "era":
            decades = Counter((w.year // 10) * 10 for w in pool if w.year)
            this_year = dt.datetime.now(dt.UTC).year
            recent = sum(1 for w in pool if w.year and w.year >= this_year - RECENT_YEARS)
            out = [Choice(str(d), "", n) for d, n in sorted(decades.items())]
            return [*out, Choice("recent", "", recent)] if recent else out
        if topic == "reputation":
            rated = [w for w in pool if w.votes >= RATED_VOTES]
            return [
                Choice("best", "", len(rated)),
                Choice("popular", "", len(rated)),
                Choice("hidden", "", sum(1 for w in rated if w.quality >= HIDDEN_ABOVE)),
                Choice("worst", "", sum(1 for w in rated if w.quality < WORST_BELOW)),
            ]
        if topic == "audience":

            def under(work: Work, limit: int, kids: bool) -> bool:
                age = ages.get(work.id)
                if age is None:
                    return not kids or bool(KIDS_GENRES & {t[1] for t in work.traits if t[0] == "genre"})
                return age <= limit

            return [
                Choice("kids", "", sum(1 for w in pool if under(w, KIDS_AGE, True))),
                Choice("teens", "", sum(1 for w in pool if under(w, TEENS_AGE, False))),
                Choice("adults", "", len(pool)),
            ]
        if topic == "length":
            return [Choice(key) for key in LENGTHS]
        return []

    # --- the next question ----------------------------------------------------------------------------
    async def next(
        self,
        principal: Principal,
        answers: Sequence[Answer],
        language: str,
        progress: Progress | None = None,
        within: Iterable[str] = (),
    ) -> GuideStep:
        """The next question (``progress``: the model loading, then the question being written)."""
        ai = self.finder.ready()
        index = await self.finder.taste.index()
        read = self.read(answers, index, within)
        if read.kind is None:
            present = self.present(index, within)
            kinds = [Choice(k, "", present[k]) for k in KINDS if present[k]]
            matching = sum(present.values())
            return GuideStep(Question("kind", None, False, kinds), matching, read.criteria.understood(index))
        pool, ages = await self._pool(principal, read.hard, index)
        understood = read.criteria.understood(index)
        done = {a.topic for a in read.answered}
        asked = len(read.answered) - 1
        left: dict[str, list[Choice]] = {}
        for topic in TOPICS_OF[read.kind]:
            if topic in done or (topic == "themes" and not ({"genres", "mood"} & done)):
                continue  # themes within the genres (or the mood) answered
            offered = self.offered(topic, pool, index, ages, read.hard.also)
            choices = [c for c in offered if c.count is None or c.count]
            narrows = any(c.count is None or c.count < len(pool) for c in choices)
            if topic == "mood" or (len(choices) >= 2 and narrows):
                left[topic] = choices  # a single choice, or choices that all leave every title, ask nothing
        if not left or asked >= MAX_QUESTIONS or (asked and len(pool) <= FEW):
            return GuideStep(None, len(pool), understood)
        question = await self._ask(ai, principal, read, left, len(pool), index, language, progress)
        return GuideStep(question, len(pool), understood)

    async def _ask(
        self,
        ai: Any,
        principal: Principal,
        read: _Read,
        left: Mapping[str, list[Choice]],
        matching: int,
        index: Index,
        language: str,
        progress: Progress | None = None,
    ) -> Question | None:
        """The model's next question (None: it says enough is known); the code's own when it cannot."""
        kind = read.kind or "movie"
        genres = self.kind_genres(index, kind)

        async def writing() -> None:
            await step(progress, "question")

        await step(progress, "model")
        started = time.monotonic()
        try:
            raw = await ai.ask(
                principal,
                self.prompt(language),
                self.state(read, left, matching, index),
                self.schema(left, sorted(genres)),
                max_tokens=600,
                on_answer=writing,
            )
            outcome = "ok"
        except AIError:
            log.warning("mood question not asked by the model")
            raw, outcome = {}, "error"
        latency = int((time.monotonic() - started) * 1000)
        await ai.used(principal, FEATURE_MOOD_QUESTION, outcome, latency)
        asked = len(read.answered) - 1
        if raw.get("enough") is True and asked >= ENOUGH_AFTER:
            return None
        return self.question(raw, left, genres)

    @staticmethod
    def question(
        raw: Mapping[str, Any], left: Mapping[str, list[Choice]], genres: Mapping[str, str]
    ) -> Question | None:
        """The model's question, kept to the topics and choices the code offers (None: nothing left to
        ask — only a mood was, and the model could not word one)."""
        order = list(left)
        topic = raw.get("topic") if raw.get("topic") in left else None
        text = raw.get("question")
        text = " ".join(text.split()) if isinstance(text, str) and text.strip() else None
        if text and (len(text) > MAX_QUESTION or len(text.split()) > MAX_WORDS or text.count(",") >= 3):
            text = None  # it lists the choices, shown as buttons: the page's own words
        if topic == "mood":
            moods: list[Choice] = []
            for item in raw.get("moods") or []:
                if not isinstance(item, Mapping) or not isinstance(item.get("label"), str):
                    continue
                label = " ".join(item["label"].split())[:MAX_LABEL]
                themes = [w for t in _strings(item.get("themes"))[:6] for w in words(t)][:8]
                keys = [g for g in (fold(g) for g in _strings(item.get("genres"))[:3]) if g in genres]
                # a genre's name is no mood (the genres are asked apart)
                if label and fold(label) not in genres and fold(label) not in {fold(m.label) for m in moods}:
                    moods.append(Choice(f"mood-{len(moods) + 1}", label, None, themes, keys))
            if len(moods) >= 2:
                return Question("mood", text, True, moods[:MAX_MOODS])
            topic = None  # a mood the model could not word: the next topic instead
        if topic is None:
            topic = next((t for t in order if t != "mood"), None)
            text = None  # its words were for another question
            if topic is None:
                return None
        offered = left[topic]
        if topic in ("genres", "platform"):
            wanted = [fold(c) for c in _strings(raw.get("choices"))]
            by_id = {c.id: c for c in offered}
            chosen = [by_id[i] for i in dict.fromkeys(wanted) if i in by_id][:MAX_CHOICES]
            if len(chosen) < 2:
                chosen = offered[:MAX_CHOICES]
            offered = chosen
        if topic == "themes":
            # the library's keywords (in English), as the model words them in the member's language
            by_id = {c.id: c for c in offered}
            named: list[Choice] = []
            for item in raw.get("themes") or []:
                if not isinstance(item, Mapping):
                    continue
                key = fold(str(item.get("id") or ""))
                label = " ".join(str(item.get("label") or "").split())[:MAX_LABEL]
                if key in by_id and key not in {c.id for c in named}:
                    found = by_id[key]
                    named.append(Choice(key, label or found.label, found.count))
            offered = named[:MAX_CHOICES] if len(named) >= 2 else offered[:MAX_CHOICES]
        return Question(topic, text, topic in MULTIPLE, offered)

    @staticmethod
    def prompt(language: str) -> str:
        language = _LANGUAGES.get(language.split("-")[0].lower(), language)
        return (
            "You help a member of a media library who does not know what they want, by asking one short "
            "question at a time. Given what they answered so far, choose the topic among those left that "
            "would best narrow down what they would enjoy, and write its question: friendly, 12 words at "
            f"most, in the language « {language} », addressed to the member; never list the choices in "
            "it, they are shown as buttons. Every choice must fit the answers already given: after a "
            "troubling mood, no comedy; after « with children », nothing frightening. For genres or a "
            "console, choose up to 8 of the choices listed (their ids), the most fitting first. For themes, "
            "choose up to 8 of the keywords listed (their ids) that fit the answers, each with a short "
            f"label (1 to 4 words) translated into {language} (the keywords are English). For a mood, write "
            "up to 6 moods instead, each a feeling or an occasion and never a genre's name (like « laugh "
            "out loud », « be moved », « get scared », « escape », « unwind », « think »): a short label "
            "(1 to 3 words, same language, capitalised), theme words a fitting title's summary could "
            "contain, and up to 3 genre ids from the list. Set enough to true only "
            "when the answers already say enough to choose well. Answer with JSON only."
        )

    @staticmethod
    def state(read: _Read, left: Mapping[str, list[Choice]], matching: int, index: Index) -> str:
        lines = [f"Kind: {KIND_NAMES[read.kind or 'movie']}", "Answers so far:"]
        for answer in read.answered[1:]:
            said = ", ".join(_name(answer.topic, c) for c in answer.choices) or "no preference"
            lines.append(f"- {_TOPIC_NAMES[answer.topic]}: {said}")
        if len(read.answered) == 1:
            lines.append("- none yet")
        lines.append(f"Titles that fit so far: {matching}")
        lines.append("Topics left:")
        for topic, choices in left.items():
            if topic == "mood":
                lines.append(f"- mood: {_TOPIC_NAMES['mood']} (you write the moods)")
                continue
            shown = THEMES_OFFERED if topic == "themes" else OFFERED
            listed = ", ".join(
                (c.id if _name(topic, c) == c.id else f"{c.id}={_name(topic, c)}")
                + (f" ({c.count})" if c.count is not None else "")
                for c in choices[:shown]
            )
            lines.append(f"- {topic}: {_TOPIC_NAMES[topic]} — {listed}")
        return "\n".join(lines)

    @staticmethod
    def schema(left: Mapping[str, list[Choice]], genres: list[str]) -> dict[str, Any]:
        ids = sorted({c.id for topic, cs in left.items() if topic in ("genres", "platform") for c in cs})
        keywords = [c.id for c in left.get("themes", [])]
        theme = {
            "type": "object",
            "properties": {
                "id": {"enum": keywords or [""]},
                "label": {"type": "string", "maxLength": MAX_LABEL},
            },
            "required": ["id", "label"],
            "additionalProperties": False,
        }
        mood = {
            "type": "object",
            "properties": {
                "label": {"type": "string", "maxLength": MAX_LABEL},
                "themes": {"type": "array", "items": {"type": "string"}, "maxItems": 6},
                "genres": {"type": "array", "items": {"enum": genres or [""]}, "maxItems": 3},
            },
            "required": ["label", "themes", "genres"],
            "additionalProperties": False,
        }
        properties: dict[str, Any] = {
            "topic": {"enum": list(left)},
            "question": {"type": "string", "maxLength": MAX_QUESTION},
            "choices": {"type": "array", "items": {"enum": ids or [""]}, "maxItems": MAX_CHOICES},
            "moods": {"type": "array", "items": mood, "maxItems": MAX_MOODS},
            "themes": {"type": "array", "items": theme, "maxItems": MAX_CHOICES},
            "enough": {"type": "boolean"},
        }
        return {
            "type": "object",
            "properties": properties,
            "required": list(properties),
            "additionalProperties": False,
        }

    # --- the titles -----------------------------------------------------------------------------------
    def wish(
        self, answers: Sequence[Answer], index: Index, within: Iterable[str] = ()
    ) -> tuple[Criteria, str]:
        """The criteria of the answers, and the answers as the model choosing the titles reads them."""
        read = self.read(answers, index, within)
        lines = [f"Kind: {KIND_NAMES[read.kind]}" if read.kind else "Kind: any"]
        for answer in read.answered[1:]:
            if answer.choices:
                said = ", ".join(_name(answer.topic, c) for c in answer.choices)
                lines.append(f"{_TOPIC_NAMES[answer.topic]}: {said}")
        return read.criteria, ". ".join(lines)


# the member's language as the model reads it best (« fr » is too short a hint for a small model)
_LANGUAGES = {
    "fr": "French",
    "en": "English",
    "de": "German",
    "es": "Spanish",
    "it": "Italian",
    "pt": "Portuguese",
    "nl": "Dutch",
}


def _decade(value: str) -> int | None:
    return int(value) if value.isdigit() and len(value) == 4 and value.endswith("0") else None


def _era(ids: Sequence[str]) -> tuple[int | None, int | None] | None:
    """The years the decades (and « recent ») ticked cover, from the first to the last."""
    this_year = dt.datetime.now(dt.UTC).year
    spans = [(d, d + 9) for d in (_decade(i) for i in ids) if d is not None and 1870 <= d <= this_year]
    if "recent" in ids:
        spans.append((this_year - RECENT_YEARS, this_year))
    if not spans:
        return None
    return min(s for s, _ in spans), max(e for _, e in spans)


def _name(topic: str, choice: Choice) -> str:
    if topic in _FIXED_NAMES:
        return _FIXED_NAMES[topic].get(choice.id, choice.id)
    if topic == "era":
        return "the last few years" if choice.id == "recent" else f"the {choice.id}s"
    return choice.label or choice.id


def _strings(value: Any) -> list[str]:
    return [v for v in value if isinstance(v, str)] if isinstance(value, list) else []
