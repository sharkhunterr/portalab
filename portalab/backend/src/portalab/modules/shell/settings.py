"""Shell settings (T003): admin navigation layout (global) and user navigation preferences (user tier)."""

from typing import Any

from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:shell"

SETTINGS: tuple[tuple[str, Any, Any, bool, str], ...] = (
    (
        "shell.navigation.layout",
        dict[str, Any],
        {},
        False,
        "Admin navigation layout: groups, order, pinned entries.",
    ),
    ("shell.navigation.allowUserOrdering", bool, True, False, "Let users reorder their navigation."),
    ("shell.shortcuts.defaults", dict[str, str], {}, False, "Portal default keyboard shortcut overrides."),
    ("shell.navigation.userOrder", list[str], [], True, "Your navigation order."),
    ("shell.shortcuts", dict[str, str], {}, True, "Your keyboard shortcuts."),
    ("shell.sidebarCollapsed", bool, False, True, "Collapse the navigation sidebar."),
    ("shell.navigation.expanded", list[str], [], True, "Navigation sections you keep expanded."),
    ("shell.welcome.dismissedAt", str | None, None, True, "When you dismissed the welcome card."),
    ("shell.onboarding.welcomedAt", str | None, None, True, "When you went through the welcome."),
    ("shell.onboarding.interests", list[str], [], True, "What you came for (films, series, books…)."),
    ("shell.onboarding.play", str | None, None, True, "How far you play: none to full."),
    ("shell.onboarding.tastes", list[str] | None, None, True, "What you want on your home."),
    ("shell.onboarding.stepsHiddenAt", str | None, None, True, "When you put the first steps away."),
    ("shell.onboarding.toursSeen", list[str], [], True, "The guided tours you saw to the end."),
    # issue 659: the app's media filters — the kinds shown as chips, those ticked by default, « All » or not
    ("shell.app.mediaFilters", dict[str, Any] | None, None, True, "Your media filters in the app."),
    # issue 672: the kinds the TV app leaves out — books, until the member asks for them
    ("shell.tv.hiddenKinds", list[str], ["book"], True, "The media kinds hidden in your TV app."),
    # issue 248: the last level-up you saw celebrated ({level, at}) — one reached while away waits for you
    ("shell.levelUp.celebrated", dict[str, Any] | None, None, True, "The last level-up you saw celebrated."),
)


def declare_shell_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {declaration.key for declaration in catalog.all()}
    for key, schema, default, user, description in SETTINGS:
        if key not in known:
            declare(
                scope="global",
                key=key,
                schema=schema,
                default=default,
                user_overridable=user,
                owner=OWNER,
                description=description,
            )


declare_shell_settings()
