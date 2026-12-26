"""Authorization settings declared to the Administration configuration system (plan §7, CD-011)."""

from dataclasses import dataclass
from typing import Annotated

from pydantic import StringConstraints

from portalab.core.config_declaration import SettingCatalog, declare_setting, default_catalog

OWNER = "module:authz"


@dataclass(frozen=True, slots=True)
class AuthzConfig:
    confirmation_ttl_seconds: int = 300
    audit_context_max_bytes: int = 4096


_DEFAULTS = AuthzConfig()
_DECLARATIONS = (
    (
        "authz.confirmationTtlSeconds",
        _DEFAULTS.confirmation_ttl_seconds,
        "Validity of a confirmation token for a sensitive action, in seconds.",
    ),
    (
        "authz.auditContextMaxBytes",
        _DEFAULTS.audit_context_max_bytes,
        "Maximum size of the (redacted) context stored with an audit entry.",
    ),
)

# spec 030: the audit trail copied elsewhere (``audit/offsite.py``, run by the worker) — declared here, with
# the others, for the web process to know them too (issue 669: the Configuration page did not show them). A
# path of a log file only: the copy can never be written over the portal's own files.
FILE_KEY = "audit.offsite.file"
SYSLOG_KEY = "audit.offsite.syslog"
_OFFSITE = (
    (
        FILE_KEY,
        Annotated[
            str,
            StringConstraints(
                strip_whitespace=True, max_length=500, pattern=r"^(/[^\x00-\x1f]+\.(jsonl|ndjson|log))?$"
            ),
        ],
        "A file (/path/audit.jsonl, on a volume mounted from elsewhere) the audit trail is copied to, as "
        "JSON lines.",
    ),
    (
        SYSLOG_KEY,
        Annotated[
            str,
            StringConstraints(
                strip_whitespace=True, max_length=300, pattern=r"^([A-Za-z0-9.\-\[\]:]+:[0-9]{1,5})?$"
            ),
        ],
        "A syslog server (host:port, TCP) the audit trail is sent to, as it is written.",
    ),
)


def declare_authz_settings(catalog: SettingCatalog = default_catalog) -> None:
    declare = declare_setting if catalog is default_catalog else catalog.declare
    known = {declaration.key for declaration in catalog.all()}
    for key, default, description in _DECLARATIONS:
        if key not in known:
            declare(
                scope="module", key=key, schema=int, default=default, owner=OWNER, description=description
            )
    for key, schema, description in _OFFSITE:
        if key not in known:
            declare(scope="global", key=key, schema=schema, default="", owner=OWNER, description=description)


declare_authz_settings()
