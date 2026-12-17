"""The « to ask for » search group: a film or series, a book, a game in turn — none crowds out another."""

from __future__ import annotations

import asyncio
from uuid import uuid4

from portalab.capabilities.search import ParsedQuery, SearchItem
from portalab.core.authz_port import Principal
from portalab.modules.media.providers.search import RequestableSearchProvider


class _Allow:
    async def is_allowed(self, principal: object, permission: str) -> bool:
        return True


class _Catalog:
    def configured(self) -> bool:
        return True

    async def search(self, text: str, user: object, language: str) -> list[dict[str, object]]:
        return [
            {
                "kind": "series",
                "tmdb_id": n,
                "title": f"Series {n}",
                "year": 2000 + n,
                "status": "missing",
                "request": None,
                "route": f"/media/discover/series/{n}",
            }
            for n in range(5)
        ]


class _Titles:
    async def found(self, text: str, language: str, limit: int) -> list[SearchItem]:
        def item(kind: str, n: int) -> SearchItem:
            return SearchItem(
                kind="request",
                id=f"{kind}:s:{n}",
                title=f"{kind} {n}",
                url_ref=f"/media/{kind}?ref={n}",
                facets={"type": kind},
            )

        return [item("book", n) for n in range(5)] + [item("game", n) for n in range(5)]


def test_books_do_not_push_the_games_out() -> None:
    provider = RequestableSearchProvider(_Catalog(), _Allow(), lambda: "fr", titles=_Titles())  # type: ignore[arg-type]
    query = ParsedQuery(text="star wars", normalized="star wars", terms=("star", "wars"))
    items = asyncio.run(provider._found(query, Principal(user_id=uuid4()), 9, "fr"))
    kinds = [item.facets["type"] for item in items]
    assert kinds[:3] == ["series", "book", "game"]
    assert kinds.count("game") == 3
