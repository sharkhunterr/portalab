"""Issue 647: « Une envie ? » — a member says in a sentence what they feel like (« un truc drôle et pas trop
long avec les enfants », « un jeu de plateforme rétro sur Super Nintendo ») and gets up to five titles of
the library, each with a line saying why.

A small model (the one set in Settings > AI, e.g. an 8B) is asked twice, for what it is good at:

1. *understanding* — the wish turned into criteria (a kind, a platform, genres from the library's own list,
   a length, years, for children, titles it names, theme words). Every hard constraint carries the words of
   the wish it comes from: one the member did not say is dropped by the code, so the model cannot invent a
   year range or a length;
2. *choosing* — among at most fifteen candidates the code found and ranked (the criteria, the theme words
   in the overviews, the titles' quality, the member's taste; one per saga), it picks up to five by their
   number and says why; a number not on the list is dropped, and fewer than five — or none — is an answer.

Nothing the viewer may not open reaches the model: the titles a household profile's age rating keeps from
it are left out before the list is written, and only available titles are offered.

While it works, ``find`` tells where it is (``STEPS``): the model loading, the wish read, the library
searched, the titles chosen, the lines written — the page shows them as they come."""

import asyncio
import math
import re
import time
import unicodedata
from collections import Counter
from collections.abc import Awaitable, Callable, Iterable, Mapping
from dataclasses import dataclass, field
from typing import Any
from uuid import UUID

from sqlalchemy import Integer, cast, select

from portalab.capabilities.ai import FEATURE_MOOD, FEATURE_MOOD_GUIDE, STRUCTURED, AIError, AiStructured
from portalab.capabilities.registry import CapabilityRegistry
from portalab.core.authz_port import Principal
from portalab.core.db import Database
from portalab.core.errors import Unavailable
from portalab.modules.media.models import MediaObject, ObjectMetadata
from portalab.modules.media.observability import log
from portalab.modules.media.restrictions import TitleGate
from portalab.modules.media.taste.features import KINDS, Index, Work, fold, saga_key
from portalab.modules.media.taste.service import TasteService

MAX_WISH = 300
MAX_PICKS = 5
CANDIDATES = 15  # unless the Admin sets another number (Settings > AI)
PER_KIND = 0.4  # a wish of any kind: a mix of kinds among the candidates (a share of them each at most)
GENRES_SHOWN = 25
PLATFORMS_SHOWN = 30
KIDS_AGE = 10
# where an answer is: the model loads and reads the wish (« model »), turns it into criteria
# (« understand »), the code searches the library (« search »), the model reads the candidates (« choose »,
# with their number) and writes why each fits (« write »)
STEPS = ("model", "understand", "search", "choose", "write")
Progress = Callable[[str, int | None], Awaitable[None]]
KIDS_GENRES = {"familial", "animation", "jeunesse", "enfants", "children", "kids"}
KIND_NAMES = {
    "movie": "film",
    "series": "series",
    "book": "book or comic",
    "audiobook": "audiobook",
    "game": "video game",
}
# what a hard constraint's own words must say: a length is said with « court », « long », « minutes »…;
# years with a number, « années 80 », « récent »… (a model that put « science-fiction » there invented it)
_ERA = re.compile(
    r"\d|annee|vieux|ancien|recent|classique|retro|nouveau|siecle|epoque|old|classic|new|decade|century"
)
# a platform is said with a console's or a system's name (« rétro » names none: a model that put « NES,
# SNES » there invented them)
_PLATFORM = re.compile(
    r"nintendo|\bn?snes\b|\bnes\b|famicom|\bn64\b|game ?boy|\bgb[ac]?\b|\b3?ds\b|switch|\bwii|gamecube|"
    r"sega|mega ?drive|genesis|master ?system|saturn|dreamcast|game ?gear|playstation|\bps[1-5xp]?\b|"
    r"\bvita\b|xbox|atari|amiga|commodore|\bc64\b|\bmsx\b|\bpc\b|windows|\bdos\b|arcade|neo ?geo|"
    r"\bmac\b|linux|android|\bios\b|iphone|amstrad|spectrum|\bturbografx|pc ?engine|jaguar|lynx"
)
# « rétro » is the game library itself (every game RomM holds, whatever its year): it says a game, never a
# time nor a console
_RETRO = re.compile(r"\bretro|old ?school|vintage|\b8 ?bits?\b|\b16 ?bits?\b")
_LENGTH = re.compile(r"court|long|duree|min|heure|\bh\b|rapide|vite|short|hour|quick")
# the words that name each kind, whole words only (« histoire » or « truc » name none, and « romantique » is
# no « roman »: a kind the model gives must be said by the member in words of that kind)
_KIND_OF = {
    "movie": re.compile(r"\b(?:films?|movies?|cinema|long metrages?)\b"),
    "series": re.compile(r"\b(?:series?|shows?|episodes?|saisons?|sitcoms?|feuilletons?|animes?)\b"),
    "book": re.compile(r"\b(?:livres?|books?|romans?|novels?|bd|comics?|mangas?|lectures?|bouquins?)\b"),
    "audiobook": re.compile(r"\b(?:livres? audio|audio ?books?|audio|podcasts?)\b"),
    "game": re.compile(r"\b(?:jeux?|games?|consoles?)\b"),
}
# « the worst » or « the best »: said by the member (a model that put it there for « un film culte » or
# « un navet » is checked against these words)
_RATING = {
    "worst": re.compile(r"mauvais|pire|nul|navet|nanar|ringard|rate|worst|bad|awful|terrible|trash"),
    "best": re.compile(r"meilleur|chef|incontournable|excellent|best|greatest|acclaim|oscar|top|note"),
}
RATED_VOTES = 20  # a title rated by fewer is not « among the worst » nor « among the best »
WORST_BELOW = 6.5
HIDDEN_ABOVE = 6.8  # « une pépite méconnue »: rated this well at least
RARE_SHARE = 50  # a theme word found in one title out of 50 or fewer counts fully
# a title named as a model to follow (« comme Interstellar », « like Zelda »), not a theme (« des pirates »)
_LIKE = re.compile(r"\b(?:comme|like|genre|style|facon|type|esprit|similar|ressembl\w*|veine|a la)\b")
# the verb (or « jeu ») says the kind, whatever a small model made of it: « à écouter » is an audiobook
_VERBS = (
    (re.compile(r"\b(?:ecouter|ecoute|listen(?:ing)?)\b"), "audiobook"),
    (re.compile(r"\b(?:lire|read(?:ing)?)\b"), "book"),
    (re.compile(r"\b(?:jouer|play(?:ing)?|jeux?|video ?games?)\b"), "game"),
)
_WATCH = re.compile(r"\b(?:regarder|voir|watch(?:ing)?|binge)\b")
_KIDS = re.compile(r"enfant|gamin|petit|famil|kid|fils|fille|child|son|daughter|ados?\b")
_STOP = frozenset(
    [
        "le",
        "la",
        "les",
        "un",
        "une",
        "des",
        "de",
        "du",
        "et",
        "au",
        "aux",
        "en",
        "pour",
        "avec",
        "sans",
        "sur",
        "dans",
        "qui",
        "que",
        "quoi",
        "truc",
        "pas",
        "trop",
        "tres",
        "the",
        "of",
        "and",
        "with",
        "for",
        "film",
        "films",
        "serie",
        "series",
        "livre",
        "livres",
        "jeu",
        "jeux",
        "game",
        "games",
        "book",
        "books",
    ]
)
_TOME = re.compile(r"[\s,:\-\u2013]*(tome|vol\.?|volume|t\.)?\s*\d+.*$")


class MoodUnavailable(Unavailable):
    default_code = "media.mood_unavailable"
    default_title = "The assistant cannot pick titles right now"


@dataclass(slots=True)
class Criteria:
    kind: str = "any"
    platform: str | None = None
    genres: list[str] = field(default_factory=list)  # folded genre keys
    excluded: list[str] = field(default_factory=list)
    max_minutes: int | None = None
    min_minutes: int | None = None  # issue 650: « un long film »
    year_from: int | None = None
    year_to: int | None = None
    for_kids: bool = False
    max_age: int | None = None  # issue 650: the youngest viewer's age (« avec des ados »)
    rating: str | None = None  # « worst » or « best »: the titles' ratings lead
    popularity: str | None = None  # issue 650: « popular » (much rated), « hidden » (well rated, less known)
    watch: bool = False  # « à regarder »: a film or a series, whichever
    like: list[Work] = field(default_factory=list)
    themes: set[str] = field(default_factory=set)
    # issue 650: genres one of which a title must have as well (a mood's), and the library's keywords one of
    # which it must have (« voyage dans le temps »)
    also: list[str] = field(default_factory=list)
    keywords: list[str] = field(default_factory=list)
    # issue 659: the kinds ticked on the media tab (none: every kind) — a wish keeps to them, unless it names
    # a kind of its own (« un livre audio pour la route » while only films are ticked)
    within: set[str] = field(default_factory=set)

    def understood(self, index: Index) -> dict[str, Any]:
        """What the wish was taken to mean, as the page shows it (« Jeu vidéo · Super Nintendo · … »)."""
        return {
            "kind": None if self.kind == "any" else self.kind,
            "platform": self.platform,
            "genres": [index.labels.get(("genre", g), g) for g in self.genres],
            "max_minutes": self.max_minutes,
            "min_minutes": self.min_minutes,
            "year_from": self.year_from,
            "year_to": self.year_to,
            "for_kids": self.for_kids,
            "max_age": self.max_age,
            "rating": self.rating,
            "popularity": self.popularity,
            "like": [w.title for w in self.like],
        }

    def kinds(self) -> set[str]:
        """The kinds a title may be of: the one asked for, else those of the titles named, else any — kept
        to the kinds ticked on the page when the wish fits some of them."""
        if self.kind != "any":
            wished = {self.kind}
        else:
            wished = {w.kind for w in self.like} or ({"movie", "series"} if self.watch else set(KINDS))
        return (wished & self.within) or wished

    def fits(self, work: Work, ages: Mapping[UUID, int | None]) -> bool:
        """Whether an available title meets the hard constraints (the kind, a platform, years, ratings, the
        viewers' age, the genres excluded — and the genres asked for, unless theme words may still find it
        another way); its length is the overview's (see ``candidates``)."""
        if work.kind not in self.kinds():
            return False
        genres = {t[1] for t in work.traits if t[0] == "genre"}
        if set(self.excluded) & genres:
            return False
        wanted = set(self.genres) | {t[1] for w in self.like for t in w.traits if t[0] == "genre"}
        if wanted and not wanted & genres and not self.themes:
            return False  # with theme words, a title of another genre may still speak of them
        if self.also and not set(self.also) & genres:
            return False
        if self.keywords and not any(("keyword", k) in work.traits for k in self.keywords):
            return False
        platform = fold(self.platform) if self.platform else None
        if platform and not any(t[0] == "platform" and platform in t[1] for t in work.traits):
            return False
        if self.year_from and (work.year or 0) < self.year_from:
            return False
        if self.year_to and (work.year or 9999) > self.year_to:
            return False
        if (self.rating or self.popularity) and work.votes < RATED_VOTES:
            return False  # too few ratings to tell
        if self.rating == "worst" and work.quality >= WORST_BELOW:
            return False
        if self.popularity == "hidden" and work.quality < HIDDEN_ABOVE:
            return False  # little known, and worth it
        limit = KIDS_AGE if self.for_kids else self.max_age
        if limit is not None:
            age = ages.get(work.id)
            if age is not None and age > limit:
                return False
            if age is None and self.for_kids and not KIDS_GENRES & genres:
                return False
        return True


@dataclass(slots=True)
class MoodPick:
    work: Work
    why: str


@dataclass(slots=True)
class MoodAnswer:
    picks: list[MoodPick]
    understood: dict[str, Any]


def _plain(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.casefold())
    return "".join(c for c in folded if not unicodedata.combining(c))


def words(text: str) -> list[str]:
    return [w for w in re.findall(r"[a-z0-9]+", _plain(text)) if len(w) > 2 and w not in _STOP]


def theme_weights(themes: Iterable[str], hits: list[set[str]]) -> dict[str, float]:
    """How much each theme word tells: « noël » in a few titles tells a lot, « amour » in many, little."""
    titles = max(1, len(hits))
    share = Counter(w for found in hits for w in found)
    return {
        w: min(1.0, math.log(titles / share[w]) / math.log(RARE_SHARE)) if share[w] else 0.0 for w in themes
    }


def said(quote: Any, wish: str, pattern: re.Pattern[str] | None = None) -> bool:
    """Whether a constraint's quote is words of the wish (and, for a length or years, words of that sort)."""
    if not isinstance(quote, str) or not quote.strip():
        return False
    plain = _plain(quote).strip()
    return plain in _plain(wish) and (pattern is None or bool(pattern.search(plain)))


def _int(value: Any, low: int, high: int) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else None


class MoodFinder:
    def __init__(
        self, database: Database, taste: TasteService, gate: TitleGate, capabilities: CapabilityRegistry
    ) -> None:
        self.database = database
        self.taste = taste
        self.gate = gate
        self.capabilities = capabilities

    def _ai(self) -> AiStructured | None:
        try:
            providers = self.capabilities.system_providers(STRUCTURED)
        except Exception:
            return None
        return providers[0].provider if providers else None

    def available(self) -> bool:
        """The assistant is set up and the Admin keeps « Une envie ? » on (Settings > AI)."""
        ai = self._ai()
        return ai is not None and ai.offers(FEATURE_MOOD)

    # --- the library's words ------------------------------------------------------------------------------
    @staticmethod
    def vocabulary(index: Index) -> tuple[dict[str, list[str]], list[str]]:
        """The genres each kind's available titles are filed under (most used first), and the platforms."""
        genres: dict[str, Counter[str]] = {k: Counter() for k in KINDS}
        platforms: Counter[str] = Counter()
        for work in index.works.values():
            if not work.available:
                continue
            for trait in work.traits:
                if trait[0] == "genre":
                    genres[work.kind][trait[1]] += 1
                elif trait[0] == "platform":
                    platforms[index.labels.get(trait, trait[1])] += 1
        named = {
            kind: [index.labels.get(("genre", key), key) for key, _ in counts.most_common(GENRES_SHOWN)]
            for kind, counts in genres.items()
        }
        return named, [name for name, _ in platforms.most_common(PLATFORMS_SHOWN)]

    # --- 1. understanding -----------------------------------------------------------------------------
    @staticmethod
    def criteria_schema(genres: list[str]) -> dict[str, Any]:
        quote = {"type": ["string", "null"]}
        names = {"type": "array", "items": {"enum": genres}, "maxItems": 4}
        properties: dict[str, Any] = {
            "kind": {"enum": [*KINDS, "any"]},
            "kind_quote": quote,
            "platform": {"type": ["string", "null"]},
            "platform_quote": quote,
            "genres_wanted": names,
            "genres_excluded": names,
            "max_minutes": {"type": ["integer", "null"]},
            "max_minutes_quote": quote,
            "year_from": {"type": ["integer", "null"]},
            "year_to": {"type": ["integer", "null"]},
            "years_quote": quote,
            "for_kids": {"type": "boolean"},
            "rating": {"enum": ["best", "worst", None]},
            "rating_quote": quote,
            "like_titles": {"type": "array", "items": {"type": "string"}, "maxItems": 3},
            "themes": {"type": "array", "items": {"type": "string"}, "maxItems": 8},
            "keywords_en": {"type": "array", "items": {"type": "string"}, "maxItems": 8},
        }
        return {
            "type": "object",
            "properties": properties,
            "required": list(properties),
            "additionalProperties": False,
        }

    @staticmethod
    def criteria_prompt(genres: Mapping[str, list[str]], platforms: list[str]) -> str:
        vocabulary = "\n".join(f"- {KIND_NAMES[k]} ({k}): {', '.join(genres[k])}" for k in KINDS if genres[k])
        return (
            "You turn a library member's wish into search criteria for the library (films, series, books "
            "and comics, audiobooks, video games). Answer with JSON only.\n"
            f"Genres per kind:\n{vocabulary}\n"
            f"Game platforms: {', '.join(platforms) or 'none'}\n"
            "Rules: kind = the kind asked for, else any (to listen = audiobook, to read = book, to play = "
            "game, to watch = movie or series). Hard constraints (kind, platform, max_minutes, years) only "
            "when the member says them, with the member's exact words in the matching *_quote; else null. "
            "« not too long » ≈ 100 minutes, « short » ≈ 90. rating = worst when the member asks for bad, "
            "the worst or a turkey, best when they ask for the best or the most acclaimed, else null "
            "(with their words in rating_quote). like_titles: only titles the member wrote. "
            "themes: simple words, in the wish's language, that the overview of a fitting title could "
            "contain. keywords_en: English keywords (subjects, mood)."
        )

    def read_criteria(
        self, raw: Mapping[str, Any], wish: str, index: Index, platforms: list[str]
    ) -> Criteria:
        """The model's criteria, kept only where the wish says them (and as the library knows them)."""
        out = Criteria()
        kind = raw.get("kind")
        if kind in KINDS and said(raw.get("kind_quote"), wish, _KIND_OF[str(kind)]):
            out.kind = str(kind)
        verbs = {k for pattern, k in _VERBS if pattern.search(_plain(wish))}
        out.watch = out.kind == "any" and not verbs and bool(_WATCH.search(_plain(wish)))
        if len(verbs) == 1 and (out.kind == "any" or "game" not in verbs):
            out.kind = (
                verbs.pop()
            )  # « jeu » only when no kind was said (« un livre sur les jeux olympiques »)
        platform = raw.get("platform")
        if isinstance(platform, str) and said(raw.get("platform_quote"), wish, _PLATFORM):
            wanted = fold(platform)
            out.platform = next((p for p in platforms if wanted and wanted in fold(p)), None)
            if out.platform is None:
                out.platform = platform.strip()[:60] or None  # a platform the library has none of
        out.genres = [fold(g) for g in _strings(raw.get("genres_wanted"))][:4]
        out.excluded = [fold(g) for g in _strings(raw.get("genres_excluded"))][:4]
        known_genres = {t[1] for t in index.labels if t[0] == "genre"}
        out.genres = [g for g in out.genres if g in known_genres]
        spoken = set(words(wish))
        for (trait, key), label in index.labels.items():
            # a genre the member wrote in full (« une comédie … ») even when the model left it out
            skip = key in out.genres or key in out.excluded or len(out.genres) >= 4
            if trait == "genre" and not skip and (key in spoken or fold(label) in spoken):
                out.genres.append(key)
        out.excluded = [g for g in out.excluded if g in known_genres and g not in out.genres]
        if said(raw.get("max_minutes_quote"), wish, _LENGTH):
            out.max_minutes = _int(raw.get("max_minutes"), 10, 600)
        retro = bool(_RETRO.search(_plain(wish)))
        if retro and out.kind == "any":
            out.kind = "game"  # « un truc rétro »: a game of the library
        years = raw.get("years_quote")
        # « rétro » alone gives a game no years: the quote must say a time besides it
        timed = out.kind != "game" or (
            isinstance(years, str) and bool(_ERA.search(_RETRO.sub(" ", _plain(years))))
        )
        if timed and said(years, wish, _ERA):
            out.year_from = _int(raw.get("year_from"), 1870, 2100)
            out.year_to = _int(raw.get("year_to"), 1870, 2100)
        out.for_kids = raw.get("for_kids") is True and bool(_KIDS.search(_plain(wish)))
        rating = raw.get("rating")
        if rating in _RATING and said(raw.get("rating_quote"), wish, _RATING[str(rating)]):
            out.rating = str(rating)
        cued = bool(_LIKE.search(_plain(wish)))
        titles = {
            fold(t) for t in _strings(raw.get("like_titles")) if cued and fold(t) and fold(t) in fold(wish)
        }
        if titles:
            by_title: dict[str, Work] = {}
            for work in index.works.values():
                key = fold(work.title)
                if key in titles and (key not in by_title or work.available):
                    by_title[key] = work
            out.like = list(by_title.values())[:3]
        themes = {w for t in _strings(raw.get("themes")) for w in words(t)}
        themes |= {w for k in _strings(raw.get("keywords_en")) for w in words(k)}
        out.themes = {w for w in themes if len(w) > 2}
        return out

    # --- 2. the candidates ----------------------------------------------------------------------------
    async def ages(self, criteria: Criteria) -> Mapping[UUID, int | None]:
        """Each rated title's age, when the viewers' age matters."""
        if criteria.for_kids or criteria.max_age is not None:
            return await self.gate.rated_ages()
        return {}

    async def _texts(self, ids: list[UUID]) -> dict[UUID, tuple[str, int | None]]:
        """Each title's overview and tagline (folded words), and a film's length."""
        out: dict[UUID, tuple[str, int | None]] = {}
        if not ids:
            return out
        async with self.database.session() as session:
            for start in range(0, len(ids), 2000):
                rows = await session.execute(
                    select(
                        MediaObject.id,
                        MediaObject.effective["overview"].astext,
                        ObjectMetadata.data["overview"].astext,
                        ObjectMetadata.data["tagline"].astext,
                        cast(ObjectMetadata.data["runtime_min"].astext, Integer),
                    )
                    .outerjoin(
                        ObjectMetadata,
                        (ObjectMetadata.object_id == MediaObject.id) & (ObjectMetadata.status == "found"),
                    )
                    .where(MediaObject.id.in_(ids[start : start + 2000]))
                )
                for object_id, own, found, tagline, runtime in rows:
                    text = " ".join(t for t in (own or found, tagline) if t)
                    out[object_id] = (text, runtime)
        return out

    async def candidates(
        self,
        principal: Principal,
        user: UUID,
        criteria: Criteria,
        index: Index,
        limit: int = CANDIDATES,
    ) -> list[tuple[Work, str]]:
        blocked = await self.gate.blocked(principal)
        ages = await self.ages(criteria)
        taste = await self.taste.taste(user, index)
        disliked = {w for w, v in taste.verdicts.items() if v == "dislike"}
        like_ids = {w.id for w in criteria.like}
        wanted = set(criteria.genres) | {t[1] for w in criteria.like for t in w.traits if t[0] == "genre"}
        like_traits = {t for w in criteria.like for t in w.traits if t[0] in ("keyword", "saga", "franchise")}
        kinds = criteria.kinds()
        skip = set(blocked) | disliked | like_ids
        kept = [
            work
            for work in index.works.values()
            if work.available and work.id not in skip and criteria.fits(work, ages)
        ]
        texts = await self._texts([w.id for w in kept])
        spoken: list[tuple[Work, str, set[str]]] = []
        for work in kept:
            text, runtime = texts.get(work.id, ("", None))
            if work.kind == "movie" and runtime and not _long_enough(criteria, runtime):
                continue
            labels = " ".join(index.labels.get(t, t[1]) for t in work.traits if t[0] in ("genre", "keyword"))
            found = set(words(f"{work.title} {text} {labels}"))
            found |= {w[:5] for w in found}
            spoken.append((work, text, {w for w in criteria.themes if w in found or w[:5] in found}))
        weight = theme_weights(criteria.themes, [hits for _, _, hits in spoken])
        loudest = max((math.log1p(work.votes) for work, _, _ in spoken), default=0.0) or 1.0
        scored: list[tuple[float, Work, str]] = []
        for work, text, hits in spoken:
            themes = sum(weight[w] for w in hits)
            shared = len(wanted & {t[1] for t in work.traits if t[0] == "genre"})
            alike = len(like_traits & work.traits)
            if criteria.themes and not (hits or shared or alike):
                continue  # neither of the genres asked for, nor speaking of the wish's themes
            fit = sum(TasteService._fit(taste, work).values())
            quality = TasteService._quality(work)
            if criteria.rating == "worst":
                # the lower its rating, the higher it ranks
                quality = 2.0 * min(1.0, (WORST_BELOW - work.quality) / 3.5)
            elif criteria.rating == "best":
                quality *= 2.0
            value = (
                1.5 * shared
                + 2.0 * themes
                + 2.0 * alike
                + 1.5 * quality
                + 0.8 * max(0.0, min(1.0, fit))
                + (0.5 if text else -2.0)
            )
            if criteria.popularity:
                # issue 650: the more it is rated, the better known it is (relative to the others here)
                fame = math.log1p(work.votes) / loudest
                value += 2.0 * (fame if criteria.popularity == "popular" else 1.0 - fame)
            if work.id in taste.known:
                value *= 0.6  # seen, read or played already: after what is new to the member
            scored.append((value, work, text))
        scored.sort(key=lambda p: (-p[0], str(p[1].id)))
        picked: list[tuple[Work, str]] = []
        sagas: set[str] = set()
        per_kind: Counter[str] = Counter()
        for _, work, text in scored:
            saga = next((t[1] for t in work.traits if t[0] in ("saga", "franchise")), None)
            key = saga or saga_key(_TOME.sub("", fold(work.title)) or fold(work.title))
            if key in sagas or (len(kinds) > 1 and per_kind[work.kind] >= max(2, round(limit * PER_KIND))):
                continue
            sagas.add(key)
            per_kind[work.kind] += 1
            picked.append((work, text))
            if len(picked) == limit:
                break
        return picked

    # --- 3. choosing ----------------------------------------------------------------------------------
    @staticmethod
    def pick_schema(count: int) -> dict[str, Any]:
        return {
            "type": "object",
            "properties": {
                "picks": {
                    "type": "array",
                    "maxItems": MAX_PICKS,
                    "items": {
                        "type": "object",
                        "properties": {
                            "n": {"type": "integer", "minimum": 1, "maximum": count},
                            "title": {"type": "string", "maxLength": 200},
                            "why": {"type": "string", "maxLength": 240},
                        },
                        "required": ["n", "title", "why"],
                        "additionalProperties": False,
                    },
                }
            },
            "required": ["picks"],
            "additionalProperties": False,
        }

    @staticmethod
    def pick_prompt(language: str) -> str:
        return (
            "You advise a member of a media library. From the numbered list only, choose up to 5 titles, "
            "the best fit for their wish first. For each: its number, its title only (no kind, no year), and "
            "one short sentence (25 words at most) saying why it fits, written in "
            f"the language « {language} » and addressed to the member. Only choose a title that really fits "
            "the wish: two good titles are better than five approximate ones, and an empty list is an answer "
            "when nothing fits. Answer with JSON only."
        )

    @staticmethod
    def pick_list(index: Index, found: list[tuple[Work, str]]) -> str:
        lines = []
        for n, (work, text) in enumerate(found, start=1):
            genres = ", ".join(index.labels.get(t, t[1]) for t in sorted(work.traits) if t[0] == "genre")
            platform = next((index.labels.get(t, t[1]) for t in work.traits if t[0] == "platform"), "")
            rated = f"rated {work.quality:.1f}/10" if work.votes >= RATED_VOTES else ""
            facts = ", ".join(str(f) for f in (work.year, platform, rated) if f)
            lines.append(
                f"{n}. [{KIND_NAMES[work.kind]}] {work.title} ({facts}) — {genres[:80]} — {text[:170]}"
            )
        return "\n".join(lines)

    # --- the whole ------------------------------------------------------------------------------------
    async def find(
        self,
        principal: Principal,
        user: UUID,
        wish: str,
        language: str,
        progress: Progress | None = None,
        *,
        feature: bool = True,
        kinds: Iterable[str] = (),
    ) -> MoodAnswer:
        """``feature``: asked from « Une envie ? » (the Admin may turn it off); the assistant's own tool
        (« suggest ») asks without it. ``kinds``: those ticked on the page (issue 659; none: every kind)."""
        ai = self.ready(feature=feature)
        return await self._counted(
            ai,
            principal,
            FEATURE_MOOD if feature else None,
            self._find(ai, principal, user, wish, language, progress, {k for k in kinds if k in KINDS}),
        )

    async def choose(
        self,
        principal: Principal,
        user: UUID,
        criteria: Criteria,
        wish: str,
        language: str,
        progress: Progress | None = None,
    ) -> MoodAnswer:
        """Issue 650: the titles for criteria the member gave by answering questions (``wish``: their
        answers, as the model reads them) — the same search and the same choice as a wish said in a
        sentence."""
        ai = self.ready()

        async def made() -> MoodAnswer:
            await step(progress, "search")
            index = await self.taste.index()
            return await self._choose(ai, principal, user, wish, criteria, index, language, progress)

        return await self._counted(ai, principal, FEATURE_MOOD_GUIDE, made())

    def ready(self, *, feature: bool = True) -> AiStructured:
        ai = self._ai()
        if ai is None or (feature and not ai.offers(FEATURE_MOOD)):
            raise MoodUnavailable("The assistant is not available.")
        return ai

    @staticmethod
    async def _counted(
        ai: AiStructured, principal: Principal, feature: str | None, work: Awaitable[MoodAnswer]
    ) -> MoodAnswer:
        """Issue 647: the dashboard counts « Une envie ? » beside the assistant's tools (the chat's own
        « suggest » is counted there as a tool call already: ``feature`` None)."""
        started = time.monotonic()

        async def used(outcome: str) -> None:
            if feature:
                await ai.used(principal, feature, outcome, int((time.monotonic() - started) * 1000))

        try:
            answer = await work
        except asyncio.CancelledError:
            raise  # the member left: neither an answer nor a failure
        except Exception:
            await used("error")
            raise
        await used("ok" if answer.picks else "empty")
        return answer

    async def _find(
        self,
        ai: AiStructured,
        principal: Principal,
        user: UUID,
        wish: str,
        language: str,
        progress: Progress | None,
        within: set[str],
    ) -> MoodAnswer:
        async def understanding() -> None:
            await step(progress, "understand")

        wish = " ".join(wish.split())[:MAX_WISH]
        await step(progress, "model")
        index = await self.taste.index()
        genres, platforms = self.vocabulary(index)
        every = sorted({g for names in genres.values() for g in names})
        try:
            raw = await ai.ask(
                principal,
                self.criteria_prompt(genres, platforms),
                wish,
                self.criteria_schema(every),
                max_tokens=400,
                on_answer=understanding,
            )
        except AIError as exc:
            raise MoodUnavailable("The assistant did not understand the wish.") from exc
        await step(progress, "search")
        criteria = self.read_criteria(raw, wish, index, platforms)
        criteria.within = within
        return await self._choose(ai, principal, user, wish, criteria, index, language, progress)

    async def _choose(
        self,
        ai: AiStructured,
        principal: Principal,
        user: UUID,
        wish: str,
        criteria: Criteria,
        index: Index,
        language: str,
        progress: Progress | None,
    ) -> MoodAnswer:
        async def writing() -> None:
            await step(progress, "write")

        found = await self.candidates(principal, user, criteria, index, ai.candidates(FEATURE_MOOD))
        understood = criteria.understood(index)
        if not found:
            log.info("mood picks", extra={"fields": {"candidates": 0}})
            return MoodAnswer([], understood)
        await step(progress, "choose", len(found))
        try:
            chosen = await ai.ask(
                principal,
                self.pick_prompt(language),
                f"Wish: {wish}\n\nTitles:\n{self.pick_list(index, found)}",
                self.pick_schema(len(found)),
                max_tokens=500,
                on_answer=writing,
            )
        except AIError as exc:
            raise MoodUnavailable("The assistant did not choose.") from exc
        picks: list[MoodPick] = []
        seen: set[int] = set()
        titles = [fold(work.title) for work, _ in found]
        dropped: list[str] = []
        for item in chosen.get("picks") or []:
            if not isinstance(item, Mapping):
                continue
            n = _int(item.get("n"), 1, len(found))
            named = fold(str(item.get("title") or ""))
            if named and (n is None or not _same(named, titles[n - 1])):
                # a small model may number one title and name another: the title it wrote decides
                matches = [i for i, title in enumerate(titles) if _same(named, title)]
                n = max(matches, key=lambda i: len(titles[i])) + 1 if matches else None
            if n is None or n in seen:
                dropped.append(f"{item.get('n')}:{named[:40]}")
                continue
            why = " ".join(str(item.get("why") or "").split())[:240]
            if _speaks_of_another(fold(why), n - 1, titles):
                dropped.append(f"{n}:other-title")
                continue  # its line is another title's: the pick cannot be trusted
            seen.add(n)
            picks.append(MoodPick(found[n - 1][0], why))
            if len(picks) == MAX_PICKS:
                break
        # issue 647: how the answer was made — never the wish itself, the member's own words
        log.info(
            "mood picks",
            extra={
                "fields": {
                    "candidates": len(found),
                    "genres": criteria.genres,
                    "themes": len(criteria.themes),
                    "titles": [work.title[:40] for work, _ in found],
                    "answered": len(chosen.get("picks") or []),
                    "kept": len(picks),
                    "dropped": dropped[:5],
                }
            },
        )
        return MoodAnswer(picks, understood)


async def step(progress: Progress | None, name: str, count: int | None = None) -> None:
    if progress is not None:
        await progress(name, count)


def _long_enough(criteria: Criteria, runtime: int) -> bool:
    """Whether a film of this length (minutes) is within the length asked for."""
    if criteria.max_minutes and runtime > criteria.max_minutes:
        return False
    return not (criteria.min_minutes and runtime < criteria.min_minutes)


def _same(named: str, title: str) -> bool:
    """Whether the title a model wrote is this one — as the list wrote it (« [film] Monstres & Cie (2001) »),
    or shortened (« Dune » for « Dune : deuxième partie »)."""
    if not named or not title:
        return False
    return named == title or title.startswith(named) or f" {title} " in f" {named} "


def _speaks_of_another(why: str, index: int, titles: list[str]) -> bool:
    """Whether a pick's line names another candidate (long enough to tell) and not its own title."""
    own = titles[index]
    if own and own.split(" ", 1)[0] in why:
        return False
    return any(
        i != index and len(title) >= 6 and title not in own and title in why for i, title in enumerate(titles)
    )


def _strings(value: Any) -> Iterable[str]:
    if isinstance(value, list):
        return [v for v in value if isinstance(v, str)]
    return []
