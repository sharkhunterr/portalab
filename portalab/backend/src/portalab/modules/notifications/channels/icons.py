"""Issue 538 — the e-mails' icons (Portalab's own, rendered as small pictures by
``scripts/render_email_icons.mjs``) travel in each e-mail: their portal path is answered here, from the files
shipped with Portalab — no request to the portal, nobody's data, only the known icons."""

import re
from importlib.resources import files
from uuid import UUID

from portalab.capabilities.notifications.layout import ICON_PREFIX

NAME = re.compile(r"[a-z][a-z-]{0,40}\.png")


class EmailIcons:
    """``notifications.email_images`` for ``/api/v1/notifications/email-icons/<name>.png``."""

    prefix = ICON_PREFIX

    async def image(self, path: str, reader: UUID | None) -> bytes | None:
        if not NAME.fullmatch(path):
            return None  # a name only: never a path out of the icons
        found = files("portalab.capabilities.notifications").joinpath("icons", path)
        return found.read_bytes() if found.is_file() else None
