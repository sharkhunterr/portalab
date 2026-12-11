"""Issue 528 — the cover of a newsletter's article: what its letter says of itself (its brand, the title the
news desk wrote, its period) over the posters it shows, in their order — read from the edition's snapshot,
so every letter already published gets one too. Its pictures are reached as the e-mail reaches them (the
edition's token, only the pictures it shows), which every reader of the letter already holds."""

import re
from collections.abc import Iterable, Mapping, Sequence
from typing import Any
from uuid import UUID

from sqlalchemy import select

from portalab.core.db import Database
from portalab.modules.news.models import NewsletterEdition

PICTURES = 6  # a mosaic of three by two at most
FIRST_IMAGE = re.compile(r'<img src="(/api/v1/content/assets/[0-9a-fA-F-]{36})"')


def article_picture(rendered_html: str | None) -> str | None:
    """Issue 548: an article's own first image — its cover wherever it is listed (the dashboard too)."""
    found = FIRST_IMAGE.search(rendered_html or "")
    return found.group(1) if found else None


SEPARATORS = (" — ", " \u2013 ", " - ", " : ", ": ", " | ")


def _pictures(sections: Sequence[Mapping[str, Any]], token: str) -> list[str]:
    seen: list[str] = []
    for section in sections:
        for item in section.get("items") or []:
            picture = str(item.get("picture") or "")
            if picture and picture not in seen:
                seen.append(picture)
            if len(seen) == PICTURES:
                break
        if len(seen) == PICTURES:
            break
    return [f"/api/v1/newsletters/pictures/{token}/{picture}" for picture in seen]


def _title(title: str, brand: str) -> str:
    """« Xenoportal — Sorties du mois » under the brand « Xenoportal »: the brand shown once, above."""
    if brand and title.startswith(brand):
        rest = title[len(brand) :]
        for separator in SEPARATORS:
            if rest.startswith(separator) and rest[len(separator) :].strip():
                return rest[len(separator) :].strip()
    return title


def edition_cover(edition: NewsletterEdition) -> dict[str, Any]:
    data = edition.data or {}
    brand = str(data.get("site") or "").strip()
    pictures = data.get("pictures") or []
    return {
        "brand": brand or None,
        "title": _title(edition.title, brand),
        "period": str(data.get("period_label") or "").strip() or None,
        # only the pictures the edition lists answer its route — the same list
        "pictures": [
            url
            for url in _pictures(data.get("sections") or [], edition.token)
            if url.rsplit("/", 1)[1] in pictures
        ],
    }


async def edition_covers(database: Database, rows: Iterable[Any]) -> dict[UUID, dict[str, Any]]:
    """The covers of these articles' letters, by edition — only the letters published."""
    ids = {row.edition_id for row in rows if getattr(row, "edition_id", None)}
    if not ids:
        return {}
    async with database.session() as session:
        editions = (
            await session.execute(
                select(NewsletterEdition).where(
                    NewsletterEdition.id.in_(ids), NewsletterEdition.status == "published"
                )
            )
        ).scalars()
        return {edition.id: edition_cover(edition) for edition in editions}
