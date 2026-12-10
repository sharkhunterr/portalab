"""What the member came for (the welcome's « What are you here for? », ``shell.onboarding.interests``): the
families of works they left unticked are kept out of their lists — the catalog, the shelves, the search, the
widgets and the statistics' tabs. A title stays reachable by its own link; nothing is kept out while the
member has chosen nothing, and the kinds the question does not ask about (music, live TV…) never are.

Reading libraries hold magazines, manga and comics among their books: the four reading interests stand
together for the reading kinds — one of them ticked keeps them all."""

from collections.abc import Iterable

INTERESTS_KEY = "shell.onboarding.interests"
READING = ("books", "magazines", "manga", "comics")
# each family of the question: its interests, and the catalog kinds it speaks for
FAMILIES: dict[str, tuple[tuple[str, ...], tuple[str, ...]]] = {
    "movies": (("movies",), ("movie",)),
    "series": (("series",), ("series", "season", "episode")),
    "reading": (READING, ("book", "comic", "manga", "magazine")),
    "audiobooks": (("audiobooks",), ("audiobook",)),
    "games": (("retro_games",), ("game",)),
}
KNOWN = frozenset(i for interests, _ in FAMILIES.values() for i in interests)


def ignored_kinds(interests: Iterable[object]) -> frozenset[str]:
    """The catalog kinds a member's interests leave out — none while nothing is chosen."""
    chosen = {str(i) for i in interests} & KNOWN
    if not chosen:
        return frozenset()
    left = [kinds for wanted, kinds in FAMILIES.values() if not chosen & set(wanted)]
    return frozenset(kind for kinds in left for kind in kinds)
