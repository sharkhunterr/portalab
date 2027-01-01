"""Issue 684 — a Seerr account without any permission (it asks for nothing), given back, or deleted."""

from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected, KeepsPassword
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import safe_id

if TYPE_CHECKING:
    from portalab.connectors.seerr import SeerrConnector

MANAGES = 2 | 8  # administrator, manages the users
OWNER = "1"


class SeerrAccess(KeepsPassword):
    def __init__(self, connector: "SeerrConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _permissions(self, account: str) -> int:
        user = await self.connector.get_json(self.service, f"/api/v1/user/{safe_id(account)}")
        if not isinstance(user, Mapping) or not isinstance(user.get("permissions"), int):
            raise InvalidPayload("unexpected Seerr user")
        permissions = int(user["permissions"])
        if account == OWNER or permissions & MANAGES:
            raise AccountProtected("a Seerr administrator")
        return permissions

    async def _set(self, account: str, permissions: int) -> None:
        await self._permissions(account)
        await self.connector.request(
            self.service,
            "POST",
            f"/api/v1/user/{safe_id(account)}/settings/permissions",
            json_body={"permissions": permissions},
        )

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        return {"permissions": await self._permissions(account)}

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        await self._set(account, 0)
        return False

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        await self._set(account, int(before.get("permissions") or 0) & ~MANAGES)
        return True

    async def delete(self, account: str) -> bool:
        with suppress(ProviderNotFound):
            await self._permissions(account)
            await self.connector.request(self.service, "DELETE", f"/api/v1/user/{safe_id(account)}")
        return True
