"""Identity settings — declared to the Administration configuration system (plan §7, CD-011).

Values are code defaults until the Configuration step resolves the hierarchy; services receive an
:class:`IdentityConfig` snapshot, so the source of the values can change without touching them.
Durations are admin policy (CANONICAL_DECISIONS OQ-7 default); they are not product rules.
"""

from dataclasses import dataclass, field
from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:identity"

RegistrationMode = Literal["open", "invite_only"]
"""``open``: self-registration + verification. ``invite_only``: self-registration closed; accounts are created
by the Admin (``POST /users``) and activated by their verification token (decision 2026-10-01, CD-036)."""


class PasswordPolicy(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    min_length: int = Field(default=12, ge=8, le=128)
    max_length: int = Field(default=256, ge=16, le=1024)


class Argon2Params(BaseModel):
    """Argon2id cost parameters (OWASP baseline); changing them triggers rehash-on-login."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    time_cost: int = Field(default=3, ge=1, le=20)
    memory_cost_kib: int = Field(default=65536, ge=8192, le=1048576)
    parallelism: int = Field(default=4, ge=1, le=16)


@dataclass(frozen=True, slots=True)
class IdentityConfig:
    # issue 280: three days without activity, two weeks at most — the Admin's a day (behind a single sign-on
    # in front of the portal, signing in again goes unnoticed)
    session_idle_minutes: int = 3 * 24 * 60
    session_absolute_hours: int = 14 * 24
    admin_session_idle_minutes: int = 24 * 60
    verification_ttl_hours: int = 72
    deletion_grace_days: int = 30
    dormancy_days: int = 180
    export_ttl_hours: int = 7 * 24
    registration_mode: RegistrationMode = "invite_only"
    password_policy: PasswordPolicy = field(default_factory=PasswordPolicy)
    argon2_params: Argon2Params = field(default_factory=Argon2Params)


_DEFAULTS = IdentityConfig()

_DECLARATIONS: tuple[tuple[str, Any, Any, str], ...] = (
    (
        "identity.sessionIdleMinutes",
        int,
        _DEFAULTS.session_idle_minutes,
        "Minutes of inactivity after which a session expires.",
    ),
    (
        "identity.adminSessionIdleMinutes",
        int,
        _DEFAULTS.admin_session_idle_minutes,
        "Minutes of inactivity after which the Admin's session expires.",
    ),
    (
        "identity.sessionAbsoluteHours",
        int,
        _DEFAULTS.session_absolute_hours,
        "Maximum session lifetime in hours, regardless of activity.",
    ),
    (
        "identity.verificationTtlHours",
        int,
        _DEFAULTS.verification_ttl_hours,
        "Validity of an account verification token, in hours.",
    ),
    (
        "identity.deletionGraceDays",
        int,
        _DEFAULTS.deletion_grace_days,
        "Days an account stays in Pending Deletion (cancellable) before final deletion.",
    ),
    (
        "identity.dormancyDays",
        int,
        _DEFAULTS.dormancy_days,
        "Days without sign-in after which an Active account is marked Inactive.",
    ),
    (
        "identity.exportTtlHours",
        int,
        _DEFAULTS.export_ttl_hours,
        "Hours a personal-data export stays downloadable before it is deleted.",
    ),
    (
        "identity.registrationMode",
        RegistrationMode,
        _DEFAULTS.registration_mode,
        "open: self-registration; invite_only: accounts are created by the Admin.",
    ),
    (
        "identity.passwordPolicy",
        PasswordPolicy,
        _DEFAULTS.password_policy,
        "Password length policy for local credentials.",
    ),
    (
        "identity.argon2Params",
        Argon2Params,
        _DEFAULTS.argon2_params,
        "Argon2id parameters; a change re-hashes passwords on the next sign-in.",
    ),
)


# 027: single sign-on (OIDC — Authentik): members sign in with their homelab account
OIDC_ENABLED = "identity.oidc.enabled"
OIDC_ISSUER = "identity.oidc.issuer"
OIDC_CLIENT_ID = "identity.oidc.clientId"
OIDC_CLIENT_SECRET = "identity.oidc.clientSecret"  # noqa: S105 — the setting's key, not a secret
OIDC_LABEL = "identity.oidc.label"
OIDC_CREATE = "identity.oidc.createAccounts"
OIDC_TRUST_EMAIL = "identity.oidc.trustUnverifiedEmail"
OIDC_DIRECT = "identity.oidc.direct"  # issue 541: the sign-in page goes straight to the provider
_OIDC: tuple[tuple[str, Any, Any, str, bool], ...] = (
    (OIDC_ENABLED, bool, False, "Offer « Sign in with » the single sign-on on the sign-in page.", False),
    (
        OIDC_ISSUER,
        str | None,
        None,
        "The provider's issuer URL, e.g. https://sso.example.org/application/o/portalab/",
        False,
    ),
    (OIDC_CLIENT_ID, str | None, None, "The OAuth2/OpenID client ID given by the provider.", False),
    (OIDC_CLIENT_SECRET, str | None, None, "The client secret given by the provider (secret).", True),
    (OIDC_LABEL, str, "Authentik", "The provider's name on the sign-in button.", False),
    (
        OIDC_DIRECT,
        bool,
        False,
        "Send the sign-in page straight to the provider (with a forward-auth proxy in front of the portal: "
        "signed in there, signed in here). The local password stays reachable at /login?local=1.",
        False,
    ),
    (
        OIDC_CREATE,
        bool,
        True,
        "Create the portal account of a provider user signing in for the first time.",
        False,
    ),
    (
        OIDC_TRUST_EMAIL,
        bool,
        False,
        "Link a provider user to the portal account with the same e-mail even when the provider does not "
        "say it verified that e-mail (Authentik leaves it out for its own users). Only when members cannot "
        "change their e-mail at the provider: otherwise anyone there could take a portal account.",
        False,
    ),
)


# 027: the members' welcome (a few steps on first sign-in, the guided tour, the discovery missions)
ONBOARDING_ENABLED = "identity.onboarding.enabled"
ONBOARDING_MESSAGE = "identity.onboarding.welcomeMessage"
_ONBOARDING: tuple[tuple[str, Any, Any, str], ...] = (
    (
        ONBOARDING_ENABLED,
        bool,
        True,
        "Welcome new members with a few steps and a guided tour on first sign-in.",
    ),
    (
        ONBOARDING_MESSAGE,
        str,
        "",
        "The administrator's word shown on the first step of the welcome (empty: the portal's own).",
    ),
)


# issue 588: a member who forgot their password asks for a link by e-mail — off by default; only usable once
# the e-mail sending and the portal's public address are set (the link is built from that address)
PASSWORD_RESET_ENABLED = "identity.passwordReset.enabled"  # noqa: S105 — a setting key, not a secret
PASSWORD_RESET_MINUTES = "identity.passwordReset.tokenMinutes"  # noqa: S105 — a setting key
PASSWORD_RESET_DEFAULT_MINUTES = 30
PASSWORD_RESET_MAX_MINUTES = 120
_PASSWORD_RESET: tuple[tuple[str, Any, Any, str], ...] = (
    (
        PASSWORD_RESET_ENABLED,
        bool,
        False,
        "Offer « Forgot password? » on the sign-in page: a member gets a one-time link by e-mail (needs the "
        "e-mail sending and the portal's public address). Never for the Admin nor single sign-on accounts.",
    ),
    (
        PASSWORD_RESET_MINUTES,
        Annotated[int, Field(ge=5, le=PASSWORD_RESET_MAX_MINUTES)],
        PASSWORD_RESET_DEFAULT_MINUTES,
        "Minutes a password reset link stays valid (5 to 120).",
    ),
)


# 028 (FR-041): the intrusion guard's thresholds — points within the window before a session (and its account)
# or an address is blocked, and for how long
GUARD_SETTINGS = {
    "session_limit": "security.guard.sessionLimit",
    "address_limit": "security.guard.addressLimit",
    "window": "security.guard.windowSeconds",
    "block_seconds": "security.guard.blockSeconds",
}
GUARD_BOUNDS = {
    "session_limit": (5, 200),
    "address_limit": (10, 1000),
    "window": (60, 3600),
    "block_seconds": (60, 86400),
}
_GUARD: tuple[tuple[str, type, int, str], ...] = (
    (
        GUARD_SETTINGS["session_limit"],
        int,
        20,
        "Suspicion points of a session before it is blocked (5 to 200).",
    ),
    (
        GUARD_SETTINGS["address_limit"],
        int,
        60,
        "Suspicion points of an address before it is blocked (10 to 1000).",
    ),
    (GUARD_SETTINGS["window"], int, 600, "Seconds the suspicion points are kept (60 to 3600)."),
    (GUARD_SETTINGS["block_seconds"], int, 900, "Seconds a block lasts (60 to 86400)."),
)


def declare_identity_settings(catalog: SettingCatalog = default_catalog) -> None:
    """Declare the identity keys through the kernel ``declare_setting`` (idempotent per catalog)."""
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {declaration.key for declaration in catalog.all()}
    for key, schema, default, description in _DECLARATIONS:
        if key in known:
            continue
        declare(
            scope="module",
            key=key,
            schema=schema,
            default=default,
            owner=OWNER,
            description=description,
        )
    for key, schema, default, description in _ONBOARDING:
        if key not in known:
            declare(
                scope="global", key=key, schema=schema, default=default, owner=OWNER, description=description
            )
    for key, schema, default, description in (*_GUARD, *_PASSWORD_RESET):
        if key not in known:
            declare(
                scope="global", key=key, schema=schema, default=default, owner=OWNER, description=description
            )
    for key, schema, default, description, sensitive in _OIDC:
        if key in known:
            continue
        declare(
            scope="global",
            key=key,
            schema=schema,
            default=default,
            owner=OWNER,
            description=description,
            **({"sensitive": True} if sensitive else {}),
        )


declare_identity_settings()
