"""Issue 684 — an Authentik account deactivated (it opens no service any more), activated again or deleted."""

from collections.abc import Mapping
from contextlib import suppress
from typing import TYPE_CHECKING, Any

from portalab.capabilities.connector_sdk import ServiceHandle
from portalab.capabilities.media.access import PROTECTED, AccountProtected, KeepsPassword
from portalab.capabilities.results import InvalidPayload, ProviderNotFound
from portalab.connectors.http_base import safe_id

if TYPE_CHECKING:
    from portalab.connectors.authentik import AuthentikConnector

API = "/api/v3"


class AuthentikAccess(KeepsPassword):
    def __init__(self, connector: "AuthentikConnector", service: ServiceHandle) -> None:
        self.connector, self.service = connector, service

    async def _user(self, account: str) -> Mapping[str, Any]:
        user = await self.connector.get_json(self.service, f"{API}/core/users/{safe_id(account)}/")
        if not isinstance(user, Mapping) or user.get("pk") is None:
            raise InvalidPayload("unexpected Authentik user")
        if user.get("is_superuser"):
            raise AccountProtected("an Authentik administrator")
        return user

    async def _activate(self, account: str, active: bool) -> None:
        await self._user(account)
        path = f"{API}/core/users/{safe_id(account)}/"
        await self.connector.request(self.service, "PATCH", path, json_body={"is_active": active})

    async def snapshot(self, account: str) -> dict[str, Any]:
        try:
            return await self._before(account)
        except AccountProtected:
            return {PROTECTED: True}

    async def _before(self, account: str) -> dict[str, Any]:
        return {"active": bool((await self._user(account)).get("is_active", True))}

    async def cut(self, account: str, before: Mapping[str, Any], *, lock: bool) -> bool:
        await self._activate(account, False)
        return False

    async def restore(self, account: str, before: Mapping[str, Any]) -> bool:
        if before.get("active", True):
            await self._activate(account, True)
        return True

    async def delete(self, account: str) -> bool:
        with suppress(ProviderNotFound):
            await self._user(account)
            await self.connector.request(self.service, "DELETE", f"{API}/core/users/{safe_id(account)}/")
        return True
