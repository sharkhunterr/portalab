"""Issue 548: an article's first image is its picture — its cover on the lists and on its page; none
without an image of the portal's."""

from types import SimpleNamespace
from uuid import uuid4

from portalab.modules.news.api.router import _card
from portalab.modules.news.editions.cover import article_picture

ASSET = "0190f0a0-0000-7000-8000-00000000000a"


def _row(html: str) -> SimpleNamespace:
    return SimpleNamespace(
        id=uuid4(),
        slug="s",
        title="T",
        summary="",
        category_id=None,
        published_at=None,
        status="published",
        rendered_html=html,
    )


def test_the_first_image_is_the_picture() -> None:
    first = f'<img src="/api/v1/content/assets/{ASSET}" alt="a" data-asset="{ASSET}">'
    html = f'<p>Intro</p>{first}<img src="/api/v1/content/assets/{uuid4()}">'
    assert _card(_row(html)).picture == f"/api/v1/content/assets/{ASSET}"
    assert _card(_row("<p>No image</p>")).picture is None
    assert _card(_row('<img src="https://elsewhere.example/x.png">')).picture is None


def test_the_dashboard_widget_reads_the_same_picture() -> None:
    """The dashboard's « Latest news » shows the article's own image too, not a generated cover."""
    html = f'<p>Intro</p><img src="/api/v1/content/assets/{ASSET}" alt="a">'
    assert article_picture(html) == f"/api/v1/content/assets/{ASSET}"
    assert article_picture(None) is None
