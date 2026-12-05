"""Issue 545: the sign-in page's background.

- The administrator's choice (``visuals.signInBackground``): the wall of the library's posters (the default;
  the neutral background when no media server gives enough of them), the neutral background, or one of the
  animated backgrounds the visual packs already bring (the ambiences, worn behind the portal or a profile).
- Choosing one's own is a perk sold in the shop (``login_backdrop``; nobody sells it, nobody chooses): its
  owner picks among the animated backgrounds they own (bought, won, or everyone's). The sign-in page cannot
  know who comes: the browser remembers the background of the last member who signed in on it (nothing
  else) and asks for it.
- Anything a browser asks for that is not an animated background falls back to the administrator's.
"""

from typing import Annotated, Any
from uuid import UUID

from pydantic import Field

from portalab.capabilities.config import CAPABILITY as CONFIG
from portalab.capabilities.media_core import SIGN_IN_POSTERS
from portalab.capabilities.registry import CapabilityRegistry
from portalab.capabilities.themes import COSMETICS
from portalab.capabilities.visuals import external_looks
from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog
from portalab.core.logging import get_logger

OWNER = "module:visuals"
SETTING = "visuals.signInBackground"
POSTERS = "posters"
NEUTRAL = "neutral"
# the animated backgrounds: the ambiences, which a profile's background wears too (the same looks)
SOLD_AS = (("ambient", "ambient"), ("profile_background", "background"))
PERK = ("login_backdrop", "feature")
# what the sign-in page cannot draw: nothing, and the sky over a member's own place (their weather)
UNSHOWN = frozenset({"none", "weather", "weathersky"})
POSTER_PATH = "/api/v1/auth/sign-in-background/posters/"
CHOICE = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9_.-]*$")]
log = get_logger("portalab.visuals")


def declare_sign_in_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    if SETTING not in {d.key for d in catalog.all()}:
        declare(
            scope="global",
            key=SETTING,
            schema=CHOICE,
            default=POSTERS,
            user_overridable=True,
            owner=OWNER,
            description=(
                "The sign-in page's background: « posters » (a wall of the library's posters, everyone sees "
                "it), « neutral », or an animated background of the visual packs. A member owning the perk "
                "may choose one of theirs, shown on the devices they sign in on."
            ),
        )


declare_sign_in_settings()


def backgrounds() -> tuple[str, ...]:
    """The animated backgrounds one may name (the live packs' ambiences), but those the page cannot draw."""
    return tuple(look for look in external_looks.known("ambient") if look not in UNSHOWN)


class SignInBackgrounds:
    def __init__(self, packs: Any, capabilities: CapabilityRegistry) -> None:
        self.packs = packs  # ``VisualPacks``: ``sign_in_look(look)``
        self.capabilities = capabilities

    def _provider(self, name: str) -> Any | None:
        try:
            providers = self.capabilities.system_providers(name)
        except Exception:
            return None
        return providers[0].provider if providers else None

    @staticmethod
    def known(value: str) -> bool:
        return value in (POSTERS, NEUTRAL) or value in backgrounds()

    async def setting(self, user_id: UUID | None = None) -> str:
        config = self._provider(CONFIG)
        if config is None:
            return POSTERS
        try:
            value = (await config.get(SETTING, user_id=user_id)).value
        except Exception:
            return POSTERS
        return str(value) if value and self.known(str(value)) else POSTERS

    # --- the member's side: the perk, the animated backgrounds they own -------------------------------------
    async def perk_unlocked(self, user_id: UUID | None) -> bool:
        cosmetics = self._provider(COSMETICS)
        if cosmetics is None or user_id is None:
            return False
        # a perk the shop sells: nobody sells it, nobody chooses (the administrator's background for all)
        return bool(await cosmetics.owned(user_id, *PERK))

    async def owned(self, user_id: UUID) -> frozenset[str]:
        """The animated backgrounds the member may wear: those owned (as an ambience or a profile's
        background) and those nobody sells (everyone's)."""
        cosmetics = self._provider(COSMETICS)
        if cosmetics is None:
            return frozenset()
        sold: set[str] = set()
        mine: set[str] = set()
        for kind, field in SOLD_AS:
            sold |= set(await cosmetics.sold(kind, field))
            mine |= set(await cosmetics.owned(user_id, kind, field))
        free = set(external_looks.free("ambient"))
        return frozenset(look for look in backgrounds() if look in mine or look in free or look not in sold)

    async def errors(self, value: Any, user_ref: str | None = None) -> list[str]:
        """The setting's check: a known choice; a member's own only with the perk and an owned background."""
        if value is None:
            return []
        if not isinstance(value, str) or not self.known(value):
            return [f"{value!r} is not a sign-in background"]
        if user_ref is None:
            return []  # the administrator's: any of them
        try:
            user = UUID(user_ref)
        except ValueError:
            return ["unknown member"]
        if not await self.perk_unlocked(user):
            return ["choosing one's own sign-in background is sold in the shop"]
        if value not in (POSTERS, NEUTRAL) and value not in await self.owned(user):
            return [f"{value!r} is sold in the shop: buy it to use it"]
        return []

    async def catalog(self, user_id: UUID) -> dict[str, Any]:
        """What the member's picker shows: the perk, the administrator's choice, theirs, the backgrounds
        they own (and how many more the shop sells)."""
        owned = await self.owned(user_id)
        perk: dict[str, Any] = {}
        reader = getattr(self._provider(COSMETICS), "details", None)
        if reader is not None:
            try:
                perk = await reader(*PERK)
            except Exception:
                perk = {}
        return {
            "unlocked": await self.perk_unlocked(user_id),
            "perk": next(iter(perk.values()), None),
            "portal": await self.setting(None),
            "current": await self.setting(user_id),
            "looks": [{"key": key, "locked": False} for key in backgrounds() if key in owned],
            "in_shop": sum(1 for key in backgrounds() if key not in owned),
        }

    # --- the public sign-in page -------------------------------------------------------------------------
    async def public(self, remembered: str | None) -> dict[str, Any]:
        """The background to draw: the remembered one when it still is an animated background, else the
        administrator's; a wall without enough posters falls back to the neutral one."""
        choice = remembered if remembered and self.known(remembered) else await self.setting(None)
        if choice not in (POSTERS, NEUTRAL):
            # a pack's: its stylesheet or shader comes with it; Portalab's own drawing needs nothing more
            found = await self.packs.sign_in_look(choice)
            return {"kind": "look", "look": choice, **(found or {})}
        if choice == POSTERS:
            wall = self._provider(SIGN_IN_POSTERS)
            try:
                drawn = list(await wall.wall()) if wall is not None else []
            except Exception:
                log.warning("sign-in wall not drawn")
                drawn = []
            if drawn:
                return {"kind": POSTERS, "posters": [f"{POSTER_PATH}{image_id}" for image_id in drawn]}
        return {"kind": NEUTRAL}

    async def poster(self, image_id: UUID, known: str | None) -> tuple[str, bytes | None] | None:
        wall = self._provider(SIGN_IN_POSTERS)
        if wall is None:
            return None
        try:
            result: tuple[str, bytes | None] | None = await wall.poster(image_id, known)
        except Exception:
            return None
        return result
