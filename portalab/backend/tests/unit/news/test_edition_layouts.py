"""Issue 610 — an edition's new looks: « Fiches » (a poster framed in its kind's colour, sides alternating),
« Cinéma » (each title on its backdrop) and « Écran » (the first on a backdrop banner, the rest in lines)."""

from typing import Any

from portalab.modules.news.editions.pictures import PICTURE
from portalab.modules.news.editions.render import KIND_COLORS, render
from portalab.modules.news.editions.template import BUILTIN, Section, TemplateDefinition

PORTAL = "https://portal.example"
TOKEN = "a" * 32


def words(key: str, params: Any = None) -> str:
    return {"edition.onTop": "À la une", "edition.kind.movie": "Film", "edition.kind.book": "Livres"}.get(
        key, key
    )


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


def drawn(layout: str, items: list[dict[str, Any]]) -> str:
    template = TemplateDefinition(
        name="Test",
        palette=BUILTIN["portalab"].palette,
        sections=[Section(kind="additions", layout=layout)],  # type: ignore[arg-type]
    )
    snapshot = {
        "portal": PORTAL,
        "token": TOKEN,
        "sections": [{"kind": "additions", "title": "Nouveaux films", "items": items}],
    }
    html, _ = render(template, snapshot, words)
    return html


def test_cards_frame_each_poster_in_its_kind_colour_and_alternate_sides() -> None:
    html = drawn("cards", [item("Un peu avant minuit"), item("Peau d'homme"), item("Le Livre", "book")])
    assert html.count(f"border-left:5px solid {KIND_COLORS['movie']}") == 1
    assert html.count(f"border-right:5px solid {KIND_COLORS['movie']}") == 1  # the second, flipped
    assert f"border-left:5px solid {KIND_COLORS['book']}" in html  # the third, back on the left
    assert ">Film</span>" in html and "★ 6.9" in html and "2026 · Drame" in html
    assert f"{PORTAL}/api/v1/newsletters/pictures/{TOKEN}/t-poster.jpg" in html


def test_an_episode_takes_its_series_colour() -> None:
    assert f"solid {KIND_COLORS['series']}" in drawn("cards", [item("Oggy", "episode")])


def test_cinema_lays_a_title_on_its_backdrop_and_a_title_without_one_as_a_card() -> None:
    html = drawn("cinema", [item("Le Diable noir", backdrop="w-scene.jpg"), item("Le Livre", "book")])
    backdrop = f"{PORTAL}/api/v1/newsletters/pictures/{TOKEN}/w-scene.jpg"
    assert f"background-image:url('{backdrop}')" in html and f'background="{backdrop}"' in html
    assert "rgba(8,10,18,0.78)" in html  # darkened, the text readable
    assert f"border-left:5px solid {KIND_COLORS['book']}" in html  # no backdrop: a plain card


def test_screen_puts_the_first_on_a_banner_and_the_others_in_lines() -> None:
    html = drawn(
        "screen", [item("Un peu avant minuit", backdrop="w-scene.jpg"), item("Peau d'homme"), item("Titeuf")]
    )
    assert html.count("background-image:url(") == 1
    assert "À la une" in html and html.count(">Peau d&#x27;homme</a>") == 1 and "Titeuf" in html


def test_screen_without_a_backdrop_keeps_its_banner_plain() -> None:
    html = drawn("screen", [item("Le Livre", "book")])
    assert "background-image" not in html and "À la une" in html


def test_titles_are_escaped_and_no_picture_leaves_without_the_edition_token() -> None:
    html = drawn("cinema", [item("<script>x</script>", backdrop="w-scene.jpg")])
    assert "<script>x" not in html and "&lt;script&gt;" in html
    bare = drawn("cinema", [item("Sans jeton", backdrop="w-scene.jpg")]).replace(TOKEN, "")
    assert "/pictures//w-scene.jpg" in bare  # every picture through the edition's own route


def test_articles_never_take_a_poster_layout() -> None:
    template = TemplateDefinition(
        name="Test", palette=BUILTIN["portalab"].palette, sections=[Section(kind="articles", layout="cinema")]
    )
    snapshot = {"sections": [{"kind": "articles", "title": "Articles", "items": [item("Note", "article")]}]}
    html, _ = render(template, snapshot, words)
    assert "background-image" not in html and "border-left:5px" not in html


def test_the_new_templates_are_built_in_and_backdrops_are_pictures_of_an_edition() -> None:
    assert {"cards", "cinema", "screen"} <= set(BUILTIN)
    assert {s.layout for s in BUILTIN["screen"].sections} >= {"screen", "compact"}
    assert PICTURE.fullmatch("w-91AH5BKrPHSCkUcvUp9mZRMyTCa.jpg")
    assert not PICTURE.fullmatch("w-../../etc/passwd")
