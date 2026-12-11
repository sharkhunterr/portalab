"""``hardcover`` connector (issue 362): Hardcover, the community book database — an author's books (the
most read first) and a book series' volumes in order, with their covers and their editions' ISBNs.

* ``media.people``: an author found by name (the same name, folded), their biography, birth, photo and
  books — those they wrote that readers know, merged duplicates, split parts and omnibuses left out.
* ``media.book_series``: the library's books as Hardcover knows them (an edition's ISBN, Hardcover's own
  id, an edition's title by the same author — a translation is one of the book's editions); a series'
  volumes, one per whole position (a split edition's parts are the volumes of some translations); among the
  series of that name, the one holding the library's own volumes, else the one named exactly so.

Hardcover merges a book's duplicates into one (its ``canonical``): a book is always told by that one's id.
* #367: a book's sheet — its description, authors, series, the genres and moods its readers tag it with,
  and its editions (language, format, ISBN, publisher), the most held first.
* ``media.charts`` (issue 549): its lists of books — trending, the most read, the timeless, a season's.
* ``service.health_probe``: a one-row read of the catalog.

Its GraphQL API wants a personal token (hardcover.app → Settings → Hardcover API) with the ``read:catalog``
scope alone: the portal reads the public catalog, never a reader's data. Calls are made by the portal only
(the token never reaches a browser); covers are fetched from Hardcover's image host through the portal.
Hardcover's figures (readers, ratings) are told as Hardcover's.
"""

import asyncio
import re
import time
import unicodedata
from collections.abc import Iterable, Mapping, Sequence
from dataclasses import replace
from typing import Any
from urllib.parse import urlsplit

from pydantic import BaseModel, Field

from portalab.capabilities.connector_http import ConnectorHttpClient, ConnectorHttpError
from portalab.capabilities.connector_sdk import CapabilityBinding, ServiceHandle
from portalab.capabilities.health import HEALTH_PROBE
from portalab.capabilities.media import (
    BOOK_SERIES,
    CHARTS,
    PEOPLE,
    BookDetails,
    BookEdition,
    BookSeries,
    OwnedBook,
    PersonCredit,
    PersonRecord,
)
from portalab.capabilities.results import InvalidPayload, ProviderAuthError, ProviderRateLimited
from portalab.connectors.hardcover.charts import HardcoverCharts
from portalab.connectors.http_base import BaseConfig, HttpConnector, _Probe, binding

GRAPHQL = "/v1/graphql"
# Hardcover answers 60 requests a minute per token (issue 602): a page asking for a dozen people at once
# spends a burst, then the budget refills at that pace; a call waits a little for its turn (a sync job
# simply runs at that pace), but past PATIENCE it is refused at once (the caller falls back to its cache)
# instead of queueing behind the others or earning a 429 from the service.
BURST = 20
PER_SECOND = 1.0
PATIENCE = 5.0
IMAGE_HOSTS = ("https://assets.hardcover.app",)  # where its covers and photos are served
IMAGE_PATH = re.compile(r"^/(?!.*\.\.)[A-Za-z0-9_./-]{1,110}$")
ISBN = re.compile(r"^[0-9]{9}[0-9X]$|^[0-9]{13}$")
BOOKS = 100  # an author's books in one request (the API's cap for contributions)
KNOWN = 200  # an author's book read by fewer than 1/200 of their most read one's readers: left out
VOLUMES = 500  # a series' entries in one request (every edition of every volume)
LOOKUPS = 50  # the library's books looked up by title in one request
OWNED = 150  # the library's books identified at once
CANDIDATES = 5  # the authors or series of a name looked at
EDITIONS = 40  # a book's editions told on its sheet, the most held first
TAGS = 6  # a book's genres (and moods) told, the most tagged first
KEPT_SECONDS = 6 * 3600  # a series or a book asked again after that (the API's daily limit)
USER_AGENT = "Portalab (self-hosted media portal; issue 362)"

STATUS = "query Status { authors(limit: 1) { id } }"
SEARCH = """query Search($query: String!, $type: String!, $per: Int!) {
  search(query: $query, query_type: $type, per_page: $per, page: 1) { ids results }
}"""
_BOOK = "id title release_year users_count rating ratings_count image { url }"
_REF = f"{_BOOK} canonical {{ {_BOOK} }}"  # a duplicate's book: the one it was merged into
AUTHOR = f"""query Author($id: Int!) {{
  authors(where: {{id: {{_eq: $id}}}}) {{
    id name slug bio born_date death_date location image {{ url }}
    contributions(
      where: {{
        contributable_type: {{_eq: "Book"}}
        contributor_role: {{slug: {{_eq: "author"}}}}
        book: {{
          canonical_id: {{_is_null: true}}
          is_partial_book: {{_eq: false}}
          compilation: {{_eq: false}}
          users_count: {{_gt: 0}}
        }}
      }}
      order_by: {{book: {{users_count: desc}}}}
      limit: {BOOKS}
    ) {{
      book {{ {_BOOK} }}
    }}
  }}
}}"""
SERIES = f"""query Series($ids: [Int!]!) {{
  series(where: {{id: {{_in: $ids}}, canonical_id: {{_is_null: true}}}}) {{
    id name slug author {{ name }}
    book_series(
      order_by: {{position: asc}}
      where: {{position: {{_is_null: false}}, compilation: {{_eq: false}}}}
      limit: {VOLUMES}
    ) {{
      position featured details
      book {{ {_REF} is_partial_book }}
    }}
  }}
}}"""
BY_ISBN = f"""query ByIsbn($isbns: [String!]!) {{
  editions(where: {{_or: [{{isbn_13: {{_in: $isbns}}}}, {{isbn_10: {{_in: $isbns}}}}]}}, limit: {VOLUMES}) {{
    isbn_13 isbn_10 book {{ {_REF} }}
  }}
}}"""
BY_SLUG = f"""query BySlug($slugs: [String!]!) {{
  books(where: {{slug: {{_in: $slugs}}}}, limit: {VOLUMES}) {{ slug {_REF} }}
}}"""
BY_TITLE = f"""query ByTitle($titles: [editions_bool_exp!]!, $authors: [String!]!) {{
  editions(
    where: {{_or: $titles, book: {{contributions: {{author: {{name: {{_in: $authors}}}}}}}}}}
    order_by: {{users_count: desc}}
    limit: {VOLUMES}
  ) {{
    title book {{ {_REF} contributions(limit: 10) {{ author {{ name }} }} }}
  }}
}}"""

# #371: of the library's books, the parts of a longer book (a translation split in volumes): their places
# in their series (3.1, 3.2…), and the whole books at those places (3)
PARTS = """query Parts($ids: [Int!]!) {
  books(where: {id: {_in: $ids}, is_partial_book: {_eq: true}}) { id book_series { position series_id } }
}"""
WHOLES = """query Wholes($where: [book_series_bool_exp!]!) {
  book_series(
    where: {_or: $where, book: {is_partial_book: {_eq: false}, compilation: {_eq: false}}}, limit: 500
  ) { position series_id book { id canonical_id } }
}"""
# #371: books' titles in a language — their most held edition in it, or a translation's merged into them
MERGED = f"""query Merged($ids: [Int!]!) {{
  books(where: {{canonical_id: {{_in: $ids}}}}, limit: {VOLUMES}) {{ id canonical_id }}
}}"""
TITLES = f"""query Titles($ids: [Int!]!, $language: String!) {{
  editions(
    where: {{book_id: {{_in: $ids}}, language: {{code2: {{_eq: $language}}}}}}
    order_by: {{users_count: desc}}
    limit: {VOLUMES}
  ) {{ book_id title }}
}}"""
# #367: a book's sheet — its description, authors, series, readers' tags and editions
BOOK = f"""query Book($id: Int!) {{
  books_by_pk(id: $id) {{
    id title subtitle description release_date release_year pages rating ratings_count users_count
    canonical_id cached_tags image {{ url }}
    contributions(limit: 20) {{ contribution author {{ name }} }}
    book_series(limit: 10) {{ position series {{ name }} }}
    editions(order_by: {{users_count: desc}}, limit: {EDITIONS}) {{
      title isbn_13 isbn_10 asin release_date audio_seconds users_count
      language {{ code2 }} reading_format {{ format }} publisher {{ name }} image {{ url }}
    }}
  }}
}}"""
_KEPT: dict[tuple[Any, str], tuple[float, BookSeries | None]] = {}
_SHEETS: dict[tuple[Any, str], tuple[float, BookDetails | None]] = {}
_OWNED: dict[tuple[Any, str], tuple[float, tuple[PersonCredit, ...]]] = {}


class HardcoverConfig(BaseConfig):
    base_url: str = Field(
        default="https://api.hardcover.app",
        min_length=8,
        max_length=512,
        pattern=r"^https?://[^\s/$.?#].[^\s]*$",
        title="Address",
        description="Leave https://api.hardcover.app unless you use a proxy.",
    )
    languages: str = Field(
        default="",
        max_length=80,
        pattern=r"^$|^[a-z]{2}(\s*,\s*[a-z]{2})*$",
        title="Edition languages",
        description="The editions a book's sheet shows, in this order — e.g. fr, en; empty = every language.",
    )


def languages(value: Any) -> list[str]:
    """#369: the edition languages a service shows, in order (``fr, en``); none: every language."""
    return list(dict.fromkeys(code.strip() for code in str(value or "").lower().split(",") if code.strip()))


def told_in(member: str, wanted: Sequence[str]) -> str | None:
    """#371: the language books are told in — the member's, when the service shows its editions (or every
    language), else the service's first."""
    language = member.split("-")[0].strip().lower()[:8]
    if wanted and language not in wanted:
        return wanted[0]
    return language or None


def preferred(book: BookDetails, wanted: Sequence[str]) -> BookDetails:
    """#369: only the editions in the wanted languages, in their order (the most held first within one)."""
    if not wanted:
        return book
    rank = {code: index for index, code in enumerate(wanted)}
    kept = sorted(
        (e for e in book.editions if e.language in rank),
        key=lambda e: (rank[e.language or ""], -e.readers),
    )
    return replace(book, editions=kept)


def fold(text: str) -> str:
    """A name compared whatever its case, accents and punctuation (« Robin Hobb » = « robin hobb »)."""
    plain = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode().lower()
    return " ".join(re.sub(r"[^a-z0-9]+", " ", plain).split())


def image_ref(value: Any) -> str | None:
    """The path of an image on Hardcover's image host (the only host its images are fetched from)."""
    url = value.get("url") if isinstance(value, Mapping) else value
    if not isinstance(url, str):
        return None
    for host in IMAGE_HOSTS:
        if url.startswith(host + "/"):
            path = urlsplit(url).path
            return path if IMAGE_PATH.fullmatch(path) else None
    return None


def isbn(value: Any) -> str | None:
    text = str(value or "").replace("-", "").replace(" ", "").strip().upper()
    return text if ISBN.fullmatch(text) else None


def author_names(names: Iterable[str]) -> list[str]:
    """An author's name as Hardcover writes it, from the library's (« King,Stephen », « Robin_Hobb »)."""
    out: list[str] = []
    for name in names:
        plain = " ".join(str(name).replace("_", " ").split())[:200]
        if "," in plain:
            last, _, first = plain.partition(",")
            plain = f"{first.strip()} {last.strip()}".strip()
        for each in (str(name).strip()[:200], plain):
            if each and each not in out:
                out.append(each)
    return out


def _like(title: str) -> str:
    """A title matched whatever its case, nothing in it read as a wildcard."""
    return re.sub(r"([\\%_])", r"\\\1", title)


def _int(value: Any) -> int | None:
    return int(value) if isinstance(value, int) and not isinstance(value, bool) else None


def map_book(book: Any, *, position: Any = None) -> PersonCredit | None:
    """A Hardcover book as a title of an author's (or a series'): told by the id of the book its duplicates
    were merged into (``canonical``) and its readers', its own title (a translation's, in a translated
    series); its readers are its popularity, its rating (out of 5) told out of 10 like a film's."""
    if not isinstance(book, Mapping) or not book.get("id") or not book.get("title"):
        return None
    canonical = book.get("canonical")
    base = canonical if isinstance(canonical, Mapping) and canonical.get("id") else book
    rating = base.get("rating")
    return PersonCredit(
        tmdb_id=str(base["id"]),
        kind="book",
        title=str(book["title"])[:300],
        year=_int(book.get("release_year")) or _int(base.get("release_year")),
        department="writing",
        poster=image_ref(book.get("image")) or image_ref(base.get("image")),
        popularity=float(base.get("users_count") or 0),
        vote_average=round(float(rating) * 2, 1) if isinstance(rating, int | float) and rating else None,
        vote_count=int(base.get("ratings_count") or 0),
        position=float(position) if isinstance(position, int | float) else None,
    )


def _tags(cached: Any, category: str) -> list[str]:
    """The tags readers gave a book in a category (Genre, Mood), the most given first."""
    tags = cached.get(category) if isinstance(cached, Mapping) else None
    ranked = sorted(
        (t for t in tags or [] if isinstance(t, Mapping) and t.get("tag")),
        key=lambda t: -int(t.get("count") or 0),
    )
    return list(dict.fromkeys(str(t["tag"])[:60] for t in ranked))[:TAGS]


def _year(date: Any) -> int | None:
    text = str(date or "")
    return int(text[:4]) if re.fullmatch(r"\d{4}(-.*)?", text) else None


def map_edition(edition: Any) -> BookEdition | None:
    if not isinstance(edition, Mapping) or not edition.get("title"):
        return None
    ids: dict[str, list[str]] = {}
    for value in (edition.get("isbn_13"), edition.get("isbn_10")):
        if found := isbn(value):
            ids.setdefault("isbn", []).append(found)
    if edition.get("asin"):
        ids["asin"] = [str(edition["asin"])[:20]]
    language = (edition.get("language") or {}).get("code2")
    form = (edition.get("reading_format") or {}).get("format")
    return BookEdition(
        title=str(edition["title"])[:300],
        language=str(language).lower()[:8] if language else None,
        format=str(form)[:20] if form else None,
        audio=bool(edition.get("audio_seconds")) or str(form or "").lower() == "listened",
        ids=ids,
        publisher=str((edition.get("publisher") or {}).get("name") or "").strip()[:120] or None,
        year=_year(edition.get("release_date")),
        cover=image_ref(edition.get("image")),
        readers=int(edition.get("users_count") or 0),
    )


def map_details(book: Any) -> BookDetails | None:
    """#367: a book's sheet — its authors (the contributions without another role), its series with its
    place, its readers' genres and moods, its rating out of 10 like a film's, its editions."""
    if not isinstance(book, Mapping) or not book.get("id") or not book.get("title"):
        return None
    authors = [
        str((c.get("author") or {}).get("name"))[:200]
        for c in book.get("contributions") or []
        if isinstance(c, Mapping)
        and (c.get("author") or {}).get("name")
        and str(c.get("contribution") or "author").lower() == "author"
    ]
    series: dict[str, float | None] = {}
    for entry in book.get("book_series") or []:
        name = ((entry or {}).get("series") or {}).get("name")
        if name:
            position = entry.get("position")
            series.setdefault(str(name)[:200], float(position) if isinstance(position, int | float) else None)
    rating = book.get("rating")
    return BookDetails(
        ref=str(book["id"]),
        title=str(book["title"])[:300],
        subtitle=str(book.get("subtitle") or "")[:300] or None,
        description=str(book.get("description") or "").strip()[:6000] or None,
        year=_int(book.get("release_year")) or _year(book.get("release_date")),
        release_date=str(book.get("release_date") or "")[:10] or None,
        pages=_int(book.get("pages")),
        cover=image_ref(book.get("image")),
        authors=list(dict.fromkeys(authors)),
        series=list(series.items()),
        genres=_tags(book.get("cached_tags"), "Genre"),
        moods=_tags(book.get("cached_tags"), "Mood"),
        rating=round(float(rating) * 2, 1) if isinstance(rating, int | float) and rating else None,
        votes=int(book.get("ratings_count") or 0),
        readers=int(book.get("users_count") or 0),
        # an edition that tells nothing of itself (no language, identifier or publisher) left out
        editions=[
            e
            for e in (map_edition(d) for d in book.get("editions") or [])
            if e is not None and (e.language or e.ids or e.publisher)
        ],
    )


def map_author(document: Any) -> PersonRecord | None:
    if not isinstance(document, Mapping) or not document.get("id") or not document.get("name"):
        return None
    books = [map_book((c or {}).get("book")) for c in document.get("contributions") or []]
    credits: dict[str, PersonCredit] = {}
    for book in books:
        if book is not None:
            credits.setdefault(book.tmdb_id, book)  # one book once (several contributions)
    # the books readers know (a stray translation, a boxed set read by a handful left out)
    most = max((book.popularity for book in credits.values()), default=0)
    credits = {key: book for key, book in credits.items() if book.popularity * KNOWN >= most}
    bio = str(document.get("bio") or "").strip()
    return PersonRecord(
        ids={"hardcover": str(document["id"])},
        name=str(document["name"])[:200],
        biography=bio[:6000] or None,
        birthday=str(document["born_date"])[:10] if document.get("born_date") else None,
        deathday=str(document["death_date"])[:10] if document.get("death_date") else None,
        place_of_birth=str(document["location"])[:200] if document.get("location") else None,
        known_for="Writing",
        portrait=image_ref(document.get("image")),
        popularity=None,
        credits=tuple(credits.values()),
    )


def _rank(entry: Mapping[str, Any]) -> tuple[bool, bool, bool, int]:
    """Among a volume's editions in a series: the one Hardcover features, a single volume (not « 1-3 »), a
    whole book rather than a split part, the most read."""
    book = entry.get("book") or {}
    position = entry.get("position")
    single = str(entry.get("details") or "").strip() in ("", f"{position:g}" if position is not None else "")
    return (
        bool(entry.get("featured")),
        single,
        not book.get("is_partial_book"),
        int(book.get("users_count") or 0),
    )


def map_series(document: Any) -> BookSeries | None:
    if not isinstance(document, Mapping) or not document.get("id") or not document.get("name"):
        return None
    best: dict[float, Mapping[str, Any]] = {}
    for entry in document.get("book_series") or []:
        position = (entry or {}).get("position")
        if not isinstance(position, int | float) or position < 0 or position != int(position):
            continue  # a short story or a novella between two volumes (« 2.5 »)
        if position not in best or _rank(entry) > _rank(best[position]):
            best[position] = entry
    volumes = [map_book(entry.get("book"), position=position) for position, entry in sorted(best.items())]
    author = document.get("author")
    return BookSeries(
        ids={"hardcover": str(document["id"])},
        name=str(document["name"])[:200],
        author=str(author["name"])[:200] if isinstance(author, Mapping) and author.get("name") else None,
        volumes=tuple(v for v in volumes if v is not None),
    )


def hits(answer: Any) -> list[tuple[str, Mapping[str, Any]]]:
    """A search's results in order — each id (``ids``) with what the search index tells of it (its hit's
    document: name, books count…)."""
    found = (answer or {}).get("search") if isinstance(answer, Mapping) else None
    if not isinstance(found, Mapping):
        return []
    results = found.get("results")
    documents: list[Mapping[str, Any]] = []
    for hit in (results.get("hits") if isinstance(results, Mapping) else None) or []:
        document = hit.get("document") if isinstance(hit, Mapping) else None
        documents.append(document if isinstance(document, Mapping) else {})
    ids = [str(i) for i in found.get("ids") or []]
    out: list[tuple[str, Mapping[str, Any]]] = []
    for index in range(max(len(ids), len(documents))):
        entry = documents[index] if index < len(documents) else {}
        found_id = str(entry.get("id") or (ids[index] if index < len(ids) else ""))
        if found_id.isdigit():
            out.append((found_id, entry))
    return out


class _Budget:
    """A token bucket: ``capacity`` requests at once, refilled at ``rate`` per second. A request beyond it
    books the next free slot and waits for it, unless that slot is more than ``patience`` seconds away:
    then it is refused at once (``None``), so a burst never piles up behind itself."""

    def __init__(self, capacity: int, rate: float, patience: float) -> None:
        self.capacity, self.rate, self.patience = capacity, rate, patience
        self.tokens = float(capacity)
        self.at = time.monotonic()

    def book(self) -> float | None:
        """The seconds to wait before sending, or None when the queue is already too long."""
        now = time.monotonic()
        self.tokens = min(self.capacity, self.tokens + (now - self.at) * self.rate)
        self.at = now
        wait = max(0.0, 1 - self.tokens) / self.rate
        if wait > self.patience:
            return None
        self.tokens -= 1
        return wait


class HardcoverConnector(HttpConnector):
    key = "hardcover"
    name = "Hardcover"
    description = "The community book database: an author's books and a series' volumes, with their covers."
    icon = "book-open"
    category = "metadata"
    config_schema: type[BaseModel] = HardcoverConfig
    secret_fields: frozenset[str] = frozenset({"api_key"})
    provides: Sequence[CapabilityBinding] = (
        binding(PEOPLE),
        binding(BOOK_SERIES),
        binding(CHARTS),
        binding(HEALTH_PROBE),
    )
    status_path = GRAPHQL
    public_path = None

    def __init__(self, *args: Any, **kwargs: Any) -> None:
        super().__init__(*args, **kwargs)
        self._budgets: dict[Any, _Budget] = {}

    async def _spend(self, service: ServiceHandle) -> None:
        budget = self._budgets.setdefault(service.service_id, _Budget(BURST, PER_SECOND, PATIENCE))
        wait = budget.book()
        if wait is None:
            raise ProviderRateLimited("the request budget for Hardcover is spent", PATIENCE)
        if wait > 0:
            await asyncio.sleep(wait)

    def auth_headers(self, service: ServiceHandle) -> dict[str, str]:
        token = service.secrets.get("api_key", "").strip()
        token = token[7:].strip() if token.lower().startswith("bearer ") else token  # pasted with its prefix
        return {"Authorization": f"Bearer {token}", "User-Agent": USER_AGENT}

    async def graphql(
        self,
        service: ServiceHandle,
        document: str,
        variables: Mapping[str, Any] | None = None,
        *,
        paced: bool = True,
    ) -> Mapping[str, Any]:
        if paced:
            await self._spend(service)
        answer = await self.request(
            service, "POST", GRAPHQL, json_body={"query": document, "variables": dict(variables or {})}
        )
        if not isinstance(answer, Mapping):
            raise InvalidPayload("not a GraphQL answer")
        errors = answer.get("errors")
        if errors:
            text = str(errors).lower()
            if "scope" in text or "token" in text or "authoriz" in text or "permission" in text:
                raise ProviderAuthError("Hardcover refused the token")
            raise InvalidPayload("Hardcover could not answer the query")
        data = answer.get("data")
        if not isinstance(data, Mapping):
            raise InvalidPayload("not a GraphQL answer")
        return data

    async def get_json(self, service: ServiceHandle, path: str, **params: Any) -> Any:
        """The status (the connection test, the health probe): a one-row read of the catalog."""
        return await self.graphql(service, STATUS, paced=False)  # the health check is never refused

    def describe(self, status: Any) -> str:
        if not isinstance(status, Mapping) or "authors" not in status:
            raise InvalidPayload("not Hardcover")
        return "Hardcover"

    def provider(self, capability: str, service: ServiceHandle) -> Any:
        if capability == PEOPLE:
            return _People(self, service)
        if capability == BOOK_SERIES:
            return _Series(self, service)
        if capability == CHARTS:
            return HardcoverCharts(self, service, image_ref)
        if capability == HEALTH_PROBE:
            return _Probe(self, service)
        return None


class _Images:
    def __init__(self) -> None:
        self.hosts = {
            host: ConnectorHttpClient(host, timeout_seconds=15, max_response_bytes=8 * 1024 * 1024, retries=1)
            for host in IMAGE_HOSTS
        }

    async def fetch(self, ref: str) -> bytes:
        if not IMAGE_PATH.fullmatch(ref):
            raise InvalidPayload("unexpected image reference")
        client = self.hosts[IMAGE_HOSTS[0]]
        try:
            response = await client.get(ref, headers={"User-Agent": USER_AGENT})
        except ConnectorHttpError as exc:
            raise ConnectionError(str(exc)) from exc
        if response.status_code >= 400:
            raise ConnectionError(f"Hardcover's images answered HTTP {response.status_code}")
        return response.content


class _People:
    def __init__(self, connector: HardcoverConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.images = _Images()

    async def _found(self, name: str) -> str | None:
        """The author of that name (the same name folded), the one with the most books among namesakes."""
        answer = await self.connector.graphql(
            self.service, SEARCH, {"query": name[:200], "type": "author", "per": CANDIDATES}
        )
        wanted = fold(name)
        same = [
            (int(document.get("books_count") or 0), author_id)
            for author_id, document in hits(answer)
            if fold(str(document.get("name") or "")) == wanted
            or any(fold(str(a)) == wanted for a in document.get("alternate_names") or [])
        ]
        return max(same)[1] if same else None

    async def person(self, name: str, ids: Mapping[str, str], language: str) -> PersonRecord | None:
        author_id = str(ids.get("hardcover") or "")
        if not author_id.isdigit():
            author_id = await self._found(name) or ""
        if not author_id:
            return None
        answer = await self.connector.graphql(self.service, AUTHOR, {"id": int(author_id)})
        found = answer.get("authors") or []
        record = map_author(found[0]) if found else None
        wanted = told_in(language, languages(self.service.config.get("languages")))
        if record is None or not wanted:
            return record
        # #371: each book told by its most held edition in the member's language, when it has one
        titles = await local_titles(self.connector, self.service, [c.tmdb_id for c in record.credits], wanted)
        return replace(
            record, credits=tuple(replace(c, title=titles.get(c.tmdb_id, c.title)) for c in record.credits)
        )

    async def portrait(self, ref: str, size: str) -> bytes:
        return await self.images.fetch(ref)


async def local_titles(
    connector: HardcoverConnector, service: ServiceHandle, refs: Sequence[str], language: str
) -> dict[str, str]:
    """#371: books' titles in a language — each book's most held edition in it, its own or one of the
    translations Hardcover merged into it (« L'assassin du roi », a book of its own merged into « Royal
    Assassin »)."""
    ids = sorted({int(ref) for ref in refs if ref.isdigit()})
    if not ids:
        return {}
    original = {book: book for book in ids}
    for book in (await connector.graphql(service, MERGED, {"ids": ids})).get("books") or []:
        merged, into = (book or {}).get("id"), (book or {}).get("canonical_id")
        if isinstance(merged, int) and isinstance(into, int):
            original.setdefault(merged, into)
    answer = await connector.graphql(service, TITLES, {"ids": sorted(original), "language": language})
    out: dict[str, str] = {}
    for edition in answer.get("editions") or []:  # the most held first
        book, title = (edition or {}).get("book_id"), str((edition or {}).get("title") or "").strip()
        if isinstance(book, int) and book in original and title:
            out.setdefault(str(original[book]), title[:300])
    return out


async def _nothing() -> Mapping[str, Any]:
    return {}


def _signature(book: OwnedBook) -> str:
    ids = sorted(f"{scheme}:{value}" for scheme, values in book.ids.items() for value in values)
    return "|".join([fold(book.title), ",".join(sorted(fold(a) for a in book.authors)), *ids])


class _Series:
    def __init__(self, connector: HardcoverConnector, service: ServiceHandle) -> None:
        self.connector, self.service = connector, service
        self.images = _Images()

    async def identify(self, books: Sequence[OwnedBook]) -> Mapping[str, Sequence[PersonCredit]]:
        """Each of the library's books with the Hardcover books it may be (the likeliest first): an
        edition's ISBN, Hardcover's own id of it (its slug), else an edition's title by one of its authors."""
        now = time.monotonic()
        out: dict[str, tuple[PersonCredit, ...]] = {}
        asked: list[tuple[OwnedBook, tuple[Any, str]]] = []
        for book in list(books)[:OWNED]:
            key = (self.service.service_id, _signature(book))
            kept = _OWNED.get(key)
            if kept is not None and now - kept[0] < KEPT_SECONDS:
                out[book.key] = kept[1]
            else:
                asked.append((book, key))
        if asked:
            found = await self._identify([book for book, _ in asked])
            if len(_OWNED) > 5000:
                _OWNED.clear()
            for book, key in asked:
                _OWNED[key] = (now, tuple(found.get(book.key, ())))
                out[book.key] = _OWNED[key][1]
        return {key: credits for key, credits in out.items() if credits}

    async def _identify(self, books: Sequence[OwnedBook]) -> dict[str, list[PersonCredit]]:
        found: dict[str, list[PersonCredit]] = {}

        def add(key: str, credit: PersonCredit | None) -> None:
            if credit is not None and all(c.tmdb_id != credit.tmdb_id for c in found.get(key, [])):
                found.setdefault(key, []).append(credit)

        by_isbn: dict[str, list[str]] = {}
        by_slug: dict[str, list[str]] = {}
        for book in books:
            for value in book.ids.get("isbn") or ():
                if (number := isbn(value)) is not None:
                    by_isbn.setdefault(number, []).append(book.key)
            for value in book.ids.get("hardcover") or ():
                slug = str(value).strip()[:200]
                if slug:
                    by_slug.setdefault(slug, []).append(book.key)
        isbns, slugs = await asyncio.gather(
            self._ask(BY_ISBN, {"isbns": sorted(by_isbn)}) if by_isbn else _nothing(),
            self._ask(BY_SLUG, {"slugs": sorted(by_slug)}) if by_slug else _nothing(),
        )
        for edition in isbns.get("editions") or []:
            credit = map_book((edition or {}).get("book"))
            for field in ("isbn_13", "isbn_10"):
                for key in by_isbn.get(isbn((edition or {}).get(field)) or "", []):
                    add(key, credit)
        for book in slugs.get("books") or []:
            for key in by_slug.get(str((book or {}).get("slug") or ""), []):
                add(key, map_book(book))
        # a translation, an edition without its ISBN: an edition's title, by one of the book's authors
        rest = [book for book in books if book.key not in found and fold(book.title) and book.authors]
        chunks = [rest[start : start + LOOKUPS] for start in range(0, len(rest), LOOKUPS)]
        answers = await asyncio.gather(
            *(
                self._ask(
                    BY_TITLE,
                    {
                        "titles": [{"title": {"_ilike": _like(book.title[:300])}} for book in chunk],
                        "authors": author_names(name for book in chunk for name in book.authors),
                    },
                )
                for chunk in chunks
            )
        )
        for chunk, answer in zip(chunks, answers, strict=True):
            for edition in answer.get("editions") or []:
                edition = edition or {}
                written = {
                    fold(str(((c or {}).get("author") or {}).get("name") or ""))
                    for c in (edition.get("book") or {}).get("contributions") or []
                }
                for book in chunk:
                    if fold(book.title) == fold(str(edition.get("title") or "")) and written & {
                        fold(name) for name in author_names(book.authors)
                    }:
                        add(book.key, map_book(edition.get("book")))
        return await self._parts(found)

    async def _parts(self, found: dict[str, list[PersonCredit]]) -> dict[str, list[PersonCredit]]:
        """#371: a part of a longer book (a translation split in volumes: « Le poison de la vengeance »,
        Assassin's Quest's part 3.1) told with the whole book it is part of — the book at its whole place
        in the same series (3), the original of that place's translations."""
        ids = sorted({int(c.tmdb_id) for credits in found.values() for c in credits if c.tmdb_id.isdigit()})
        if not ids:
            return found
        parts = (await self._ask(PARTS, {"ids": ids})).get("books") or []
        places: dict[str, list[tuple[int, int]]] = {}
        for book in parts:
            for entry in (book or {}).get("book_series") or []:
                position, series = (entry or {}).get("position"), (entry or {}).get("series_id")
                if (
                    isinstance(position, int | float)
                    and isinstance(series, int)
                    and position != int(position)
                ):
                    places.setdefault(str(book["id"]), []).append((series, int(position)))
        wanted = sorted({place for spots in places.values() for place in spots})
        if not wanted:
            return found
        where = [{"series_id": {"_eq": series}, "position": {"_eq": at}} for series, at in wanted[:100]]
        votes: dict[tuple[int, int], dict[int, int]] = {}
        for entry in (await self._ask(WHOLES, {"where": where})).get("book_series") or []:
            book = (entry or {}).get("book") or {}
            whole = book.get("canonical_id") or book.get("id")
            position, series = entry.get("position"), entry.get("series_id")
            if isinstance(whole, int) and isinstance(position, int | float) and isinstance(series, int):
                counted = votes.setdefault((series, int(position)), {})
                counted[whole] = counted.get(whole, 0) + 1  # the original: the one its translations name
        wholes = {place: max(counted, key=lambda w: counted[w]) for place, counted in votes.items()}
        out: dict[str, list[PersonCredit]] = {}
        for key, credits in found.items():
            told = []
            for credit in credits:
                whole = next((wholes[p] for p in places.get(credit.tmdb_id, []) if p in wholes), None)
                told.append(
                    replace(credit, part_of=str(whole)) if whole and str(whole) != credit.tmdb_id else credit
                )
            out[key] = told
        return out

    async def _ask(self, document: str, variables: Mapping[str, Any]) -> Mapping[str, Any]:
        return await self.connector.graphql(self.service, document, variables)

    async def series(self, name: str, known: Sequence[str]) -> BookSeries | None:
        key = (self.service.service_id, f"{fold(name)}|{','.join(sorted(known))}")
        kept = _KEPT.get(key)
        if kept is not None and time.monotonic() - kept[0] < KEPT_SECONDS:
            return kept[1]
        found = await self._series(name, known)
        if len(_KEPT) > 500:
            _KEPT.clear()
        _KEPT[key] = (time.monotonic(), found)
        return found

    async def _series(self, name: str, known: Sequence[str]) -> BookSeries | None:
        answer = await self.connector.graphql(
            self.service, SEARCH, {"query": name[:200], "type": "series", "per": CANDIDATES}
        )
        ids = [int(series_id) for series_id, _ in hits(answer)]
        if not ids:
            return None
        found = await self.connector.graphql(self.service, SERIES, {"ids": ids})
        candidates = [s for s in (map_series(d) for d in found.get("series") or []) if s is not None]
        mine = set(known)

        def shared(series: BookSeries) -> int:
            return sum(1 for volume in series.volumes if volume.tmdb_id in mine)

        best = max(candidates, key=shared, default=None)
        if best is not None and shared(best):
            return best  # the series holding the library's own volumes
        # else the one of that very name with the most volumes (namesakes left empty by their readers)
        wanted = fold(name)
        named = [s for s in candidates if fold(s.name) == wanted]
        return max(named, key=lambda s: len(s.volumes), default=None)

    async def search(self, query: str, language: str, limit: int) -> Sequence[PersonCredit]:
        """#373: books found by words of their title or author — those readers know, not an omnibus —, each
        told by its most held edition in the language books are told in."""
        answer = await self._ask(SEARCH, {"query": query[:200], "type": "book", "per": min(limit * 2, 20)})
        found: list[PersonCredit] = []
        for _, document in hits(answer):
            if (
                not document.get("users_count")
                or document.get("compilation")
                or document.get("is_partial_book")
            ):
                continue
            credit = map_book(document)
            if credit is not None:
                authors = [str(a)[:120] for a in document.get("author_names") or [] if a][:3]
                found.append(replace(credit, role=", ".join(authors) or None))
        found = found[:limit]
        wanted = told_in(language, languages(self.service.config.get("languages")))
        if wanted and found:
            titles = await local_titles(self.connector, self.service, [c.tmdb_id for c in found], wanted)
            found = [replace(c, title=titles.get(c.tmdb_id, c.title)) for c in found]
        return found

    async def book(self, ref: str) -> BookDetails | None:
        """#367: a book's sheet (a merged duplicate's: the book it was merged into's), kept a while."""
        if not ref.isdigit():
            return None
        wanted = languages(self.service.config.get("languages"))
        key = (self.service.service_id, ref)
        kept = _SHEETS.get(key)
        if kept is not None and time.monotonic() - kept[0] < KEPT_SECONDS:
            return preferred(kept[1], wanted) if kept[1] else None
        found = (await self._ask(BOOK, {"id": int(ref)})).get("books_by_pk")
        canonical = (found or {}).get("canonical_id")
        if isinstance(canonical, int) and str(canonical) != ref:
            found = (await self._ask(BOOK, {"id": canonical})).get("books_by_pk") or found
        details = map_details(found)
        if len(_SHEETS) > 2000:
            _SHEETS.clear()
        _SHEETS[key] = (time.monotonic(), details)
        return preferred(details, wanted) if details else None

    async def cover(self, ref: str, size: str) -> bytes:
        return await self.images.fetch(ref)
