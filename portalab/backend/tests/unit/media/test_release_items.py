"""Issue 620: a media release in the calendar tells its kind (in cinemas, on digital…) and whether it is
already in the library; a film in cinemas, when it comes home."""

from datetime import date
from typing import Any

from portalab.modules.media.insights.calendar_source import MediaReleaseCalendarSource


def _release(**changes: Any) -> dict[str, Any]:
    return {
        "kind": "movie",
        "title": "Spider-Man: Brand New Day",
        "parent_title": None,
        "at": "2026-07-29T00:00:00+00:00",
        "type": "cinema",
        "available": False,
        "object_id": None,
        "home_at": "2026-10-14T00:00:00+00:00",
        **changes,
    }


def test_a_film_in_cinemas_tells_when_it_comes_home() -> None:
    item = MediaReleaseCalendarSource(upcoming=None)._item(_release())  # type: ignore[arg-type]
    assert item.release == "cinema" and item.home_on == date(2026, 10, 14)
    assert item.status == "scheduled"


def test_a_release_already_in_the_library_says_so() -> None:
    item = MediaReleaseCalendarSource(upcoming=None)._item(  # type: ignore[arg-type]
        _release(type="digital", available=True, home_at=None)
    )
    assert item.release == "digital" and item.home_on is None and item.status == "available"
