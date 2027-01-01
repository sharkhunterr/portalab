"""Capability contracts known to the kernel, declared once into a fresh registry at start-up."""

from portalab.capabilities import (
    activity,
    admin_authority,
    administration,
    aggregation,
    ai,
    campaigns,
    conduct,
    config,
    confirmations,
    content,
    dashboard,
    economy,
    events,
    health,
    household,
    i18n,
    identity_directory,
    marketplace,
    media,
    media_core,
    notifications,
    observability,
    plugins,
    privacy_participants,
    progression_reset,
    retro,
    search,
    service_data,
    statistics,
    support,
    terms,
    themes,
    user_grants,
    visibility,
    visuals,
)
from portalab.capabilities.navigation import attention
from portalab.capabilities.registry import CapabilityRegistry, CapabilitySpec

KERNEL_SPECS: tuple[CapabilitySpec, ...] = (
    admin_authority.SPEC,
    identity_directory.SPEC,
    identity_directory.CONTACT_SPEC,
    identity_directory.ACCOUNTS_SPEC,
    identity_directory.VERIFICATION_SPEC,
    identity_directory.PASSWORD_RESET_SPEC,
    identity_directory.MEMBERS_SPEC,
    household.SPEC,
    household.PROFILE_ACCOUNTS_SPEC,
    privacy_participants.ERASURE_SPEC,
    privacy_participants.EXPORT_SPEC,
    progression_reset.SPEC,  # issue 557: every member's progression back to zero
    user_grants.SPEC,
    user_grants.ROLES_SPEC,
    confirmations.SPEC,
    attention.SPEC,
    service_data.SPEC,
    visibility.PREFERENCE_SPEC,
    aggregation.SPEC,
    terms.SPEC,
    terms.RULES_SPEC,  # issue 684
    *conduct.SPECS,  # issue 684
    config.SPEC,
    config.LOCALE_SPEC,
    config.I18N_SPEC,
    *administration.SPECS,
    *health.SPECS,
    *observability.SPECS,
    events.STATS_SPEC,
    *i18n.SPECS,
    *search.SPECS,
    *dashboard.SPECS,
    *support.SPECS,
    *notifications.SPECS,
    *statistics.SPECS,
    *media.SPECS,
    *media_core.SPECS,
    *retro.SPECS,  # 419: retro play
    activity.SPEC,
    *content.SPECS,
    *ai.SPECS,
    *economy.SPECS,
    *marketplace.SPECS,
    *plugins.SPECS,
    *campaigns.SPECS,
    themes.SPEC,
    themes.ENTITLEMENTS_SPEC,
    themes.COSMETICS_SPEC,
    visuals.CATALOG_WRITER_SPEC,  # 028: visual packs
    visuals.INTERFACE_REGISTRY_SPEC,
)


def new_registry() -> CapabilityRegistry:
    registry = CapabilityRegistry()
    for spec in KERNEL_SPECS:
        registry.declare(spec)
    return registry
