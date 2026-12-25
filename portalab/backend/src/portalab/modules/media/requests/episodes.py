"""Issue 666: how much of a series is here — the episodes its download manager knows (their air dates, their
files) crossed with those the library holds: what is missing, what is still to come and when.

A series is *partially* available when an episode already aired is missing, or when a season under way still
has episodes to come. A season not started yet does not make it partial: everything out so far is here."""

from collections.abc import Collection, Sequence
from datetime import datetime
from typing import Any

from portalab.capabilities.media import SourceEpisode

LISTED = 400  # a very long series: the count stays exact, the list stops there


def _row(episode: SourceEpisode) -> dict[str, Any]:
    return {
        "season": episode.season,
        "episode": episode.episode,
        "title": episode.title,
        "at": episode.air_at.isoformat() if episode.air_at else None,
    }


def summary(
    episodes: Sequence[SourceEpisode],
    library: Collection[tuple[int, int]],
    now: datetime,
    *,
    ended: bool = False,
    season: int | None = None,
) -> dict[str, Any] | None:
    """What a series (or one ``season`` of it) has here, misses and expects; the specials are left out.
    ``library``: the (season, episode) numbers the library holds. ``None`` when nothing is known."""
    known = sorted(
        (e for e in episodes if e.season > 0 and season in (None, e.season)),
        key=lambda e: (e.season, e.episode),
    )
    held = {(s, n) for s, n in library if s > 0 and season in (None, s)}
    if not known:
        return None
    here = [e for e in known if e.has_file or (e.season, e.episode) in held]
    present = {(e.season, e.episode) for e in here}
    absent = [e for e in known if (e.season, e.episode) not in present]
    missing = [e for e in absent if e.air_at is not None and e.air_at <= now]
    # no date: not announced yet — of a series that ended, it will not come
    coming = [
        e for e in absent if (e.air_at is None and not ended) or (e.air_at is not None and e.air_at > now)
    ]
    coming.sort(key=lambda e: (e.air_at is None, e.air_at or now, e.season, e.episode))
    count, lacking = len(here), len(missing)
    if held - {(e.season, e.episode) for e in known}:
        # the library numbers its episodes another way (an anime in one long season): only counts compare
        count = max(count, min(len(held), len(here) + len(missing)))
        lacking = len(here) + len(missing) - count
        missing = []
    started = {e.season for e in here} | {e.season for e in known if e.air_at and e.air_at <= now}
    under_way = any(e.season in started for e in coming)
    return {
        "here": count,
        "total": count + lacking + len(coming),
        "partial": count > 0 and (lacking > 0 or under_way),
        "missing_count": lacking,
        "missing": [_row(e) for e in missing[:LISTED]],
        "coming": [_row(e) for e in coming[:LISTED]],
    }
