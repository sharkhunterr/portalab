"""Issue 682 — what is unusual in someone's plays, when no tool (Tracearr) watches over them: two plays too
far apart for the time between them, too many screens at once. Pure functions, over one person's plays."""

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from itertools import pairwise
from math import asin, cos, radians, sin, sqrt
from uuid import UUID

EARTH_KM = 6371.0
FAR_KM = 500.0  # an address is placed at its provider's: nearer than that says nothing
FAST_KMH = 900.0  # a plane
CROWD = 3  # different devices playing together


@dataclass(frozen=True, slots=True)
class Seen:
    """A play, with where it was watched."""

    id: UUID
    start: datetime
    end: datetime
    device: str  # its key
    title: str
    city: str | None = field(default=None, repr=False)
    latitude: float | None = field(default=None, repr=False)
    longitude: float | None = field(default=None, repr=False)


@dataclass(frozen=True, slots=True)
class Journey:
    """Two plays no one can have watched both."""

    first: Seen
    then: Seen
    km: int
    minutes: int  # between the two; 0 when they overlap


def distance_km(a: Seen, b: Seen) -> float | None:
    if a.latitude is None or a.longitude is None or b.latitude is None or b.longitude is None:
        return None
    lat_a, lat_b = radians(a.latitude), radians(b.latitude)
    half = (
        sin((lat_b - lat_a) / 2) ** 2
        + cos(lat_a) * cos(lat_b) * sin(radians(b.longitude - a.longitude) / 2) ** 2
    )
    return 2 * EARTH_KM * asin(min(1.0, sqrt(half)))


def journeys(plays: Sequence[Seen]) -> list[Journey]:
    placed = sorted((p for p in plays if p.latitude is not None), key=lambda p: p.start)
    out = []
    for first, then in pairwise(placed):
        km = distance_km(first, then)
        if km is None or km < FAR_KM:
            continue
        hours = max(0.0, (then.start - first.end).total_seconds() / 3600)
        if hours * FAST_KMH < km:
            out.append(Journey(first, then, round(km), round(hours * 60)))
    return out


def crowds(plays: Sequence[Seen]) -> list[tuple[Seen, int]]:
    """Each time enough devices played together: the play that made it so, and how many they were."""
    out: list[tuple[Seen, int]] = []
    under_way: list[Seen] = []
    last: datetime | None = None
    for play in sorted(plays, key=lambda p: p.start):
        # a minute's overlap is an episode following another
        under_way = [p for p in under_way if p.end - play.start > timedelta(minutes=1)]
        under_way.append(play)
        count = len({p.device for p in under_way})
        if count >= CROWD and (last is None or play.start - last > timedelta(hours=12)):
            out.append((play, count))
            last = play.start
    return out
