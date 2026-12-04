"""#528 — a newsletter's article cover: the brand shown once (above the title the news desk wrote), the
period, and the letter's posters in the order it shows them — six at most, only those its token answers."""

from typing import Any

from portalab.modules.news.editions.cover import PICTURES, edition_cover
from portalab.modules.news.models import NewsletterEdition


def _edition(title: str, data: dict[str, Any]) -> NewsletterEdition:
    return NewsletterEdition(title=title, token="tok_" + "x" * 30, data=data)


def _items(*pictures: str | None) -> list[dict[str, Any]]:
    return [{"title": f"t{i}", "picture": p} for i, p in enumerate(pictures)]


def test_the_brand_is_shown_once_above_the_title() -> None:
    data = {"site": "Xenoportal", "period_label": "du 2 nov. au 2 déc."}
    cover = edition_cover(_edition("Xenoportal — Sorties Livres / Livres Audio", data))
    assert cover["brand"] == "Xenoportal"
    assert cover["title"] == "Sorties Livres / Livres Audio"
    assert cover["period"] == "du 2 nov. au 2 déc."
    # a title that only starts like the brand, or is the brand alone, stays whole
    assert edition_cover(_edition("Xenoportalia hebdo", data))["title"] == "Xenoportalia hebdo"
    assert edition_cover(_edition("Xenoportal — ", data))["title"] == "Xenoportal — "
    assert edition_cover(_edition("La lettre", {}))["brand"] is None


def test_the_posters_in_their_order_six_at_most_and_only_the_letter_s_own() -> None:
    sections = [
        {"kind": "additions", "items": _items("b-one", None, "t-two.jpg", "b-one")},
        {"kind": "upcoming", "items": _items("p3", "p4", "p5", "p6", "p7", "p8")},
    ]
    listed = ["b-one", "t-two.jpg", "p3", "p4", "p5", "p6", "p7", "p8"]
    cover = edition_cover(_edition("Lettre", {"sections": sections, "pictures": listed}))
    assert len(cover["pictures"]) == PICTURES
    assert [url.rsplit("/", 1)[1] for url in cover["pictures"]] == [
        "b-one",
        "t-two.jpg",
        "p3",
        "p4",
        "p5",
        "p6",
    ]
    assert all(url.startswith(f"/api/v1/newsletters/pictures/tok_{'x' * 30}/") for url in cover["pictures"])
    # a picture the edition does not list would not answer: never offered
    unlisted = edition_cover(_edition("Lettre", {"sections": sections, "pictures": ["p3"]}))
    assert [url.rsplit("/", 1)[1] for url in unlisted["pictures"]] == ["p3"]
    assert edition_cover(_edition("Lettre", {}))["pictures"] == []
