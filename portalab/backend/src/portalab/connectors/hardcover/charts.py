"""Issue 549: Hardcover's lists of books — the last month's trending, the most read of all times, the
timeless (the best rated, a ratings floor, 30 years old and more) and a season's (its readers' tag) —, each
book told by its title in the member's language when one of its editions has it."""

from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media import ChartEntry

LIMIT = 40
AGE = 30  # a timeless book's years at least
RATINGS = 1000  # a timeless book's ratings at least
TAGS = {"christmas": "Christmas", "halloween": "Halloween", "valentine": "Romance", "summer": "Summer"}
_FIELDS = "id title release_year image { url } contributions(limit: 4) { contribution author { name } }"
TRENDING = """query Trending($from: date!, $to: date!, $limit: Int!) {
  books_trending(from: $from, to: $to, limit: $limit, offset: 0) { ids }
}"""
BY_IDS = f"query ByIds($ids: [Int!]!) {{ books(where: {{id: {{_in: $ids}}}}) {{ {_FIELDS} }} }}"
POPULAR = f"""query Popular($limit: Int!) {{
  books(where: {{canonical_id: {{_is_null: true}}}}, order_by: {{users_count: desc}}, limit: $limit) {{
    {_FIELDS}
  }}
}}"""
TIMELESS = f"""query Timeless($limit: Int!, $year: Int!, $ratings: Int!) {{
  books(
    where: {{
      canonical_id: {{_is_null: true}}, ratings_count: {{_gte: $ratings}}, release_year: {{_lte: $year}}
    }}
    order_by: {{rating: desc}}
    limit: $limit
  ) {{ {_FIELDS} }}
}}"""
TAGGED = f"""query Tagged($limit: Int!, $tag: String!) {{
  books(
    where: {{canonical_id: {{_is_null: true}}, taggings: {{tag: {{tag: {{_eq: $tag}}}}}}}}
    order_by: {{users_count: desc}}
    limit: $limit
  ) {{ {_FIELDS} }}
}}"""
LOCAL = """query Local($ids: [Int!]!, $language: String!) {
  editions(
    where: {book_id: {_in: $ids}, language: {code2: {_eq: $language}}}
    order_by: {users_count: desc}
    limit: 200
  ) { book_id title }
}"""


def map_books(books: Any, local: Mapping[int, str], image_ref: Any) -> list[ChartEntry]:
    """Hardcover's books as chart entries — ``local``: a book's title in the member's language."""
    out: list[ChartEntry] = []
    for book in books if isinstance(books, list) else []:
        if not isinstance(book, Mapping) or not isinstance(book.get("id"), int):
            continue
        title = book.get("title")
        if not isinstance(title, str) or not title.strip():
            continue
        authors = tuple(
            dict.fromkeys(
                str(c["author"]["name"])[:120]
                for c in book.get("contributions") or []
                if isinstance(c, Mapping)
                and c.get("contribution") in (None, "Author")
                and isinstance(c.get("author"), Mapping)
                and c["author"].get("name")
            )
        )[:3]
        told = local.get(book["id"])
        year = book.get("release_year")
        out.append(
            ChartEntry(
                kind="book",
                title=(told or title).strip()[:300],
                ids={"hardcover": str(book["id"])},
                year=year if isinstance(year, int) else None,
                image=image_ref(book.get("image")),
                creators=authors,
                titles=(title.strip()[:300],) if told and told != title else (),
            )
        )
    return out


class HardcoverCharts:
    def __init__(self, connector: Any, service: ServiceHandle, image_ref: Any) -> None:
        self.connector, self.service, self.image_ref = connector, service, image_ref

    def kinds(self) -> Sequence[str]:
        return ("book",)

    async def _ask(self, document: str, variables: Mapping[str, Any]) -> Mapping[str, Any]:
        answer: Mapping[str, Any] = await self.connector.graphql(self.service, document, variables)
        return answer

    async def _books(self, name: str, theme: str | None, today: date) -> list[Any]:
        if name == "trending":
            since = (today - timedelta(days=30)).isoformat()
            found = await self._ask(TRENDING, {"from": since, "to": today.isoformat(), "limit": LIMIT})
            ids = [i for i in (found.get("books_trending") or {}).get("ids") or [] if isinstance(i, int)]
            if not ids:
                return []
            books = {b.get("id"): b for b in (await self._ask(BY_IDS, {"ids": ids})).get("books") or []}
            return [books[i] for i in ids if i in books]  # in the list's order
        if name == "popular":
            return list((await self._ask(POPULAR, {"limit": LIMIT})).get("books") or [])
        if name == "timeless":
            variables = {"limit": LIMIT, "year": today.year - AGE, "ratings": RATINGS}
            return list((await self._ask(TIMELESS, variables)).get("books") or [])
        if name == "theme" and theme in TAGS:
            return list((await self._ask(TAGGED, {"limit": LIMIT, "tag": TAGS[theme]})).get("books") or [])
        return []

    async def chart(
        self, kind: str, name: str, language: str, theme: str | None = None
    ) -> Sequence[ChartEntry]:
        if kind != "book":
            return []
        books = await self._books(name, theme, datetime.now(UTC).date())
        local: dict[int, str] = {}
        code = language[:2].lower()
        ids = [b["id"] for b in books if isinstance(b, Mapping) and isinstance(b.get("id"), int)]
        if ids and code != "en":
            for edition in (await self._ask(LOCAL, {"ids": ids, "language": code})).get("editions") or []:
                if (
                    isinstance(edition, Mapping)
                    and isinstance(edition.get("title"), str)
                    and isinstance(edition.get("book_id"), int)
                ):
                    local.setdefault(edition["book_id"], edition["title"])  # its most held edition
        return map_books(books, local, self.image_ref)
