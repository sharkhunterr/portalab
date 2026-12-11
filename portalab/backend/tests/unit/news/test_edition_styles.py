"""Issue 611 — six more looks for an edition (BD, Néon, Pastel, Ticket, Polaroïd, Magazine), each
drawn only with what mail clients keep: tables, inline styles, solid colours and borders."""

import re
from typing import Any

import pytest

from portalab.modules.news.editions.render import render
from portalab.modules.news.editions.styles import LOOKS, STYLES
from portalab.modules.news.editions.template import BUILTIN, Section, TemplateDefinition

PORTAL = "https://portal.example"
TOKEN = "a" * 32
STYLED = ["comic", "neon", "pastel", "ticket", "polaroid", "magazine"]


def words(key: str, params: Any = None) -> str:
    if key == "edition.ticket.hall":
        return f"Salle {params['number']}"
    return {"edition.ticket.rating": "NOTE", "edition.kind.movie": "Film"}.get(key, key)


def item(title: str, kind: str = "movie", **extra: Any) -> dict[str, Any]:
    return {
        "title": title,
        "kind": kind,
        "route": "/media/x",
        "year": 2026,
        "genres": ["Drame"],
        "rating": 6.9,
        "overview": "Une histoire.",
        "picture": "t-poster.jpg",
        **extra,
    }


def drawn(name: str, items: list[dict[str, Any]], *, kind: str = "additions") -> str:
    snapshot = {
        "portal": PORTAL,
        "token": TOKEN,
        "site": "Portalab",
        "sections": [{"kind": kind, "title": "Nouveaux films", "items": items}],
    }
    builtin = BUILTIN[name]
    lead = (
        "list" if kind == "articles" else builtin.sections[2].layout
    )  # the template's own layout for titles
    template = builtin.model_copy(update={"sections": [Section(kind=kind, layout=lead)]})  # type: ignore[arg-type]
    html, _ = render(template, snapshot, words)
    return html


def test_every_style_has_a_built_in_template_and_a_look() -> None:
    assert set(STYLES) == {"standard", *STYLED}
    for name in STYLED:
        assert BUILTIN[name].style == name
        assert name in LOOKS


def test_a_template_without_a_style_stays_standard() -> None:
    template = TemplateDefinition(
        name="Test", palette=BUILTIN["portalab"].palette, sections=[Section(kind="notice")]
    )
    assert template.style == "standard"
    html, _ = render(template, {"portal": PORTAL, "token": TOKEN, "sections": []}, words)
    assert "fonts.googleapis.com" not in html


@pytest.mark.parametrize("name", STYLED)
def test_each_style_draws_its_titles_with_mail_safe_css(name: str) -> None:
    html = drawn(name, [item("Un peu avant minuit", backdrop="w-scene.jpg"), item("Peau d'homme")])
    assert ">Un peu avant minuit</a>" in html and ">Peau d&#x27;homme</a>" in html
    assert f"{PORTAL}/api/v1/newsletters/pictures/{TOKEN}/t-poster.jpg" in html
    styles = " ".join(re.findall(r'style="([^"]*)"', html))
    assert "gradient(" not in styles
    for dropped in ("box-shadow", "text-shadow", "transform", "position", "background-image"):
        assert not re.search(rf"(?<![\w-]){dropped}\s*:", styles), f"{name}: {dropped}"
    assert LOOKS[name].link in html  # its fonts, a bonus where the client loads them


@pytest.mark.parametrize("name", STYLED)
def test_each_style_escapes_what_it_shows(name: str) -> None:
    html = drawn(name, [item("<script>x</script>", genres=["<b>"], overview="<img src=x>")])
    assert "<script>x" not in html and "<b>" not in html and "<img src=x>" not in html


def test_a_ticket_numbers_its_screens() -> None:
    html = drawn("ticket", [item("Un"), item("Deux")])
    assert "Salle 1" in html and "Salle 2" in html and "NOTE" in html


def test_the_magazine_puts_its_first_title_on_the_front_page_with_its_backdrop() -> None:
    html = drawn("magazine", [item("Un peu avant minuit", backdrop="w-scene.jpg"), item("Titeuf")])
    backdrop = f"{PORTAL}/api/v1/newsletters/pictures/{TOKEN}/w-scene.jpg"
    assert f'<img src="{backdrop}"' in html  # an image, not a CSS background
    assert "« Une histoire. »" in html and "Titeuf" in html


def test_articles_keep_their_list_in_every_style() -> None:
    for name in STYLED:
        html = drawn(name, [item("Le billet", "article")], kind="articles")
        assert "Le billet" in html and "Salle 1" not in html
