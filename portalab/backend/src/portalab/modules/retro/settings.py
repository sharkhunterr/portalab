"""Retro play settings, declared to Administration (issue 586)."""

from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:retro"
OWN_ACCOUNT_REQUIRED = "retro.ownAccountRequired"


def declare_retro_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    if OWN_ACCOUNT_REQUIRED not in {declaration.key for declaration in catalog.all()}:
        declare(
            scope="global",
            key=OWN_ACCOUNT_REQUIRED,
            schema=bool,
            default=True,
            owner=OWNER,
            description=(
                "Members play a game library's games in the portal only once they authorised Portalab on "
                "their own account there (RomM): their sessions, saves and play time are then theirs in the "
                "library too. Without it they play in the library itself. Off: everyone plays through the "
                "library's own account."
            ),
        )


declare_retro_settings()
